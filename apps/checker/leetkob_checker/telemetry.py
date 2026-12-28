"""OpenTelemetry for the checker. Everything is a no-op unless OTEL_EXPORTER_OTLP_ENDPOINT is set.

Exporters read the standard OTEL_EXPORTER_OTLP_ENDPOINT / _HEADERS; OTEL_SERVICE_NAME and
OTEL_RESOURCE_ATTRIBUTES set the resource. Never put prompts, code or keys in attributes.
"""

from __future__ import annotations

import contextvars
import logging
import os
import time
from collections.abc import Mapping
from dataclasses import dataclass, field
from typing import Any

from opentelemetry import context as otel_context
from opentelemetry import metrics, trace
from opentelemetry.trace.propagation.tracecontext import TraceContextTextMapPropagator

from .logging_json import _STD, ContextFilter
from .redact import redact_string, redact_value

_log = logging.getLogger(__name__)
EXPORT_TIMEOUT_S = 5  # also bounds shutdown/flush at exit
TRACER_NAME = "leetkob.checker"
_propagator = TraceContextTextMapPropagator()


def telemetry_enabled(env: Mapping[str, str] | None = None) -> bool:
    env = os.environ if env is None else env
    return bool(env.get("OTEL_EXPORTER_OTLP_ENDPOINT", "").strip()) and env.get("OTEL_SDK_DISABLED") != "true"


def init_telemetry(default_service: str = "leetkob-checker", env: Mapping[str, str] | None = None) -> bool:
    """Starts OTLP trace/metric/log export. Returns False (and does nothing) without an endpoint."""
    env = os.environ if env is None else env
    if not telemetry_enabled(env):
        return False
    from opentelemetry.exporter.otlp.proto.http._log_exporter import OTLPLogExporter
    from opentelemetry.exporter.otlp.proto.http.metric_exporter import OTLPMetricExporter
    from opentelemetry.exporter.otlp.proto.http.trace_exporter import OTLPSpanExporter
    from opentelemetry.sdk.logs import LoggerProvider
    from opentelemetry.sdk.logs.export import BatchLogRecordProcessor
    from opentelemetry.sdk.metrics import MeterProvider
    from opentelemetry.sdk.metrics.export import PeriodicExportingMetricReader
    from opentelemetry.sdk.resources import Resource
    from opentelemetry.sdk.trace import TracerProvider
    from opentelemetry.sdk.trace.export import BatchSpanProcessor

    named = bool(env.get("OTEL_SERVICE_NAME")) or "service.name" in env.get("OTEL_RESOURCE_ATTRIBUTES", "")
    resource = Resource.create({} if named else {"service.name": default_service})

    tracer_provider = TracerProvider(resource=resource)
    tracer_provider.add_span_processor(BatchSpanProcessor(OTLPSpanExporter(timeout=EXPORT_TIMEOUT_S)))
    trace.set_tracer_provider(tracer_provider)

    reader = PeriodicExportingMetricReader(
        OTLPMetricExporter(timeout=EXPORT_TIMEOUT_S), export_interval_millis=int(env.get("OTEL_METRIC_EXPORT_INTERVAL", "15000"))
    )
    metrics.set_meter_provider(MeterProvider(resource=resource, metric_readers=[reader]))

    from opentelemetry._logs import set_logger_provider

    logger_provider = LoggerProvider(resource=resource)
    logger_provider.add_log_record_processor(BatchLogRecordProcessor(OTLPLogExporter(timeout=EXPORT_TIMEOUT_S)))
    set_logger_provider(logger_provider)
    logging.getLogger().addHandler(build_log_handler(logger_provider))
    return True


def build_log_handler(logger_provider: Any) -> logging.Handler:
    """stdlib logging -> OTLP bridge (LoggingHandler lives in opentelemetry-instrumentation-logging since SDK 1.46)."""
    from opentelemetry.instrumentation.logging.handler import LoggingHandler

    handler = LoggingHandler(level=logging.NOTSET, logger_provider=logger_provider)
    handler.addFilter(ContextFilter())  # before redaction so ids become record attributes
    handler.addFilter(_RedactFilter())
    return handler


def safe_init_telemetry(default_service: str = "leetkob-checker") -> bool:
    """init_telemetry that can never take the worker down: failure logs a redacted warning and runs without export."""
    try:
        return init_telemetry(default_service)
    except Exception as exc:  # noqa: BLE001 - telemetry is optional
        _log.warning("telemetry disabled, init failed: %s: %s", type(exc).__name__, redact_string(str(exc))[:200])
        return False


class _RedactFilter(logging.Filter):
    def filter(self, record: logging.LogRecord) -> bool:
        record.msg = redact_string(record.getMessage())
        record.args = None
        for key in [k for k in record.__dict__ if k not in _STD]:
            record.__dict__[key] = redact_value({key: record.__dict__[key]})[key]
        if record.exc_info and record.exc_info[1] is not None:
            exc = record.exc_info[1]
            record.msg = f"{record.msg} [{type(exc).__name__}: {redact_string(str(exc))}]"
            record.exc_info = None
            record.exc_text = None
        return True


def tracer() -> trace.Tracer:
    return trace.get_tracer(TRACER_NAME)


def current_traceparent() -> str | None:
    carrier: dict[str, str] = {}
    _propagator.inject(carrier)
    return carrier.get("traceparent")


def context_from_traceparent(traceparent: str | None) -> otel_context.Context:
    """Context whose active span is the remote parent (fresh root when absent or invalid)."""
    if not traceparent:
        return otel_context.Context()
    return _propagator.extract({"traceparent": traceparent}, context=otel_context.Context())


def safe_attrs(attrs: Mapping[str, Any]) -> dict[str, Any]:
    return {k: v for k, v in redact_value(dict(attrs)).items() if v is not None}


def record_span_error(span: trace.Span, exc: BaseException) -> None:
    """Class name and redacted message only; SDK messages can echo request details."""
    span.record_exception(Exception(f"{type(exc).__name__}: {redact_string(str(exc))[:200]}"))
    span.set_status(trace.StatusCode.ERROR, type(exc).__name__)


@dataclass
class CallStats:
    """Totals of the model attempts made while one job runs (rides back in the checker result)."""

    outcomes: dict[str, int] = field(default_factory=dict)
    input_tokens: int = 0
    output_tokens: int = 0
    cost_usd: float = 0.0
    latency_ms: int = 0
    model: str | None = None


_stats: contextvars.ContextVar[CallStats | None] = contextvars.ContextVar("call_stats", default=None)


def start_call_stats() -> CallStats:
    stats = CallStats()
    _stats.set(stats)
    return stats


_instruments: dict[str, Any] = {}


def _inst() -> dict[str, Any]:
    if not _instruments:
        meter = metrics.get_meter("leetkob")
        _instruments.update(
            calls=meter.create_counter("leetkob.model.calls", description="Model attempts by outcome"),
            latency=meter.create_histogram("leetkob.model.latency", unit="s", description="Model attempt latency"),
            tokens=meter.create_counter("leetkob.model.tokens", description="Model tokens by direction"),
            cost=meter.create_counter("leetkob.model.cost", unit="USD", description="Estimated model spend"),
            job=meter.create_histogram("leetkob.checker.job.duration", unit="s", description="Checker job duration"),
        )
    return _instruments


def reset_instruments() -> None:
    _instruments.clear()


def record_job_duration(seconds: float) -> None:
    _inst()["job"].record(seconds)


def record_llm_call(
    *,
    outcome: str,
    latency_ms: int,
    model: str | None,
    request_id: str | None = None,
    input_tokens: int | None = None,
    output_tokens: int | None = None,
    cost_usd: float | None = None,
    error: BaseException | None = None,
    constraint_ids: list[str] | None = None,
) -> None:
    """One `checker.llm_call` span, one log line and model metrics per provider attempt
    (never prompt or reply text). `constraint_ids` are the ids sent to the model in this call,
    so a trace or a log query shows that hard-rule constraints never reach the model (rule D1)."""
    end_ns = time.time_ns()
    attrs = {
        "leetkob.constraint_ids": list(constraint_ids) if constraint_ids is not None else None,
        "gen_ai.system": "gemini",
        "gen_ai.request.model": model,
        "gen_ai.usage.input_tokens": input_tokens,
        "gen_ai.usage.output_tokens": output_tokens,
        "gen_ai.response.id": request_id,
        "leetkob.cost_usd": cost_usd,
        "leetkob.outcome": outcome,
        "leetkob.latency_ms": latency_ms,
    }
    span = tracer().start_span("checker.llm_call", start_time=end_ns - latency_ms * 1_000_000, attributes=safe_attrs(attrs))
    if outcome != "ok":
        if error is not None:
            span.set_attribute("error.type", type(error).__name__)
        span.set_status(trace.StatusCode.ERROR, outcome)
    span.end(end_time=end_ns)
    _log.info(
        "checker model call",
        extra={
            "constraint_ids": list(constraint_ids) if constraint_ids is not None else None,
            "outcome": outcome,
            "model": model,
            "latencyMs": latency_ms,
            "costUsd": cost_usd,
        },
    )

    labels ={"outcome": outcome, "gen_ai.request.model": model or "unknown"}
    inst = _inst()
    inst["calls"].add(1, labels)
    inst["latency"].record(latency_ms / 1000, labels)
    if input_tokens:
        inst["tokens"].add(input_tokens, {"direction": "input", "gen_ai.request.model": model or "unknown"})
    if output_tokens:
        inst["tokens"].add(output_tokens, {"direction": "output", "gen_ai.request.model": model or "unknown"})
    if cost_usd:
        inst["cost"].add(cost_usd, {"gen_ai.request.model": model or "unknown"})

    stats = _stats.get()
    if stats is not None:
        stats.outcomes[outcome] = stats.outcomes.get(outcome, 0) + 1
        stats.input_tokens += input_tokens or 0
        stats.output_tokens += output_tokens or 0
        stats.cost_usd += cost_usd or 0.0
        stats.latency_ms += latency_ms
        stats.model = model or stats.model
