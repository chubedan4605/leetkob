"""The model judges each semantic constraint on its own text.

A call that a hard-rule constraint forbids is not, by itself, evidence for a different
constraint (a library rotate is banned by one rule but still runs in O(1) extra memory).
The prompt therefore names the hard-rule constraints as already checked, and the system
instruction carries the independence rule. Offline: no real model is called.
"""

from __future__ import annotations

import json

from leetkob_checker import PROMPT_VERSION
from leetkob_checker.llm_provider import SYSTEM_INSTRUCTION, build_semantic_prompt
from leetkob_checker.pipeline import check_submission_constraints
from leetkob_checker.schemas import ConstraintSpec

SEMANTIC = ConstraintSpec(
    id="C1", description="Rotate in place with O(1) extra memory.", deduction=4.0
)
HARD = ConstraintSpec(id="C2", description="Do not call `std::rotate`.", deduction=3.0)


def test_prompt_lists_hard_rule_constraints_as_already_checked() -> None:
    prompt = build_semantic_prompt(
        statement_md="Rotate the array.",
        constraints=[SEMANTIC],
        sanitized_code="int main() {}\n",
        hard_rule_constraints=[HARD],
    )
    checked_at = prompt.index("## Already Checked by Deterministic Rules")
    to_check_at = prompt.index("## Semantic Constraints to Check")
    assert "- C2: Do not call `std::rotate`." in prompt[checked_at:to_check_at]
    # C2 is not asked about; C1 is.
    assert "C2" not in prompt[to_check_at:prompt.index("## Sanitized Student Code")]
    assert "- C1: Rotate in place with O(1) extra memory." in prompt[to_check_at:]


def test_prompt_omits_the_section_without_hard_rule_constraints() -> None:
    prompt = build_semantic_prompt(
        statement_md="Rotate the array.",
        constraints=[SEMANTIC],
        sanitized_code="int main() {}\n",
        hard_rule_constraints=[],
    )
    assert "Already Checked by Deterministic Rules" not in prompt


def test_system_instruction_judges_each_constraint_on_its_own_text() -> None:
    assert "own text" in SYSTEM_INSTRUCTION
    assert "already checked by deterministic rules" in SYSTEM_INSTRUCTION


def test_prompt_version_bumped_for_the_independence_rule() -> None:
    assert PROMPT_VERSION == "v1.2.0"


class _RecordingProvider:
    model_name = "recording"

    def __init__(self) -> None:
        self.kwargs: dict = {}

    def evaluate_semantic_constraints(self, **kwargs) -> tuple[str, float]:
        self.kwargs = kwargs
        results = [
            {"constraint": c.id, "verdict": "pass", "evidence": [], "reason": "ok"}
            for c in kwargs["constraints"]
        ]
        return json.dumps({"results": results}), 0.0


def test_pipeline_passes_hard_rule_constraints_to_the_model() -> None:
    provider = _RecordingProvider()
    findings, _ = check_submission_constraints(
        statement_md="Rotate the array.",
        constraints=[SEMANTIC, HARD],
        source_code="#include <algorithm>\nint main() { return 0; }\n",
        provider_factory=lambda: provider,
    )
    assert [c.id for c in provider.kwargs["constraints"]] == ["C1"]
    assert [c.id for c in provider.kwargs["hard_rule_constraints"]] == ["C2"]
    assert [f.verdict for f in findings] == ["pass", "pass"]
