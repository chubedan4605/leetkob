from __future__ import annotations

from pydantic import ValidationError

from .guardrails import verify_and_guardrail_llm_output
from .hard_rules import check_forbidden_constraint, is_forbidden_list_constraint
from .llm_provider import SemanticLLMProvider
from .sanitizer import sanitize_cpp_preserving_lines
from .schemas import CheckedFinding, ConstraintSpec, LLMBatchResponse


def check_submission_constraints(
    *,
    statement_md: str,
    constraints: list[ConstraintSpec],
    source_code: str,
    provider: SemanticLLMProvider,
    timeout_seconds: float = 15.0,
    lab_spent_usd: float = 0.0,
    lab_max_cost_usd: float = 1.0,
) -> tuple[list[CheckedFinding], float]:
    """
    Full 4-stage LeeTKOB Constraint Checker Pipeline (Proposal Section 2.2):
    1. Sanitize comments & PII while preserving 1-based line numbers.
    2. Run `tree-sitter-cpp` hard rules on 'Do not use / Do not call' constraints (no LLM call).
    3. Run LLM provider on remaining semantic constraints (with budget cap, timeout, and max 1 schema retry).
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
        if lab_spent_usd >= lab_max_cost_usd:
            # Theo FAQ-09: vượt hạn mức chi phí của lab -> các cặp còn lại chuyển `unsure`
            for sc in semantic_constraints:
                findings_by_id[sc.id] = CheckedFinding(
                    constraint=sc.id,
                    source="LLM",
                    verdict="unsure",
                    evidence=[],
                    reason="Lab đã vượt hạn mức chi phí gọi mô hình (FAQ-09).",
                    unsure_reason="COST_BUDGET_EXCEEDED",
                )
        else:
            parsed_batch: LLMBatchResponse | None = None
            timed_out = False

            # Retry at most 1 time on schema validation failure (Proposal 2.2)
            for _attempt in range(2):
                try:
                    raw_json, call_cost = provider.evaluate_semantic_constraints(
                        statement_md=statement_md,
                        constraints=semantic_constraints,
                        sanitized_code=sanitized_code,
                        original_lines=original_lines,
                        timeout_seconds=timeout_seconds,
                    )
                    incurred_cost_usd += call_cost
                    parsed_batch = LLMBatchResponse.model_validate_json(raw_json)
                    break
                except TimeoutError:
                    timed_out = True
                    break
                except ValidationError:
                    continue

            if timed_out:
                for sc in semantic_constraints:
                    findings_by_id[sc.id] = CheckedFinding(
                        constraint=sc.id,
                        source="LLM",
                        verdict="unsure",
                        evidence=[],
                        reason="Quá thời gian chờ phản hồi từ mô hình (FAQ-09).",
                        unsure_reason="TIMEOUT",
                    )
            elif parsed_batch is None:
                for sc in semantic_constraints:
                    findings_by_id[sc.id] = CheckedFinding(
                        constraint=sc.id,
                        source="LLM",
                        verdict="unsure",
                        evidence=[],
                        reason="Đầu ra của mô hình sai JSON schema sau khi thử lại 1 lần (FAQ-09).",
                        unsure_reason="INVALID_SCHEMA",
                    )
            else:
                verified = verify_and_guardrail_llm_output(
                    semantic_constraints, parsed_batch, original_lines
                )
                for item in verified:
                    findings_by_id[item.constraint] = item

    # Return findings in the exact order declared in `constraints.json`
    ordered = [findings_by_id[c.id] for c in constraints]
    return ordered, incurred_cost_usd
