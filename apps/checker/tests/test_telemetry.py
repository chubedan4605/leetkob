"""PA#5 criterion 3: structured logs, redaction, trace linkage and model metrics, all offline."""

from __future__ import annotations

import io
import json
import logging

import pytest
from opentelemetry import metrics, trace
from opentelemetry.sdk.metrics import MeterProvider
from opentelemetry.sdk.metrics.export import InMemoryMetricReader
from opentelemetry.sdk.trace import TracerProvider
from opentelemetry.sdk.trace.export import SimpleSpanProcessor
from opentelemetry.sdk.trace.export.in_memory_span_exporter import InMemorySpanExporter

from leetkob_checker import telemetry
from leetkob_checker.call_log import CallMeta, ProviderReply
from leetkob_checker.jobs import QUEUE_KEYS
from leetkob_checker.logging_json import JsonFormatter, configure_logging, log_context
from leetkob_checker.redact import redact_string, redact_value
from leetkob_checker.worker import WorkerConfig, WorkerState, process_one
from test_worker import JOB_JSON, FakeRedis

# Global providers can be set once per process: set them at collection time, before other tests run.
SPANS = InMemorySpanExporter()
_tp = TracerProvider()
_tp.add_span_processor(SimpleSpanProcessor(SPANS))
trace.set_tracer_provider(_tp)
READER = InMemoryMetricReader()
metrics.set_meter_provider(MeterProvider(metric_readers=[READER]))

FAKE_KEY = "AIzaSyD-FAKEFAKEFAKEFAKEFAKEFAKEFAKE123"
CONFIG = WorkerConfig(timeout_seconds=5.0, lab_max_cost_usd=1.0, max_spend_usd=2.0)
PARENT_TP = "00-0af7651916cd43dd8448eb211c80319c-b7ad6b7169203331-01"


class MetaProvider:
    model_name = "gemini-test"

    def evaluate_semantic_constraints(self, statement_md, constraints, sanitized_code, original_lines, timeout_seconds):
        results = [{"constraint": c.id, "verdict": "pass", "evidence": [], "reason": "ok"} for c in constraints]
        meta = CallMeta(model="gemini-test", request_id="resp-123", input_tokens=300, output_tokens=40)
        return ProviderReply(json.dumps({"results": results}), 0.002, meta)


def _run(job_json: str, provider) -> dict:
    redis = FakeRedis()
    redis.lpush(QUEUE_KEYS["jobs"], job_json)
    process_one(redis, lambda: provider, WorkerState(), 1, CONFIG)
    return json.loads(redis.lists[QUEUE_KEYS["results"]][0])


def _metric_points() -> dict[tuple[str, tuple], float]:
    out: dict[tuple[str, tuple], float] = {}
    data = READER.get_metrics_data()
    for rm in data.resource_metrics if data else []:
        for sm in rm.scope_metrics:
            for m in sm.metrics:
                for dp in m.data.data_points:
                    val = getattr(dp, "value", None)
                    out[(m.name, tuple(sorted(dp.attributes.items())))] = val if val is not None else dp.count
    return out


def test_trace_continues_from_traceparent_and_result_carries_model_stats(monkeypatch):
    monkeypatch.delenv("MODEL_OFF", raising=False)
    SPANS.clear()
    job = json.loads(JOB_JSON) | {"traceparent": PARENT_TP, "enqueuedAt": "2026-11-29T07:00:00.000Z"}
    result = _run(json.dumps(job), MetaProvider())

    spans = {s.name: s for s in SPANS.get_finished_spans()}
    for name in ("checker.job", "checker.sanitize", "checker.hard_rules", "checker.llm_call"):
        assert name in spans, name
    job_span = spans["checker.job"]
    assert format(job_span.context.trace_id, "032x") == "0af7651916cd43dd8448eb211c80319c"
    assert format(job_span.parent.span_id, "016x") == "b7ad6b7169203331"
    for child in ("checker.sanitize", "checker.hard_rules", "checker.llm_call"):
        assert spans[child].parent.span_id == job_span.context.span_id
    llm = spans["checker.llm_call"].attributes
    assert llm["gen_ai.system"] == "gemini"
    assert llm["gen_ai.request.model"] == "gemini-test"
    assert llm["gen_ai.usage.input_tokens"] == 300
    assert llm["gen_ai.usage.output_tokens"] == 40
    assert llm["leetkob.cost_usd"] == pytest.approx(0.002)
    assert llm["leetkob.outcome"] == "ok"
    assert llm["gen_ai.response.id"] == "resp-123"

    assert result["traceparent"].split("-")[1] == "0af7651916cd43dd8448eb211c80319c"
    assert result["traceparent"].split("-")[2] == format(job_span.context.span_id, "016x")
    assert result["inputTokens"] == 300 and result["outputTokens"] == 40
    assert result["modelCalls"] == {"ok": 1}
    assert result["latencyMs"] >= 0 and result["model"] == "gemini-test"

    pts = _metric_points()
    assert pts[("leetkob.model.calls", (("gen_ai.request.model", "gemini-test"), ("outcome", "ok")))] >= 1
    assert pts[("leetkob.model.tokens", (("direction", "input"), ("gen_ai.request.model", "gemini-test")))] >= 300
    assert any(name == "leetkob.model.cost" for name, _ in pts)


def test_job_without_traceparent_still_works(monkeypatch):
    monkeypatch.delenv("MODEL_OFF", raising=False)
    result = _run(JOB_JSON, MetaProvider())
    assert result["traceparent"]  # a fresh root trace, so the API span can still be linked


def test_logs_are_json_with_ids_and_no_secrets(monkeypatch):
    monkeypatch.delenv("MODEL_OFF", raising=False)
    SPANS.clear()
    buf = io.StringIO()
    handler = configure_logging(stream=buf)
    try:
        job = json.loads(JOB_JSON) | {"sourceCode": "int main() { /* Nguyen Van A 21127123 */ return 0; }"}
        _run(json.dumps(job), MetaProvider())
        with log_context(submissionId="s-1", labId="l-1", jobId="j-1"):
            try:
                raise RuntimeError(f"upstream said key={FAKE_KEY} Bearer abcdef123456")
            except RuntimeError:
                logging.getLogger("t").exception("call failed password=hunter2pw", extra={"prompt": "<student_code>x</student_code>"})
    finally:
        logging.getLogger().removeHandler(handler)
    text = buf.getvalue()
    recs = [json.loads(line) for line in text.splitlines()]
    assert recs, "no log lines"
    for r in recs:
        assert {"level", "time", "service", "msg"} <= set(r)
        assert r["service"] == "leetkob-checker"
    started = next(r for r in recs if r["msg"] == "checker job started")
    assert started["submissionId"] and started["jobId"] and started["labId"] and started["traceId"]
    for secret in (FAKE_KEY, "hunter2pw", "abcdef123456", "21127123", "Nguyen", "<student_code>x"):
        assert secret not in text, secret


def test_spans_never_hold_secrets(monkeypatch):
    SPANS.clear()
    telemetry.record_llm_call(
        outcome="provider_error", latency_ms=5, model=f"m key={FAKE_KEY}", error=RuntimeError(f"key={FAKE_KEY}")
    )
    dump = json.dumps([[dict(s.attributes), [dict(e.attributes) for e in s.events], str(s.status.description)] for s in SPANS.get_finished_spans()], default=str)
    assert FAKE_KEY not in dump


def test_redaction_helpers():
    out = redact_string(f"GET https://x/y?key={FAKE_KEY} redis://u:pw1234@h Authorization: Basic dXNlcjp0b2tlbg==")
    for s in (FAKE_KEY, "pw1234", "dXNlcjp0b2tlbg=="):
        assert s not in out
    assert redact_string(out) == out
    assert redact_value({"sourceCode": "abc", "n": 1, "nested": {"password": "p"}}) == {
        "sourceCode": "[REDACTED]", "n": 1, "nested": {"password": "[REDACTED]"},
    }


def test_formatter_marks_warning_as_warn():
    rec = logging.LogRecord("n", logging.WARNING, "f", 1, "hello", (), None)
    assert json.loads(JsonFormatter().format(rec))["level"] == "warn"


def test_telemetry_is_noop_without_endpoint():
    assert telemetry.init_telemetry(env={}) is False
