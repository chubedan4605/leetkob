from __future__ import annotations

import os
from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor
from concurrent.futures import TimeoutError as FuturesTimeoutError

from pydantic import ValidationError

from .guardrails import verify_and_guardrail_llm_output
from .hard_rules import check_forbidden_constraint, is_forbidden_list_constraint
from .llm_provider import SemanticLLMProvider
from .sanitizer import sanitize_cpp_preserving_lines
from .schemas import (
    CheckedFinding,
    ConstraintSpec,
    LLMBatchResponse,
    UnsureReasonLiteral,
)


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
    provider: SemanticLLMProvider, timeout_seconds: float, **call_kwargs
) -> tuple[str, float]:
    # No `with` block: its exit would wait for a hung call. The abandoned thread is
    # bounded by the provider's own HTTP timeout.
    # Rate-limit spacing happens before the timed attempt so it never eats the timeout.
    throttle = getattr(provider, "throttle", None)
    if callable(throttle):
        throttle()
    executor = ThreadPoolExecutor(max_workers=1)
    try:
        future = executor.submit(
            provider.evaluate_semantic_constraints,
            timeout_seconds=timeout_seconds,
            **call_kwargs,
        )
        return future.result(timeout=timeout_seconds)
    finally:
        executor.shutdown(wait=False, cancel_futures=True)


def _run_semantic_stage(
    provider_factory: Callable[[], SemanticLLMProvider],
    statement_md: str,
    semantic_constraints: list[ConstraintSpec],
    sanitized_code: str,
    original_lines: list[str],
    timeout_seconds: float,
) -> tuple[dict[str, CheckedFinding], float]:
    incurred_cost_usd = 0.0
    try:
        provider = provider_factory()
    except Exception as exc:
        return _provider_error(semantic_constraints, exc), incurred_cost_usd

    parsed_batch: LLMBatchResponse | None = None
    # Retry at most 1 time on schema validation failure (Proposal 2.2)
    for _attempt in range(2):
        try:
            raw_json, call_cost = _call_provider_bounded(
                provider,
                timeout_seconds,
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

        incurred_cost_usd += call_cost
        try:
            parsed_batch = LLMBatchResponse.model_validate_json(raw_json)
            break
        except ValidationError:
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

    verified = verify_and_guardrail_llm_output(semantic_constraints, parsed_batch, original_lines)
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
    sanitized_code, original_lines = sanitize_cpp_preserving_lines(source_code)

    hard_constraints: list[ConstraintSpec] = []
    semantic_constraints: list[ConstraintSpec] = []

    for c in constraints:
        if is_forbidden_list_constraint(c.description):
            hard_constraints.append(c)
        else:
            semantic_constraints.append(c)

    findings_by_id: dict[str, CheckedFinding] = {}

    # Stage 1: Deterministic AST rules
    for hc in hard_constraints:
        findings_by_id[hc.id] = check_forbidden_constraint(hc, sanitized_code, original_lines)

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
            )
            findings_by_id.update(semantic_findings)

    # Return findings in the exact order declared in `constraints.json`
    ordered = [findings_by_id[c.id] for c in constraints]
    return ordered, incurred_cost_usd
