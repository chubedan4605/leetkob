from __future__ import annotations

import json
import logging
import os
import time
from collections.abc import Callable
from dataclasses import dataclass
from datetime import datetime, timezone
from typing import Any

from pydantic import ValidationError

from . import PROMPT_VERSION
from .jobs import QUEUE_KEYS, CheckerJob, CheckerResult, CheckerResultItem
from .llm_provider import SemanticLLMProvider
from .pipeline import check_submission_constraints
from .schemas import ConstraintSpec

logger = logging.getLogger("leetkob_checker.worker")


@dataclass
class WorkerConfig:
    timeout_seconds: float
    lab_max_cost_usd: float
    max_spend_usd: float

    @classmethod
    def from_env(cls) -> WorkerConfig:
        return cls(
            timeout_seconds=float(os.environ.get("LLM_TIMEOUT_SECONDS", "15")),
            lab_max_cost_usd=float(os.environ.get("LAB_MAX_COST_USD", "1.00")),
            max_spend_usd=float(os.environ.get("CHECKER_MAX_SPEND_USD", "5.00")),
        )


@dataclass
class WorkerState:
    """Per-process model spend; independent of the `labSpentUsd` a job carries."""

    spent_usd: float = 0.0


def _text(raw: Any) -> str:
    return raw.decode("utf-8", errors="replace") if isinstance(raw, bytes) else raw


def _model_name() -> str:
    if os.environ.get("MODEL_OFF") == "1":
        return "model-off"
    return os.environ.get("LLM_MODEL", "gemini-3.1-flash-lite")


def _now_iso() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.%f")[:-3] + "Z"


def _validation_summary(exc: ValidationError) -> str:
    return "; ".join(
        f"{'.'.join(str(part) for part in err['loc']) or '<root>'}: {err['msg']}"
        for err in exc.errors(include_input=False)
    )


def _dead_letter(redis: Any, raw: str, error: str) -> None:
    redis.lpush(QUEUE_KEYS["dead"], json.dumps({"job": raw, "error": error}))


def _provider_error_result(job: CheckerJob, exc: Exception) -> CheckerResult:
    return CheckerResult(
        jobId=job.job_id,
        submissionId=job.submission_id,
        labId=job.lab_id,
        model=_model_name(),
        promptVersion=PROMPT_VERSION,
        results=[
            CheckerResultItem(
                constraintId=c.id,
                source="LLM",
                verdict="unsure",
                evidence=[],
                reason=f"Lỗi khi xử lý job ({type(exc).__name__}); TA cần xem tay.",
                unsureReason="PROVIDER_ERROR",
            )
            for c in job.constraints
        ],
        checkedAt=_now_iso(),
        costUsd=0.0,
    )


def recover(redis: Any) -> int:
    """Moves everything left in `checker:processing` back to `checker:jobs`, oldest first in line."""
    moved = 0
    while redis.lmove(QUEUE_KEYS["processing"], QUEUE_KEYS["jobs"], "LEFT", "RIGHT") is not None:
        moved += 1
    return moved


def _run_job(
    job: CheckerJob,
    provider_factory: Callable[[], SemanticLLMProvider],
    state: WorkerState,
    config: WorkerConfig,
) -> CheckerResult:
    # Once the process-wide ceiling is reached, report the lab as over budget so the pipeline
    # refuses the model call whatever `labSpentUsd` the job claims.
    lab_spent_usd = (
        config.lab_max_cost_usd
        if state.spent_usd >= config.max_spend_usd
        else job.lab_spent_usd
    )
    findings, cost_usd = check_submission_constraints(
        statement_md=job.statement_md,
        constraints=[
            ConstraintSpec(id=c.id, description=c.description, deduction=c.deduction)
            for c in job.constraints
        ],
        source_code=job.source_code,
        provider_factory=provider_factory,
        timeout_seconds=config.timeout_seconds,
        lab_spent_usd=lab_spent_usd,
        lab_max_cost_usd=config.lab_max_cost_usd,
    )
    state.spent_usd += cost_usd
    return CheckerResult(
        jobId=job.job_id,
        submissionId=job.submission_id,
        labId=job.lab_id,
        model=_model_name(),
        promptVersion=PROMPT_VERSION,
        results=[
            CheckerResultItem(
                constraintId=f.constraint,
                source=f.source,
                verdict=f.verdict,
                evidence=f.evidence,
                reason=f.reason,
                unsureReason=f.unsure_reason,
            )
            for f in findings
        ],
        checkedAt=_now_iso(),
        costUsd=cost_usd,
    )


def process_one(
    redis: Any,
    provider_factory: Callable[[], SemanticLLMProvider],
    state: WorkerState,
    block_seconds: int,
    config: WorkerConfig | None = None,
) -> bool:
    """Takes one job and answers it. Returns False when the queue stayed empty."""
    config = config or WorkerConfig.from_env()
    moved = redis.blmove(QUEUE_KEYS["jobs"], QUEUE_KEYS["processing"], block_seconds, "RIGHT", "LEFT")
    if moved is None:
        return False
    raw = _text(moved)

    job: CheckerJob | None = None
    try:
        try:
            job = CheckerJob.model_validate_json(raw)
        except ValidationError as exc:
            logger.warning("malformed job dead-lettered: %s", _validation_summary(exc))
            _dead_letter(redis, raw, _validation_summary(exc))
        else:
            result = _run_job(job, provider_factory, state, config)
            redis.lpush(QUEUE_KEYS["results"], result.to_json())
    except Exception as exc:
        # A poison job must leave `processing`, or recover() would replay it forever.
        logger.exception("job %s failed", job.job_id if job else "<unparsed>")
        _dead_letter(redis, raw, f"{type(exc).__name__}: {exc}")
        if job is not None:
            redis.lpush(QUEUE_KEYS["results"], _provider_error_result(job, exc).to_json())
    redis.lrem(QUEUE_KEYS["processing"], 1, raw)
    return True


def main() -> None:
    import redis as redis_lib

    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s %(message)s")
    config = WorkerConfig.from_env()
    client = redis_lib.Redis.from_url(os.environ["REDIS_URL"], decode_responses=True)
    state = WorkerState()

    def provider_factory() -> SemanticLLMProvider:
        from .llm_provider import GeminiProvider

        return GeminiProvider()

    recover(client)
    logger.info("checker worker started")
    while True:
        try:
            process_one(client, provider_factory, state, 5, config)
        except redis_lib.exceptions.RedisError:
            logger.exception("redis error; retrying")
            time.sleep(2)
            try:
                recover(client)
            except redis_lib.exceptions.RedisError:
                logger.exception("recover after redis error failed")


if __name__ == "__main__":
    main()
