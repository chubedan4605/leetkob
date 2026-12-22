"""JSON logging for the checker worker: level, time (ISO), service, msg, ids, traceId/spanId."""

from __future__ import annotations

import contextlib
import contextvars
import json
import logging
import os
import sys
import traceback
from datetime import datetime, timezone
from typing import Any, Iterator

from opentelemetry import trace

from .redact import redact_string, redact_value

SERVICE = "leetkob-checker"
_context: contextvars.ContextVar[dict[str, str]] = contextvars.ContextVar("log_context", default={})
_STD = set(logging.LogRecord("", 0, "", 0, "", (), None).__dict__) | {"message", "asctime", "taskName"}


@contextlib.contextmanager
def log_context(**fields: str | None) -> Iterator[None]:
    """Adds submissionId/labId/jobId to every log line emitted inside the block."""
    token = _context.set({**_context.get(), **{k: v for k, v in fields.items() if v}})
    try:
        yield
    finally:
        _context.reset(token)


class ContextFilter(logging.Filter):
    """Copies the log_context ids onto the record so every handler (stdout JSON, OTLP) sees them."""

    def filter(self, record: logging.LogRecord) -> bool:
        for key, value in _context.get().items():
            setattr(record, key, value)
        return True


class JsonFormatter(logging.Formatter):
    def __init__(self, service: str = SERVICE) -> None:
        super().__init__()
        self.service = service

    def format(self, record: logging.LogRecord) -> str:
        return json.dumps(self.to_dict(record), ensure_ascii=False, default=str)

    def to_dict(self, record: logging.LogRecord) -> dict[str, Any]:
        rec: dict[str, Any] = {
            "level": record.levelname.lower().replace("warning", "warn"),
            "time": datetime.fromtimestamp(record.created, timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z"),
            "service": self.service,
            "msg": redact_string(record.getMessage()),
            "logger": record.name,
        }
        extras = {k: v for k, v in record.__dict__.items() if k not in _STD}
        rec.update(redact_value({**_context.get(), **extras}))
        sc = trace.get_current_span().get_span_context()
        if sc.is_valid:
            rec["traceId"] = format(sc.trace_id, "032x")
            rec["spanId"] = format(sc.span_id, "016x")
        if record.exc_info and record.exc_info[1] is not None:
            exc = record.exc_info[1]
            rec["error"] = {"type": type(exc).__name__, "message": redact_string(str(exc))}
            rec["stack"] = redact_string("".join(traceback.format_exception(*record.exc_info)))
        return rec


def configure_logging(service: str = SERVICE, stream: Any = None) -> logging.Handler:
    """Root logger -> one JSON line per record on stdout (plus OTLP when telemetry is enabled)."""
    handler = logging.StreamHandler(stream or sys.stdout)
    handler.setFormatter(JsonFormatter(service))
    handler.addFilter(ContextFilter())
    root = logging.getLogger()
    root.handlers[:] = [handler]
    root.setLevel(os.environ.get("LOG_LEVEL", "INFO").upper())
    return handler
