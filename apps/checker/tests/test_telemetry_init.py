"""PA#5 criterion 3 follow-ups: init against the installed OTel SDK, non-fatal init, log ids on OTLP records."""

from __future__ import annotations

import logging
import os
import subprocess
import sys

import pytest
from opentelemetry.instrumentation.logging.handler import LoggingHandler
from opentelemetry.sdk.logs import LoggerProvider

from leetkob_checker import telemetry, worker
from leetkob_checker.logging_json import ContextFilter, log_context
from leetkob_checker.redact import redact_string

PROBE = """
import logging
from leetkob_checker.telemetry import init_telemetry
from opentelemetry import trace, metrics
assert init_telemetry() is True
print(type(trace.get_tracer_provider()).__name__, type(metrics.get_meter_provider()).__name__,
      any(type(h).__name__ == "LoggingHandler" for h in logging.getLogger().handlers))
"""


def test_init_telemetry_works_with_installed_sdk_and_unreachable_endpoint():
    env = {**os.environ, "OTEL_EXPORTER_OTLP_ENDPOINT": "http://127.0.0.1:9", "OTEL_METRIC_EXPORT_INTERVAL": "60000"}
    env.pop("OTEL_SDK_DISABLED", None)
    done = subprocess.run([sys.executable, "-W", "error::ImportWarning", "-c", PROBE], env=env, capture_output=True, text=True, timeout=60)
    assert done.returncode == 0, done.stderr
    assert done.stdout.split() == ["TracerProvider", "MeterProvider", "True"]


def test_safe_init_telemetry_swallows_failures_and_redacts(monkeypatch, caplog):
    def boom(*_a, **_k):
        raise ImportError("cannot import LoggingHandler key=AIzaSyD-FAKEFAKEFAKEFAKEFAKEFAKEFAKE123")

    monkeypatch.setattr(telemetry, "init_telemetry", boom)
    with caplog.at_level(logging.WARNING):
        assert telemetry.safe_init_telemetry() is False
    assert "telemetry disabled" in caplog.text
    assert "AIzaSy" not in caplog.text


def test_worker_main_starts_even_when_telemetry_init_breaks(monkeypatch):
    class Reached(Exception):
        pass

    import redis as redis_lib

    def boom(*_a, **_k):
        raise ImportError("broken sdk")

    def reached(_client):
        raise Reached

    monkeypatch.setattr(telemetry, "init_telemetry", boom)
    monkeypatch.setenv("REDIS_URL", "redis://127.0.0.1:1/0")
    monkeypatch.setattr(redis_lib.Redis, "from_url", staticmethod(lambda *a, **k: object()))
    monkeypatch.setattr(worker, "recover", reached)
    monkeypatch.setattr(worker, "configure_logging", lambda *a, **k: None)
    with pytest.raises(Reached):
        worker.main()


def test_otlp_records_carry_submission_labels_and_redacted_extras():
    from opentelemetry.sdk.logs.export import InMemoryLogRecordExporter, SimpleLogRecordProcessor

    exporter = InMemoryLogRecordExporter()
    provider = LoggerProvider()
    provider.add_log_record_processor(SimpleLogRecordProcessor(exporter))
    handler = telemetry.build_log_handler(provider)
    assert isinstance(handler, LoggingHandler)
    log = logging.getLogger("otlp-ids-test")
    log.propagate = False
    log.setLevel(logging.INFO)
    log.addHandler(handler)
    try:
        with log_context(submissionId="s-1", labId="l-1", jobId="j-1"):
            log.info("hello 21127123", extra={"prompt": "secret prompt"})
        log.info("outside")
    finally:
        log.removeHandler(handler)
    inside, outside = [r.log_record.attributes for r in exporter.get_finished_logs()]
    assert inside["submissionId"] == "s-1" and inside["labId"] == "l-1" and inside["jobId"] == "j-1"
    assert inside["prompt"] == "[REDACTED]"
    assert "submissionId" not in outside
    assert "21127123" not in exporter.get_finished_logs()[0].log_record.body


def test_context_filter_sets_attributes_on_record():
    rec = logging.LogRecord("x", logging.INFO, "f", 1, "m", (), None)
    with log_context(submissionId="s-9"):
        assert ContextFilter().filter(rec) is True
    assert rec.submissionId == "s-9"


def test_student_id_like_tokens_are_masked_in_free_text():
    out = redact_string("boom 21127123 Nguyen Van A, ids 17012345 and 2312345678 stay, 99999999 too")
    assert "21127123" not in out and "17012345" not in out
    assert "2312345678" in out  # 10 digits is not a student id
    assert "99999999" in out  # same prefix window as scripts/audit-log-hygiene.mjs: 17-29
