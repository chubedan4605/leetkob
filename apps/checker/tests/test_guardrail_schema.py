"""G1 schema guardrail: strict single-JSON parsing, one retry, duplicate/missing ids -> INVALID_SCHEMA."""

from __future__ import annotations

import json

import pytest

from leetkob_checker.pipeline import check_submission_constraints
from leetkob_checker.schemas import ConstraintSpec

# Descriptions are not ban-lists, so no hard rule takes them: both go to the model.
C2 = ConstraintSpec(id="C2", description="Sort with a merge sort you wrote yourself.", deduction=4.0)
C3 = ConstraintSpec(id="C3", description="Use a recursive helper for the merge step.", deduction=3.0)

CODE = (
    "#include <vector>\n"
    "void mergeSort(std::vector<int>& v) {\n"
    "    for (int i = 0; i < 3; ++i) {}\n"
    "}\n"
    "int main() { return 0; }\n"
)
BAD_LINE = "for (int i = 0; i < 3; ++i) {}"


@pytest.fixture(autouse=True)
def _clear_model_off(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("MODEL_OFF", raising=False)


class ScriptedProvider:
    model_name = "scripted"

    def __init__(self, outputs: list[str]) -> None:
        self._outputs = outputs
        self.calls = 0

    def evaluate_semantic_constraints(self, *_args, **_kwargs) -> tuple[str, float]:
        raw = self._outputs[min(self.calls, len(self._outputs) - 1)]
        self.calls += 1
        return raw, 0.01


def _item(cid: str, verdict: str, evidence: list[dict] | None = None) -> dict:
    return {"constraint": cid, "verdict": verdict, "evidence": evidence or [], "reason": "r"}


def _doc(*items: dict) -> str:
    return json.dumps({"results": list(items)})


def _run(provider: ScriptedProvider):
    findings, _ = check_submission_constraints(
        statement_md="Sort array",
        constraints=[C2, C3],
        source_code=CODE,
        provider_factory=lambda: provider,
    )
    return {f.constraint: f for f in findings}


VALID = _doc(_item("C2", "pass"), _item("C3", "pass"))


@pytest.mark.parametrize(
    "raw",
    [
        pytest.param(f"```json\n{VALID}\n```", id="fenced"),
        pytest.param(f"Here is my answer: {VALID}", id="prose-wrapped"),
        pytest.param(_doc(_item("C2", "maybe"), _item("C3", "pass")), id="unknown-verdict"),
    ],
)
def test_whole_output_schema_failure_twice_marks_all_invalid_schema(raw: str) -> None:
    provider = ScriptedProvider([raw, raw])
    by_id = _run(provider)

    assert provider.calls == 2
    for cid in ("C2", "C3"):
        assert by_id[cid].verdict == "unsure"
        assert by_id[cid].unsure_reason == "INVALID_SCHEMA"


def test_missing_constraint_is_invalid_schema_and_others_still_judged() -> None:
    provider = ScriptedProvider([_doc(_item("C2", "pass"))])
    by_id = _run(provider)

    assert by_id["C3"].verdict == "unsure"
    assert by_id["C3"].unsure_reason == "INVALID_SCHEMA"
    assert by_id["C2"].verdict == "pass"


def test_duplicate_constraint_is_invalid_schema_and_other_keeps_guarded_verdict() -> None:
    violation = _item("C2", "violation", [{"line": 3, "text": BAD_LINE}])
    provider = ScriptedProvider([_doc(_item("C2", "pass"), violation, _item("C3", "pass"))])
    by_id = _run(provider)

    assert provider.calls == 1
    assert by_id["C2"].verdict == "unsure"
    assert by_id["C2"].unsure_reason == "INVALID_SCHEMA"
    assert by_id["C2"].evidence == []
    assert by_id["C3"].verdict == "pass"
