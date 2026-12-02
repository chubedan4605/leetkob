from __future__ import annotations

from collections.abc import Sequence

from leetkob_checker.llm_provider import SemanticLLMProvider
from leetkob_checker.schemas import ConstraintSpec
from leetkob_checker.worker import HardCostCapTracker, process_checker_job_payload


class CountingProvider(SemanticLLMProvider):
    model_name = "counting-fake-model"

    def __init__(self, cost_per_call: float = 0.4) -> None:
        self.calls = 0
        self.cost_per_call = cost_per_call

    def evaluate_semantic_constraints(
        self,
        *,
        statement_md: str,
        constraints: list[ConstraintSpec],
        sanitized_code: str,
        original_lines: list[str],
        timeout_seconds: float,
        hard_rule_constraints: Sequence[ConstraintSpec] = (),
    ) -> tuple[str, float]:
        self.calls += 1
        items = ",".join(
            f'{{"constraint":"{c.id}","verdict":"pass","evidence":[],"reason":"ok"}}'
            for c in constraints
        )
        return f'{{"results":[{items}]}}', self.cost_per_call


def test_worker_enforces_global_hard_cost_cap_and_downgrades_to_unsure() -> None:
    provider = CountingProvider(cost_per_call=0.6)
    tracker = HardCostCapTracker(lab_max_cost_usd=1.0, worker_hard_cost_cap_usd=0.5)

    base_job = {
        "submissionId": "11111111-1111-4111-8111-111111111111",
        "labId": "22222222-2222-4222-8222-222222222222",
        "statementMd": "Implement merge sort.",
        "sourceCode": "#include <iostream>\nint main() { return 0; }\n",
        "constraints": [
            {"id": "C1", "description": "Do not call `std::sort`.", "deduction": 3.0},
            {"id": "C2", "description": "Sort with a merge sort you wrote yourself.", "deduction": 4.0},
        ],
    }

    # First call consumes $0.60, exceeding worker hard cap ($0.50)
    res1 = process_checker_job_payload(base_job, provider=provider, cost_tracker=tracker)
    assert provider.calls == 1
    assert res1["costUsd"] == 0.6
    assert tracker.is_global_cap_reached() is True

    # Second call MUST NOT invoke LLM provider; C1 still runs via AST hard rule, C2 -> unsure (COST_BUDGET_EXCEEDED)
    res2 = process_checker_job_payload(base_job, provider=provider, cost_tracker=tracker)
    assert provider.calls == 1
    c1 = next(r for r in res2["results"] if r["constraintId"] == "C1")
    c2 = next(r for r in res2["results"] if r["constraintId"] == "C2")
    assert c1["source"] == "HARD_RULE"
    assert c1["verdict"] == "pass"
    assert c2["verdict"] == "unsure"
    assert c2["unsureReason"] == "COST_BUDGET_EXCEEDED"
