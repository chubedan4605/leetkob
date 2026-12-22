from __future__ import annotations

import json
import threading
import time
from pathlib import Path

import pytest

import leetkob_checker.pipeline as pipeline
from leetkob_checker.call_log import CallLog, CallMeta, ProviderReply
from leetkob_checker.cli import run_dataset_cli
from leetkob_checker.pipeline import check_submission_constraints
from leetkob_checker.schemas import ConstraintSpec

SEMANTIC = ConstraintSpec(id="C2", description="Sort with a merge sort you wrote yourself.")
SECRET_CODE = "int main() { /* SECRET_SOURCE_MARKER */ return 0; }\n"
SECRET_KEY = "AIza-FAKE-KEY-123"
VALID = json.dumps({"results": [{"constraint": "C2", "verdict": "pass", "evidence": [], "reason": "ok"}]})


class ApiError(Exception):
    def __init__(self, code: int, status: str) -> None:
        super().__init__(f"prompt echo {SECRET_CODE} key {SECRET_KEY}")
        self.code, self.status = code, status


class ScriptedProvider:
    """Each step is an Exception to raise, a str to return, or 'hang'."""

    model_name = "fake-model"

    def __init__(self, steps: list) -> None:
        self._steps = steps
        self._release = threading.Event()

    def evaluate_semantic_constraints(self, **_kwargs):
        step = self._steps.pop(0)
        if step == "hang":
            self._release.wait(2)
            return "{}", 0.0
        if isinstance(step, Exception):
            raise step
        return ProviderReply(step, 0.002, CallMeta("fake-model-v2", "resp-1", 100, 20))


def _run(provider, log: CallLog, **kwargs):
    return check_submission_constraints(
        statement_md="stmt",
        constraints=[SEMANTIC],
        source_code=SECRET_CODE,
        provider_factory=lambda: provider,
        call_log=log,
        solution="p/s01",
        **kwargs,
    )


def _lines(path: Path) -> list[dict]:
    return [json.loads(x) for x in path.read_text().splitlines()]


@pytest.fixture(autouse=True)
def _fast(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(pipeline, "_sleep", lambda _s: None)
    monkeypatch.delenv("MODEL_OFF", raising=False)
    monkeypatch.delenv("LLM_TIMEOUT_RETRIES", raising=False)


def test_one_line_per_attempt_with_retry_and_schema_retry(tmp_path: Path) -> None:
    path = tmp_path / "calls.jsonl"
    provider = ScriptedProvider([ApiError(429, "RESOURCE_EXHAUSTED"), "not json", VALID])
    findings, _ = _run(provider, CallLog(path))

    assert findings[0].verdict == "pass"
    rows = _lines(path)
    assert [r["outcome"] for r in rows] == ["provider_error", "invalid_schema", "ok"]
    assert rows[0]["http_code"] == 429 and rows[0]["http_status"] == "RESOURCE_EXHAUSTED"
    ok = rows[2]
    assert (ok["solution"], ok["constraints"], ok["model"]) == ("p/s01", ["C2"], "fake-model-v2")
    assert (ok["request_id"], ok["input_tokens"], ok["output_tokens"], ok["cost_usd"]) == (
        "resp-1", 100, 20, 0.002,
    )
    assert ok["ts"].endswith("Z") and isinstance(ok["latency_ms"], int)


def test_timeout_attempt_is_logged(tmp_path: Path) -> None:
    path = tmp_path / "calls.jsonl"
    provider = ScriptedProvider(["hang", "hang"])
    findings, _ = _run(provider, CallLog(path), timeout_seconds=0.1)
    provider._release.set()

    assert findings[0].unsure_reason == "TIMEOUT"
    rows = _lines(path)
    assert [r["outcome"] for r in rows] == ["timeout", "timeout"]
    row = rows[0]
    assert row["latency_ms"] >= 90
    assert row["request_id"] is None and row["model"] == "fake-model"


def test_timeout_then_answer_is_retried_and_logged(tmp_path: Path) -> None:
    path = tmp_path / "calls.jsonl"
    provider = ScriptedProvider(["hang", VALID])
    findings, _ = _run(provider, CallLog(path), timeout_seconds=0.1)
    provider._release.set()

    assert findings[0].verdict == "pass" and findings[0].unsure_reason is None
    assert provider._steps == []  # exactly 2 attempts
    assert [r["outcome"] for r in _lines(path)] == ["timeout", "ok"]


def test_always_hanging_gives_up_after_timeout_retries_without_waiting(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("LLM_TIMEOUT_RETRIES", "2")
    path = tmp_path / "calls.jsonl"
    provider = ScriptedProvider(["hang"] * 3)
    started = time.monotonic()
    findings, _ = _run(provider, CallLog(path), timeout_seconds=0.2)
    elapsed = time.monotonic() - started
    provider._release.set()

    assert findings[0].unsure_reason == "TIMEOUT"
    assert [r["outcome"] for r in _lines(path)] == ["timeout"] * 3
    assert provider._steps == []
    assert 0.55 < elapsed < 3 * 0.2 + 0.5  # 3 attempts x timeout, hung threads not awaited


def test_timeout_retries_zero_disables_retry(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("LLM_TIMEOUT_RETRIES", "0")
    path = tmp_path / "calls.jsonl"
    provider = ScriptedProvider(["hang", VALID])
    findings, _ = _run(provider, CallLog(path), timeout_seconds=0.1)
    provider._release.set()

    assert findings[0].unsure_reason == "TIMEOUT"
    assert len(provider._steps) == 1
    assert [r["outcome"] for r in _lines(path)] == ["timeout"]


def test_log_never_contains_message_prompt_code_or_key(tmp_path: Path) -> None:
    path = tmp_path / "calls.jsonl"
    _run(ScriptedProvider([ApiError(403, "PERMISSION_DENIED")]), CallLog(path))
    text = path.read_text()
    for secret in (SECRET_CODE.strip(), "SECRET_SOURCE_MARKER", SECRET_KEY, "prompt echo", "stmt"):
        assert secret not in text
    (row,) = _lines(path)
    assert row["outcome"] == "provider_error" and row["http_code"] == 403


def test_cli_flag_writes_log_and_model_off_leaves_it_empty(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("MODEL_OFF", "1")
    log = tmp_path / "calls.jsonl"
    dataset = Path(__file__).resolve().parent.parent / "dev_set"
    run_dataset_cli(dataset, tmp_path / "o.jsonl", call_log_path=log)
    assert log.read_text() == ""
