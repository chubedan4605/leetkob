"""Rule D1: hard rules decide ban-list constraints and the model never sees them; the call log proves it."""

from __future__ import annotations

import io
import json
import logging

from leetkob_checker.call_log import CallLog
from leetkob_checker.hard_rules import check_forbidden_constraint
from leetkob_checker.logging_json import configure_logging
from leetkob_checker.pipeline import check_submission_constraints
from leetkob_checker.sanitizer import sanitize_cpp_preserving_lines
from leetkob_checker.schemas import ConstraintSpec
from test_telemetry import SPANS, MetaProvider, _run
from test_worker import JOB_JSON

C1_BAN = ConstraintSpec(
    id="C1", description="Do not call `std::sort`, `std::stable_sort` or any library sort.", deduction=2.0
)
C2_SEMANTIC = ConstraintSpec(id="C2", description="Implement the ordering with your own merge sort.", deduction=3.0)
C3_SEMANTIC = ConstraintSpec(id="C3", description="Use recursion for the merge step.", deduction=1.0)

TRAP_CODE = (
    "#include <algorithm>\n"
    "#include <vector>\n"
    "void mergeSort(std::vector<int>& a) {\n"
    "    for (int i = 1; i < (int)a.size(); ++i)\n"
    "        if (a[i] < a[i - 1]) std::swap(a[i], a[i - 1]);\n"
    "}\n"
    "int main() { std::vector<int> v{2, 1}; mergeSort(v); return 0; }\n"
)


class CountingProvider(MetaProvider):
    def __init__(self) -> None:
        self.sent: list[list[str]] = []

    def evaluate_semantic_constraints(self, statement_md, constraints, sanitized_code, original_lines, timeout_seconds):
        self.sent.append([c.id for c in constraints])
        return super().evaluate_semantic_constraints(
            statement_md, constraints, sanitized_code, original_lines, timeout_seconds
        )


def _capture_logs(fn) -> list[dict]:
    buf = io.StringIO()
    handler = configure_logging(stream=buf)
    try:
        fn()
    finally:
        logging.getLogger().removeHandler(handler)
    return [json.loads(line) for line in buf.getvalue().splitlines()]


def test_model_call_log_and_span_list_only_semantic_constraint_ids(monkeypatch, tmp_path):
    monkeypatch.delenv("MODEL_OFF", raising=False)
    SPANS.clear()
    provider = CountingProvider()
    call_log = CallLog(tmp_path / "calls.jsonl")

    recs = _capture_logs(
        lambda: check_submission_constraints(
            statement_md="Sort the array.",
            constraints=[C1_BAN, C2_SEMANTIC, C3_SEMANTIC],
            source_code=TRAP_CODE,
            provider_factory=lambda: provider,
            call_log=call_log,
            solution="trap",
        )
    )

    assert provider.sent == [["C2", "C3"]]
    calls = [r for r in recs if r["msg"] == "checker model call"]
    assert len(calls) == 1 and calls[0]["constraint_ids"] == ["C2", "C3"]
    lines = [json.loads(line) for line in (tmp_path / "calls.jsonl").read_text().splitlines()]
    assert [line["constraints"] for line in lines] == [["C2", "C3"]]
    spans = [s for s in SPANS.get_finished_spans() if s.name == "checker.llm_call"]
    assert len(spans) == 1
    assert list(spans[0].attributes["leetkob.constraint_ids"]) == ["C2", "C3"]
    # Redaction still holds: no code or statement text in the call record.
    dump = json.dumps(calls) + json.dumps(dict(spans[0].attributes), default=str)
    assert "std::swap" not in dump and "Sort the array" not in dump


def test_hard_rule_only_submission_makes_no_model_call_and_logs_hard_rule_ids(monkeypatch):
    monkeypatch.delenv("MODEL_OFF", raising=False)
    SPANS.clear()
    provider = CountingProvider()
    job = json.loads(JOB_JSON)
    job["constraints"] = [c for c in job["constraints"] if c["id"] == "C1"]
    job["sourceCode"] = TRAP_CODE

    recs = _capture_logs(lambda: _run(json.dumps(job), provider))

    assert provider.sent == []
    assert not [r for r in recs if r["msg"] == "checker model call"]
    assert not [s for s in SPANS.get_finished_spans() if s.name == "checker.llm_call"]
    finished = next(r for r in recs if r["msg"] == "checker job finished")
    assert finished["hard_rule_constraint_ids"] == ["C1"]
    assert finished["submissionId"]


def test_mixed_submission_job_line_separates_hard_rule_ids_from_model_ids(monkeypatch):
    monkeypatch.delenv("MODEL_OFF", raising=False)
    provider = CountingProvider()
    recs = _capture_logs(lambda: _run(JOB_JSON, provider))

    finished = next(r for r in recs if r["msg"] == "checker job finished")
    assert finished["hard_rule_constraint_ids"] == ["C1"]
    calls = [r for r in recs if r["msg"] == "checker model call"]
    assert [c["constraint_ids"] for c in calls] == [["C2"]]


def test_algorithm_header_included_only_for_std_swap_is_not_a_sort_violation():
    sanitized, original = sanitize_cpp_preserving_lines(TRAP_CODE)
    finding = check_forbidden_constraint(C1_BAN, sanitized, original)
    assert finding.source == "HARD_RULE"
    assert finding.verdict == "pass"
    assert finding.evidence == []
