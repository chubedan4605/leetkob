from __future__ import annotations

import json
import re
from pathlib import Path

import pytest

from leetkob_checker.cli import run_dataset_cli
from leetkob_checker.hard_rules import is_forbidden_list_constraint

DEV_SET = Path(__file__).resolve().parent.parent / "dev_set"


def _label_lines() -> list[dict]:
    raw = (DEV_SET / "labels.jsonl").read_text(encoding="utf-8").splitlines()
    return [json.loads(line) for line in raw if line.strip()]


def _is_semantic(solution: str, constraint_id: str) -> bool:
    problem = solution.split("/")[0]
    constraints = json.loads(
        (DEV_SET / "problems" / problem / "constraints.json").read_text(encoding="utf-8")
    )
    description = next(c["description"] for c in constraints if c["id"] == constraint_id)
    return not is_forbidden_list_constraint(description)


def _factory_never_called():
    raise AssertionError("provider must not be built")


def _stderr_count(stderr: str, reason: str) -> int:
    match = re.search(rf"{reason}\D+(\d+)", stderr)
    return int(match.group(1)) if match else 0


def test_cli_writes_one_line_per_label_with_model_off(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    monkeypatch.setenv("MODEL_OFF", "1")
    out_file = tmp_path / "pred.jsonl"

    written = run_dataset_cli(DEV_SET, out_file, provider_factory=_factory_never_called)

    labels = _label_lines()
    lines = out_file.read_text(encoding="utf-8").splitlines()
    assert written == len(labels)
    assert len(lines) == len(labels)
    rows = [json.loads(line) for line in lines]
    assert {(r["solution"], r["constraint"]) for r in rows} == {
        (label["solution"], label["constraint"]) for label in labels
    }
    semantic_pairs = sum(1 for label in labels if _is_semantic(label["solution"], label["constraint"]))
    assert _stderr_count(capsys.readouterr().err, "MODEL_OFF") == semantic_pairs


def test_cli_without_key_marks_every_semantic_pair_provider_error(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    monkeypatch.delenv("MODEL_OFF", raising=False)
    monkeypatch.delenv("GEMINI_API_KEY", raising=False)
    out_file = tmp_path / "pred.jsonl"

    written = run_dataset_cli(DEV_SET, out_file)

    labels = _label_lines()
    assert written == len(labels)
    rows = {
        (r["solution"], r["constraint"]): r
        for r in (json.loads(line) for line in out_file.read_text(encoding="utf-8").splitlines())
    }
    assert len(rows) == len(labels)
    semantic = [(l["solution"], l["constraint"]) for l in labels if _is_semantic(l["solution"], l["constraint"])]
    hard = [(l["solution"], l["constraint"]) for l in labels if not _is_semantic(l["solution"], l["constraint"])]
    assert all(rows[key]["verdict"] == "unsure" for key in semantic)
    assert all(rows[key]["verdict"] in {"pass", "violation"} for key in hard)
    assert _stderr_count(capsys.readouterr().err, "PROVIDER_ERROR") == len(semantic)


def test_cli_stops_calling_the_model_once_lab_budget_is_spent(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    monkeypatch.delenv("MODEL_OFF", raising=False)
    monkeypatch.setenv("LAB_MAX_COST_USD", "1.0")
    calls: list[int] = []

    class CostlyProvider:
        model_name = "fake"

        def evaluate_semantic_constraints(self, **_kwargs) -> tuple[str, float]:
            calls.append(1)
            return '{"results": []}', 0.6

    run_dataset_cli(DEV_SET, tmp_path / "pred.jsonl", provider_factory=CostlyProvider)

    assert len(calls) == 2
    assert _stderr_count(capsys.readouterr().err, "COST_BUDGET_EXCEEDED") > 0


def _model_calls(stderr: str) -> int:
    match = re.search(r"\[leetkob-checker\] Model calls: (\d+)", stderr)
    assert match, stderr
    return int(match.group(1))


def test_cli_prints_model_calls_equal_to_provider_calls_including_schema_retry(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    monkeypatch.delenv("MODEL_OFF", raising=False)
    monkeypatch.setenv("LAB_MAX_COST_USD", "1000")
    calls: list[int] = []

    class InvalidSchemaProvider:
        model_name = "fake"

        def evaluate_semantic_constraints(self, **_kwargs) -> tuple[str, float]:
            calls.append(1)
            return "not json", 0.0

    run_dataset_cli(DEV_SET, tmp_path / "pred.jsonl", provider_factory=InvalidSchemaProvider)

    assert len(calls) > 0
    assert _model_calls(capsys.readouterr().err) == len(calls)


def test_cli_model_calls_is_zero_with_model_off(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    monkeypatch.setenv("MODEL_OFF", "1")

    run_dataset_cli(DEV_SET, tmp_path / "pred.jsonl", provider_factory=_factory_never_called)

    assert _model_calls(capsys.readouterr().err) == 0


def test_cli_prints_provider_error_summary_by_code(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    import leetkob_checker.pipeline as pipeline

    monkeypatch.delenv("MODEL_OFF", raising=False)
    monkeypatch.setenv("LLM_TRANSIENT_RETRIES", "0")
    monkeypatch.setattr(pipeline, "_sleep", lambda _s: None)

    class ApiError(Exception):
        def __init__(self, code: int) -> None:
            super().__init__("details")
            self.code = code

    class FailingProvider:
        model_name = "fake"

        def __init__(self) -> None:
            self.n = 0

        def evaluate_semantic_constraints(self, **_kwargs):
            self.n += 1
            raise ApiError(429 if self.n % 2 else 503)

    provider = FailingProvider()
    run_dataset_cli(DEV_SET, tmp_path / "pred.jsonl", provider_factory=lambda: provider)

    err = capsys.readouterr().err
    match = re.search(r"\[leetkob-checker\] Provider errors: (.+)", err)
    assert match
    assert "429=" in match.group(1) and "503=" in match.group(1)


def test_cli_provider_errors_summary_is_none_when_no_errors(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    monkeypatch.setenv("MODEL_OFF", "1")
    run_dataset_cli(DEV_SET, tmp_path / "pred.jsonl", provider_factory=_factory_never_called)
    assert "[leetkob-checker] Provider errors: none" in capsys.readouterr().err
