from __future__ import annotations

import json
import logging
import os
import time
from collections.abc import Callable
from dataclasses import dataclass, field
from datetime import datetime, timezone
from typing import Any

from pydantic import ValidationError

from . import PROMPT_VERSION
from .jobs import QUEUE_KEYS, CheckerJob, CheckerResult, CheckerResultItem
from .llm_provider import SemanticLLMProvider
from .logging_json import configure_logging, log_context
from .pipeline import check_submission_constraints
from .sanitizer import sanitize_cpp_preserving_lines
from .schemas import ConstraintSpec
from .telemetry import (
    context_from_traceparent,
    current_traceparent,
    record_job_duration,
    record_span_error,
    safe_attrs,
    safe_init_telemetry,
    start_call_stats,
    tracer,
)

logger = logging.getLogger("leetkob_checker.worker")


@dataclass
class WorkerConfig:
    timeout_seconds: float
    lab_max_cost_usd: float
    max_spend_usd: float

    @classmethod
    def from_env(cls) -> WorkerConfig:
        max_spend = os.environ.get("CHECKER_MAX_SPEND_USD") or os.environ.get(
            "WORKER_HARD_COST_CAP_USD", "5.00"
        )
        return cls(
            timeout_seconds=float(os.environ.get("LLM_TIMEOUT_SECONDS", "15")),
            lab_max_cost_usd=float(os.environ.get("LAB_MAX_COST_USD", "1.00")),
            max_spend_usd=float(max_spend),
        )


@dataclass
class WorkerState:
    """Per-process model spend; independent of the `labSpentUsd` a job carries."""

    spent_usd: float = 0.0
    # Spend this process made per lab: the API sends a stale `labSpentUsd` to a queued burst.
    spent_by_lab: dict[str, float] = field(default_factory=dict)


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
    lab_max_cost_usd = job.lab_max_cost_usd or config.lab_max_cost_usd
    effective_spent_usd = max(job.lab_spent_usd, state.spent_by_lab.get(job.lab_id, 0.0))
    lab_spent_usd = (
        lab_max_cost_usd if state.spent_usd >= config.max_spend_usd else effective_spent_usd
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
        lab_max_cost_usd=lab_max_cost_usd,
    )
    state.spent_usd += cost_usd
    # The tally is the spend the lab had when this job ran plus this job's cost, so a stored
    # `labSpentUsd` is never forgotten by the next job of the burst.
    state.spent_by_lab[job.lab_id] = effective_spent_usd + cost_usd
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


def _traced_job(
    job: CheckerJob,
    provider_factory: Callable[[], SemanticLLMProvider],
    state: WorkerState,
    config: WorkerConfig,
) -> CheckerResult:
    """Runs one job inside `checker.job`, a child of the API span named by the job's traceparent."""
    started = time.monotonic()
    attrs: dict[str, Any] = {
        "submissionId": job.submission_id,
        "labId": job.lab_id,
        "jobId": job.job_id,
    }
    if job.enqueued_at:
        try:
            enq = datetime.fromisoformat(job.enqueued_at.replace("Z", "+00:00"))
            attrs["leetkob.queue_wait_ms"] = int((datetime.now(timezone.utc) - enq).total_seconds() * 1000)
        except ValueError:
            pass
    with tracer().start_as_current_span(
        "checker.job",
        context=context_from_traceparent(job.traceparent),
        attributes=safe_attrs(attrs),
        record_exception=False,
        set_status_on_exception=False,
    ) as span:
        stats = start_call_stats()
        logger.info("checker job started", extra={"queueWaitMs": attrs.get("leetkob.queue_wait_ms")})
        try:
            result = _run_job(job, provider_factory, state, config)
        except Exception as exc:
            record_span_error(span, exc)
            raise
        elapsed = time.monotonic() - started
        result.latency_ms = int(elapsed * 1000)
        result.input_tokens = stats.input_tokens or None
        result.output_tokens = stats.output_tokens or None
        result.model_calls = dict(stats.outcomes) or None
        if stats.model:
            result.model = stats.model
        result.traceparent = current_traceparent()
        verdicts: dict[str, int] = {}
        for item in result.results:
            verdicts[item.verdict] = verdicts.get(item.verdict, 0) + 1
        span.set_attributes(
            safe_attrs({"leetkob.cost_usd": result.cost_usd, "leetkob.unsure": verdicts.get("unsure", 0)})
        )
        record_job_duration(elapsed)
        logger.info(
            "checker job finished",
            extra={
                "verdicts": verdicts,
                "costUsd": result.cost_usd,
                "latencyMs": result.latency_ms,
                # Rule D1: ids decided by hard rules; the model-call lines list the ids it was sent.
                "hard_rule_constraint_ids": [
                    item.constraint_id for item in result.results if item.source == "HARD_RULE"
                ],
            },
        )
        return result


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
            with log_context(submissionId=job.submission_id, labId=job.lab_id, jobId=job.job_id):
                result = _traced_job(job, provider_factory, state, config)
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

    configure_logging()
    safe_init_telemetry()
    config = WorkerConfig.from_env()
    client = redis_lib.Redis.from_url(
        os.environ["REDIS_URL"],
        decode_responses=True,
        socket_connect_timeout=5,
        socket_timeout=15,
    )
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


@dataclass
class HardCostCapTracker:
    """Backward-compatible per-lab + global worker hard cost cap helper (used by test_worker_cost_cap)."""

    lab_max_cost_usd: float = 1.0
    worker_hard_cost_cap_usd: float = 5.0
    total_spent_usd: float = 0.0
    lab_spent_usd: dict[str, float] = field(default_factory=dict)

    def effective_lab_spend(self, lab_id: str, reported_lab_spend: float) -> float:
        return max(self.lab_spent_usd.get(lab_id, 0.0), reported_lab_spend)

    def effective_lab_cap(self, reported_lab_cap: float | None) -> float:
        base = (
            self.lab_max_cost_usd
            if reported_lab_cap is None
            else min(self.lab_max_cost_usd, reported_lab_cap)
        )
        remaining_global = max(0.0, self.worker_hard_cost_cap_usd - self.total_spent_usd)
        return min(base, remaining_global)

    def is_global_cap_reached(self) -> bool:
        return self.total_spent_usd >= self.worker_hard_cost_cap_usd

    def record_spend(self, lab_id: str, cost_usd: float) -> None:
        if cost_usd <= 0:
            return
        self.total_spent_usd = round(self.total_spent_usd + cost_usd, 6)
        self.lab_spent_usd[lab_id] = round(self.lab_spent_usd.get(lab_id, 0.0) + cost_usd, 6)


def process_checker_job_payload(
    raw_job: dict[str, Any],
    *,
    provider: SemanticLLMProvider,
    cost_tracker: HardCostCapTracker,
    timeout_seconds: float = 15.0,
) -> dict[str, Any]:
    """Processes a raw checker job dict using `HardCostCapTracker` and returns a result dict."""
    started = time.monotonic()
    submission_id = str(raw_job.get("submissionId") or raw_job.get("submission_id") or "")
    lab_id = str(raw_job.get("labId") or raw_job.get("lab_id") or "")
    statement_md = str(raw_job.get("statementMd") or raw_job.get("statement_md") or "")
    source_code = str(raw_job.get("sourceCode") or raw_job.get("source_code") or "")

    raw_constraints = raw_job.get("constraints") or []
    constraints = [
        ConstraintSpec.model_validate(
            {
                "id": str(c.get("id") or c.get("code") or ""),
                "description": str(c.get("description") or ""),
                "deduction": float(c.get("deduction", 1.0)),
            }
        )
        for c in raw_constraints
    ]

    reported_spent = float(
        raw_job.get("labSpentCostUsd")
        or raw_job.get("labSpentUsd")
        or raw_job.get("lab_spent_cost_usd")
        or 0.0
    )
    reported_cap_raw = raw_job.get("labMaxCostUsd") or raw_job.get("lab_max_cost_usd")
    reported_cap = float(reported_cap_raw) if reported_cap_raw is not None else None

    effective_spent = cost_tracker.effective_lab_spend(lab_id, reported_spent)
    if cost_tracker.is_global_cap_reached():
        effective_cap = effective_spent
    else:
        effective_cap = max(effective_spent, cost_tracker.effective_lab_cap(reported_cap))

    sanitized_code, _ = sanitize_cpp_preserving_lines(source_code)
    findings, incurred_cost = check_submission_constraints(
        statement_md=statement_md,
        constraints=constraints,
        source_code=source_code,
        provider_factory=lambda: provider,
        timeout_seconds=timeout_seconds,
        lab_spent_usd=effective_spent,
        lab_max_cost_usd=effective_cap,
    )
    cost_tracker.record_spend(lab_id, incurred_cost)
    latency_ms = int((time.monotonic() - started) * 1000)

    return {
        "submissionId": submission_id,
        "labId": lab_id,
        "model": provider.model_name,
        "promptVersion": PROMPT_VERSION,
        "checkedAt": _now_iso(),
        "costUsd": incurred_cost,
        "latencyMs": latency_ms,
        "sanitizedSource": sanitized_code,
        "results": [
            {
                "constraintId": f.constraint,
                "source": f.source,
                "verdict": f.verdict,
                "evidence": [ev.model_dump() for ev in f.evidence],
                "reason": f.reason,
                **({"unsureReason": f.unsure_reason} if f.unsure_reason else {}),
            }
            for f in findings
        ],
    }


if __name__ == "__main__":
    main()
