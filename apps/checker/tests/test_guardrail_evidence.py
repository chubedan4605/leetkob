"""G2 evidence guardrail: a cited line must match the comment-stripped code at its line number."""

from __future__ import annotations

import json

import pytest

from leetkob_checker.pipeline import check_submission_constraints
from leetkob_checker.schemas import ConstraintSpec

# Not a ban-list, so no hard rule decides it: it goes to the model.
C2 = ConstraintSpec(id="C2", description="Sort with a merge sort you wrote yourself.", deduction=4.0)

CODE = (
    "#include <vector>\n"  # 1
    "void mergeSort(std::vector<int>& v) {\n"  # 2
    "    for (int i = 0; i < 3; ++i) {}\n"  # 3
    "    // std::sort(v.begin(), v.end());\n"  # 4 comment only
    "    std::sort(v.begin(), v.end()); // fast\n"  # 5 code + trailing comment
    "}\n"  # 6
    "/* a\n"  # 7
    "   four line\n"  # 8
    "   block\n"  # 9
    "   comment */\n"  # 10
    "int main() { mergeSort(*new std::vector<int>()); }\n"  # 11
)


@pytest.fixture(autouse=True)
def _clear_model_off(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("MODEL_OFF", raising=False)


class ScriptedProvider:
    model_name = "scripted"

    def __init__(self, raw: str) -> None:
        self._raw = raw

    def evaluate_semantic_constraints(self, *_args, **_kwargs) -> tuple[str, float]:
        return self._raw, 0.01


def _verdict(line: int, text: str):
    raw = json.dumps(
        {
            "results": [
                {
                    "constraint": "C2",
                    "verdict": "violation",
                    "evidence": [{"line": line, "text": text}],
                    "reason": "r",
                }
            ]
        }
    )
    findings, _ = check_submission_constraints(
        statement_md="Sort array",
        constraints=[C2],
        source_code=CODE,
        provider_factory=lambda: ScriptedProvider(raw),
    )
    return findings[0]


def _assert_mismatch(finding) -> None:
    assert finding.verdict == "unsure"
    assert finding.unsure_reason == "EVIDENCE_LINE_MISMATCH"
    assert finding.evidence == []


def test_invented_line_is_unsure() -> None:
    _assert_mismatch(_verdict(3, "std::stable_sort(v.begin(), v.end());"))


def test_right_text_wrong_line_number_is_unsure() -> None:
    _assert_mismatch(_verdict(2, "for (int i = 0; i < 3; ++i) {}"))


@pytest.mark.parametrize(
    "text",
    [
        pytest.param("// std::sort(v.begin(), v.end());", id="with-slashes"),
        pytest.param("std::sort(v.begin(), v.end());", id="without-slashes"),
    ],
)
def test_comment_only_line_is_unsure(text: str) -> None:
    _assert_mismatch(_verdict(4, text))


def test_code_line_with_trailing_comment_is_kept_with_original_text() -> None:
    finding = _verdict(5, "std::sort(v.begin(), v.end());")

    assert finding.verdict == "violation"
    assert [(e.line, e.text) for e in finding.evidence] == [
        (5, "std::sort(v.begin(), v.end()); // fast")
    ]


def test_line_number_after_block_comment_is_the_original_one() -> None:
    finding = _verdict(11, "int main() { mergeSort(*new std::vector<int>()); }")

    assert finding.verdict == "violation"
    assert [e.line for e in finding.evidence] == [11]
