from __future__ import annotations

import logging
import os
import time
from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor
from concurrent.futures import TimeoutError as FuturesTimeoutError

from pydantic import ValidationError

from .call_log import CallLog
from .guardrails import verify_and_guardrail_llm_output
from .hard_rules import check_forbidden_constraint, is_forbidden_list_constraint
from .llm_provider import SemanticLLMProvider
from .telemetry import record_llm_call, tracer
from .sanitizer import sanitize_cpp_preserving_lines
from .schemas import (
    CheckedFinding,
    ConstraintSpec,
    LLMBatchResponse,
    UnsureReasonLiteral,
)


logger = logging.getLogger("leetkob_checker.pipeline")

# Provider-agnostic: SDK errors expose an int `.code` (HTTP status); transient ones are worth a retry.
TRANSIENT_CODES = frozenset({429, 500, 502, 503, 504})
_sleep = time.sleep  # replaced in tests so backoff does not wait


def _unsure_findings(
    constraints: list[ConstraintSpec], reason: str, unsure_reason: UnsureReasonLiteral
) -> dict[str, CheckedFinding]:
    return {
        c.id: CheckedFinding(
            constraint=c.id,
            source="LLM",
            verdict="unsure",
            evidence=[],
            reason=reason,
            unsure_reason=unsure_reason,
        )
        for c in constraints
    }


def _call_provider_bounded(
    provider: SemanticLLMProvider,
    timeout_seconds: float,
    timing: dict[str, int] | None = None,
    **call_kwargs,
) -> tuple[str, float]:
    # No `with` block: its exit would wait for a hung call. The abandoned thread is
    # bounded by the provider's own HTTP timeout.
    # Rate-limit spacing happens before the timed attempt so it never eats the timeout.
    throttle = getattr(provider, "throttle", None)
    if callable(throttle):
        throttle()
    executor = ThreadPoolExecutor(max_workers=1)
    started = time.monotonic()
    try:
        future = executor.submit(
            provider.evaluate_semantic_constraints,
            timeout_seconds=timeout_seconds,
            **call_kwargs,
        )
        return future.result(timeout=timeout_seconds)
    finally:
        if timing is not None:
            timing["ms"] = int((time.monotonic() - started) * 1000)
        executor.shutdown(wait=False, cancel_futures=True)


def _call_with_transient_retry(
    provider: SemanticLLMProvider,
    timeout_seconds: float,
    timing: dict[str, int] | None = None,
    on_failure: Callable[[str, BaseException], None] | None = None,
    **call_kwargs,
) -> tuple[str, float]:
    """Retry transient provider errors, and per-attempt timeouts (LLM_TIMEOUT_RETRIES, default 1),
    with exponential backoff; every attempt is throttled and timed by `_call_provider_bounded`.
    Non-transient errors propagate at once; the last timeout propagates once retries run out.

    Worst case per solution when every attempt times out: (1 + LLM_TIMEOUT_RETRIES) * timeout
    + backoff (base * (2^R - 1)) = 2 * 15 + 5 = 35 s with defaults (throttle spacing excluded).
    Timeouts and transient errors have separate retry budgets, so a call that mixes both is at
    most (1 + transient + timeout) attempts."""
    max_retries = max(0, int(os.environ.get("LLM_TRANSIENT_RETRIES", "3")))
    max_timeout_retries = max(0, int(os.environ.get("LLM_TIMEOUT_RETRIES", "1")))
    base_seconds = float(os.environ.get("LLM_RETRY_BASE_SECONDS", "5"))
    attempt = 0
    timeouts = 0
    while True:
        attempt += 1
        try:
            return _call_provider_bounded(provider, timeout_seconds, timing, **call_kwargs)
        except FuturesTimeoutError as exc:
            if on_failure:
                on_failure("timeout", exc)
            timeouts += 1
            if timeouts > max_timeout_retries:
                raise
            delay = base_seconds * 2 ** (timeouts - 1)
            logger.warning(
                "provider timeout attempt=%d/%d retry_in=%gs", timeouts, max_timeout_retries + 1, delay
            )
            _sleep(delay)
        except Exception as exc:
            if on_failure:
                on_failure("provider_error", exc)
            code = getattr(exc, "code", None)
            transient = isinstance(code, int) and code in TRANSIENT_CODES
            will_retry = transient and attempt <= max_retries
            delay = base_seconds * 2 ** (attempt - 1)
            # Class name / code / status only: the message may echo request details.
            logger.warning(
                "provider error %s code=%s status=%s attempt=%d/%d %s",
                type(exc).__name__,
                code,
                getattr(exc, "status", None),
                attempt,
                max_retries + 1,
                f"retry_in={delay:g}s" if will_retry else "giving up",
            )
            if not will_retry:
                raise
            _sleep(delay)


def _run_semantic_stage(
    provider_factory: Callable[[], SemanticLLMProvider],
    statement_md: str,
    semantic_constraints: list[ConstraintSpec],
    sanitized_code: str,
    original_lines: list[str],
    timeout_seconds: float,
    call_log: CallLog | None = None,
    solution: str = "",
) -> tuple[dict[str, CheckedFinding], float]:
    incurred_cost_usd = 0.0
    try:
        provider = provider_factory()
    except Exception as exc:
        return _provider_error(semantic_constraints, exc), incurred_cost_usd

    timing: dict[str, int] = {}
    ids = [c.id for c in semantic_constraints]

    def log(outcome: str, *, reply=None, error: BaseException | None = None) -> None:
        meta = getattr(reply, "meta", None)
        record_llm_call(
            outcome=outcome,
            latency_ms=timing.get("ms", 0),
            model=(meta.model if meta and meta.model else getattr(provider, "model_name", None)),
            request_id=meta.request_id if meta else None,
            input_tokens=meta.input_tokens if meta else None,
            output_tokens=meta.output_tokens if meta else None,
            cost_usd=reply[1] if reply is not None else None,
            error=error,
            constraint_ids=ids,
        )
        if call_log is not None:
            call_log.record(
                solution=solution,
                constraints=ids,
                outcome=outcome,
                latency_ms=timing.get("ms", 0),
                model=getattr(provider, "model_name", None),
                meta=getattr(reply, "meta", None),
                cost_usd=reply[1] if reply is not None else None,
                error=error,
            )

    parsed_batch: LLMBatchResponse | None = None
    # Retry at most 1 time on schema validation failure (Proposal 2.2)
    for _attempt in range(2):
        try:
            reply = _call_with_transient_retry(
                provider,
                timeout_seconds,
                timing,
                lambda outcome, exc: log(outcome, error=exc),
                statement_md=statement_md,
                constraints=semantic_constraints,
                sanitized_code=sanitized_code,
                original_lines=original_lines,
            )
        except FuturesTimeoutError:
            return (
                _unsure_findings(
                    semantic_constraints,
                    "Quá thời gian chờ phản hồi từ mô hình (FAQ-09).",
                    "TIMEOUT",
                ),
                incurred_cost_usd,
            )
        except Exception as exc:
            return _provider_error(semantic_constraints, exc), incurred_cost_usd

        raw_json, call_cost = reply
        incurred_cost_usd += call_cost
        try:
            parsed_batch = LLMBatchResponse.model_validate_json(raw_json)
            log("ok", reply=reply)
            break
        except ValidationError:
            log("invalid_schema", reply=reply)
            continue

    if parsed_batch is None:
        return (
            _unsure_findings(
                semantic_constraints,
                "Đầu ra của mô hình sai JSON schema sau khi thử lại 1 lần (FAQ-09).",
                "INVALID_SCHEMA",
            ),
            incurred_cost_usd,
        )

    verified = verify_and_guardrail_llm_output(
        semantic_constraints, parsed_batch, original_lines, sanitized_code.splitlines()
    )
    return {item.constraint: item for item in verified}, incurred_cost_usd


def _provider_error(
    semantic_constraints: list[ConstraintSpec], exc: Exception
) -> dict[str, CheckedFinding]:
    # Class name only: the message of an SDK error may echo request details.
    return _unsure_findings(
        semantic_constraints,
        f"Lỗi khi gọi mô hình ({type(exc).__name__}); TA cần xem tay.",
        "PROVIDER_ERROR",
    )


def check_submission_constraints(
    *,
    statement_md: str,
    constraints: list[ConstraintSpec],
    source_code: str,
    provider_factory: Callable[[], SemanticLLMProvider],
    timeout_seconds: float = 15.0,
    lab_spent_usd: float = 0.0,
    lab_max_cost_usd: float = 1.0,
    call_log: CallLog | None = None,
    solution: str = "",
) -> tuple[list[CheckedFinding], float]:
    """
    Full 4-stage LeeTKOB Constraint Checker Pipeline (Proposal Section 2.2):
    1. Sanitize comments & PII while preserving 1-based line numbers.
    2. Run `tree-sitter-cpp` hard rules on 'Do not use / Do not call' constraints (no LLM call).
    3. Run LLM provider on remaining semantic constraints (kill switch, budget cap, per-attempt
       wall-clock timeout, provider errors -> `unsure`, max 1 schema retry). The provider is built
       lazily via `provider_factory`, so `MODEL_OFF=1` never constructs it.
    4. Run deterministic guardrail verifier ensuring exact evidence line matches against original code.
    """
    with tracer().start_as_current_span("checker.sanitize") as span:
        sanitized_code, original_lines = sanitize_cpp_preserving_lines(source_code)
        span.set_attribute("leetkob.source_lines", len(original_lines))

    hard_constraints: list[ConstraintSpec] = []
    semantic_constraints: list[ConstraintSpec] = []

    for c in constraints:
        if is_forbidden_list_constraint(c.description):
            hard_constraints.append(c)
        else:
            semantic_constraints.append(c)

    findings_by_id: dict[str, CheckedFinding] = {}

    # Stage 1: Deterministic AST rules
    with tracer().start_as_current_span("checker.hard_rules") as span:
        span.set_attribute("leetkob.hard_rule_count", len(hard_constraints))
        for hc in hard_constraints:
            findings_by_id[hc.id] = check_forbidden_constraint(hc, sanitized_code, original_lines)
        span.set_attribute(
            "leetkob.violations",
            sum(1 for hc in hard_constraints if findings_by_id[hc.id].verdict == "violation"),
        )

    # Stage 2 & 3: LLM Semantic + Deterministic Guardrails
    incurred_cost_usd = 0.0
    if semantic_constraints:
        if os.environ.get("MODEL_OFF") == "1":
            findings_by_id.update(
                _unsure_findings(
                    semantic_constraints,
                    "Mô hình đang tắt (MODEL_OFF=1); TA cần xem tay.",
                    "MODEL_OFF",
                )
            )
        elif lab_spent_usd >= lab_max_cost_usd:
            # Theo FAQ-09: vượt hạn mức chi phí của lab -> các cặp còn lại chuyển `unsure`
            findings_by_id.update(
                _unsure_findings(
                    semantic_constraints,
                    "Lab đã vượt hạn mức chi phí gọi mô hình (FAQ-09).",
                    "COST_BUDGET_EXCEEDED",
                )
            )
        else:
            semantic_findings, incurred_cost_usd = _run_semantic_stage(
                provider_factory,
                statement_md,
                semantic_constraints,
                sanitized_code,
                original_lines,
                timeout_seconds,
                call_log,
                solution,
            )
            findings_by_id.update(semantic_findings)

    # Return findings in the exact order declared in `constraints.json`
    ordered = [findings_by_id[c.id] for c in constraints]
    return ordered, incurred_cost_usd
