from __future__ import annotations

import json
import re
from collections import deque
from pathlib import Path

import pytest

from leetkob_checker import PROMPT_VERSION, worker
from leetkob_checker.jobs import QUEUE_KEYS, CheckerResult
from leetkob_checker.worker import WorkerConfig, WorkerState, process_one, recover

FIXTURES = Path(__file__).resolve().parents[3] / "packages" / "contracts" / "fixtures"
JOB_JSON = (FIXTURES / "checker-job.json").read_text(encoding="utf-8")
RESULT_FIXTURE = json.loads((FIXTURES / "checker-result.json").read_text(encoding="utf-8"))

OPTIONAL_TELEMETRY_KEYS = {"latencyMs", "inputTokens", "outputTokens", "modelCalls", "traceparent"}
CONFIG = WorkerConfig(timeout_seconds=5.0, lab_max_cost_usd=1.0, max_spend_usd=2.0)


class FakeRedis:
    """In-memory stand-in for the list commands the worker uses."""

    def __init__(self) -> None:
        self.lists: dict[str, deque[str]] = {}

    def _list(self, name: str) -> deque[str]:
        return self.lists.setdefault(name, deque())

    def lpush(self, name: str, value: str) -> int:
        self._list(name).appendleft(value)
        return len(self._list(name))

    def lmove(self, first: str, second: str, src: str = "LEFT", dest: str = "RIGHT"):
        source = self._list(first)
        if not source:
            return None
        value = source.popleft() if src == "LEFT" else source.pop()
        target = self._list(second)
        target.appendleft(value) if dest == "LEFT" else target.append(value)
        return value

    def blmove(
        self, first: str, second: str, timeout: int, src: str = "LEFT", dest: str = "RIGHT"
    ):
        return self.lmove(first, second, src, dest)

    def lrem(self, name: str, count: int, value: str) -> int:
        target = self._list(name)
        removed = 0
        for item in list(target):
            if item == value and (count == 0 or removed < count):
                target.remove(item)
                removed += 1
        return removed

    def llen(self, name: str) -> int:
        return len(self._list(name))


class RecordingProvider:
    model_name = "recording-model"

    def __init__(self, cost: float = 0.25) -> None:
        self.cost = cost
        self.calls = 0

    def evaluate_semantic_constraints(
        self, statement_md, constraints, sanitized_code, original_lines, timeout_seconds
    ):
        self.calls += 1
        results = [
            {"constraint": c.id, "verdict": "pass", "evidence": [], "reason": "Looks fine."}
            for c in constraints
        ]
        return json.dumps({"results": results}), self.cost


def _results(redis: FakeRedis) -> list[dict]:
    return [json.loads(raw) for raw in redis.lists.get(QUEUE_KEYS["results"], [])]


def test_valid_job_yields_one_result_and_empty_processing(monkeypatch):
    monkeypatch.delenv("MODEL_OFF", raising=False)
    redis = FakeRedis()
    provider = RecordingProvider(cost=0.25)
    state = WorkerState()
    redis.lpush(QUEUE_KEYS["jobs"], JOB_JSON)

    assert process_one(redis, lambda: provider, state, 1, CONFIG) is True

    [result] = _results(redis)
    # Telemetry fields are optional extras of the contract (PA#5): latency, tokens, outcomes, trace.
    assert set(result) - OPTIONAL_TELEMETRY_KEYS == set(RESULT_FIXTURE)
    assert result["jobId"] == RESULT_FIXTURE["jobId"]
    assert result["promptVersion"] == PROMPT_VERSION
    assert result["costUsd"] == pytest.approx(0.25)
    assert [item["constraintId"] for item in result["results"]] == ["C1", "C2"]
    assert result["results"][0]["source"] == "HARD_RULE"
    assert result["results"][0]["verdict"] == "violation"
    assert "unsureReason" not in result["results"][0]
    fixture_item_keys = {key for item in RESULT_FIXTURE["results"] for key in item}
    assert {key for item in result["results"] for key in item} <= fixture_item_keys
    CheckerResult.model_validate(result)
    assert redis.llen(QUEUE_KEYS["processing"]) == 0
    assert redis.llen(QUEUE_KEYS["dead"]) == 0
    assert state.spent_usd == pytest.approx(0.25)
    assert provider.calls == 1



def test_malformed_job_is_dead_lettered():
    redis = FakeRedis()
    redis.lpush(QUEUE_KEYS["jobs"], '{"submissionId":"x"}')

    assert process_one(redis, RecordingProvider, WorkerState(), 1, CONFIG) is True

    [dead] = [json.loads(raw) for raw in redis.lists[QUEUE_KEYS["dead"]]]
    assert dead["job"] == '{"submissionId":"x"}'
    assert "jobId" in dead["error"]
    assert redis.llen(QUEUE_KEYS["processing"]) == 0
    assert redis.llen(QUEUE_KEYS["results"]) == 0


def test_pipeline_raising_dead_letters_and_pushes_provider_error(monkeypatch):
    def boom(**_kwargs):
        raise RuntimeError("pipeline blew up")

    monkeypatch.setattr(worker, "check_submission_constraints", boom)
    redis = FakeRedis()
    redis.lpush(QUEUE_KEYS["jobs"], JOB_JSON)

    assert process_one(redis, RecordingProvider, WorkerState(), 1, CONFIG) is True

    [dead] = [json.loads(raw) for raw in redis.lists[QUEUE_KEYS["dead"]]]
    assert dead["job"] == JOB_JSON
    assert "pipeline blew up" in dead["error"]
    [result] = _results(redis)
    assert result["jobId"] == RESULT_FIXTURE["jobId"]
    assert [item["constraintId"] for item in result["results"]] == ["C1", "C2"]
    assert all(
        item["verdict"] == "unsure" and item["unsureReason"] == "PROVIDER_ERROR"
        for item in result["results"]
    )
    assert result["costUsd"] == 0
    assert redis.llen(QUEUE_KEYS["processing"]) == 0
    assert redis.llen(QUEUE_KEYS["jobs"]) == 0


def test_processing_leftovers_are_requeued_and_processed(monkeypatch):
    monkeypatch.delenv("MODEL_OFF", raising=False)
    redis = FakeRedis()
    redis.lpush(QUEUE_KEYS["processing"], JOB_JSON)

    assert recover(redis) == 1
    assert redis.llen(QUEUE_KEYS["processing"]) == 0
    assert redis.llen(QUEUE_KEYS["jobs"]) == 1

    assert process_one(redis, RecordingProvider, WorkerState(), 1, CONFIG) is True
    assert len(_results(redis)) == 1
    assert redis.llen(QUEUE_KEYS["processing"]) == 0


def test_model_off_marks_semantic_items(monkeypatch):
    monkeypatch.setenv("MODEL_OFF", "1")

    def must_not_build():
        raise AssertionError("provider factory must not run with MODEL_OFF=1")

    redis = FakeRedis()
    redis.lpush(QUEUE_KEYS["jobs"], JOB_JSON)

    process_one(redis, must_not_build, WorkerState(), 1, CONFIG)

    [result] = _results(redis)
    semantic = result["results"][1]
    assert semantic["verdict"] == "unsure"
    assert semantic["unsureReason"] == "MODEL_OFF"
    assert result["model"] == "model-off"
    assert result["costUsd"] == 0


def test_spend_ceiling_overrides_forged_zero_lab_spend(monkeypatch):
    monkeypatch.delenv("MODEL_OFF", raising=False)
    provider = RecordingProvider()
    redis = FakeRedis()
    redis.lpush(QUEUE_KEYS["jobs"], JOB_JSON)  # fixture has labSpentUsd: 0
    state = WorkerState(spent_usd=CONFIG.max_spend_usd)

    process_one(redis, lambda: provider, state, 1, CONFIG)

    [result] = _results(redis)
    semantic = result["results"][1]
    assert semantic["verdict"] == "unsure"
    assert semantic["unsureReason"] == "COST_BUDGET_EXCEEDED"
    assert provider.calls == 0
    assert state.spent_usd == CONFIG.max_spend_usd


def test_spend_accumulates_until_ceiling(monkeypatch):
    monkeypatch.delenv("MODEL_OFF", raising=False)
    provider = RecordingProvider(cost=1.5)
    redis = FakeRedis()
    state = WorkerState()
    for i in range(3):
        # One lab per job: the process-wide ceiling is under test, not the per-lab cap.
        lab_id = f"c3e9a7b2-1d44-4f8e-a6b3-5e0f7d2c8{i:03d}"
        redis.lpush(QUEUE_KEYS["jobs"], _job_json(i, labId=lab_id))
        process_one(redis, lambda: provider, state, 1, CONFIG)

    reasons = [r["results"][1].get("unsureReason") for r in _results(redis)]
    assert provider.calls == 2
    assert reasons[::-1] == [None, None, "COST_BUDGET_EXCEEDED"]  # LPUSH: newest first


def test_queue_keys_match_shared_contract():
    contract = (
        Path(__file__).resolve().parents[3] / "packages/contracts/src/index.ts"
    ).read_text(encoding="utf-8")
    block = re.search(r"CHECKER_QUEUE_KEYS = \{(.*?)\}", contract, re.S)
    assert block is not None
    ts_keys = dict(re.findall(r"(\w+):\s*\"([^\"]+)\"", block.group(1)))
    assert ts_keys == QUEUE_KEYS


def _job_json(index: int, **overrides) -> str:
    job = json.loads(JOB_JSON)
    job["jobId"] = f"5b0c6f0e-3a43-4d6e-8f55-0d1f6c3b7{index:03d}"
    job.update(overrides)
    return json.dumps(job)


def test_burst_of_one_lab_stops_calling_model_once_cap_is_reached(monkeypatch):
    # Every job sends labSpentUsd 0; only the worker's own tally can see the earlier spend.
    monkeypatch.delenv("MODEL_OFF", raising=False)
    provider = RecordingProvider(cost=0.25)
    redis = FakeRedis()
    state = WorkerState()
    config = WorkerConfig(timeout_seconds=5.0, lab_max_cost_usd=1.0, max_spend_usd=100.0)
    for i in range(10):
        redis.lpush(QUEUE_KEYS["jobs"], _job_json(i, labSpentUsd=0))
        process_one(redis, lambda: provider, state, 1, config)

    results = _results(redis)[::-1]  # LPUSH: newest first
    assert provider.calls == 4
    assert [r["results"][1].get("unsureReason") for r in results] == (
        [None] * 4 + ["COST_BUDGET_EXCEEDED"] * 6
    )
    assert all(r["results"][1]["verdict"] == "unsure" for r in results[4:])


def test_job_lab_cap_overrides_environment_default(monkeypatch):
    monkeypatch.delenv("MODEL_OFF", raising=False)
    provider = RecordingProvider(cost=0.002)
    redis = FakeRedis()
    state = WorkerState()
    config = WorkerConfig(timeout_seconds=5.0, lab_max_cost_usd=1.0, max_spend_usd=100.0)
    for i in range(3):
        redis.lpush(QUEUE_KEYS["jobs"], _job_json(i, labMaxCostUsd=0.002))
        process_one(redis, lambda: provider, state, 1, config)

    reasons = [r["results"][1].get("unsureReason") for r in _results(redis)[::-1]]
    assert provider.calls == 1
    assert reasons == [None, "COST_BUDGET_EXCEEDED", "COST_BUDGET_EXCEEDED"]


def test_burst_with_reported_lab_spend_adds_to_that_spend(monkeypatch):
    # Every job reports the same stored spend 0.40; each call adds to it, not to zero.
    monkeypatch.delenv("MODEL_OFF", raising=False)
    provider = RecordingProvider(cost=0.06)
    redis = FakeRedis()
    state = WorkerState()
    config = WorkerConfig(timeout_seconds=5.0, lab_max_cost_usd=1.0, max_spend_usd=100.0)
    for i in range(10):
        redis.lpush(QUEUE_KEYS["jobs"], _job_json(i, labSpentUsd=0.40, labMaxCostUsd=0.50))
        process_one(redis, lambda: provider, state, 1, config)

    results = _results(redis)[::-1]  # LPUSH: newest first
    assert provider.calls == 2
    assert [r["results"][1].get("unsureReason") for r in results] == (
        [None] * 2 + ["COST_BUDGET_EXCEEDED"] * 8
    )
    assert all(r["results"][1]["verdict"] == "unsure" for r in results[2:])
