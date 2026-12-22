from __future__ import annotations

import json
import re
import threading
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path


@dataclass(frozen=True)
class CallMeta:
    """What a provider knows about one successful call; never the prompt or the reply text."""

    model: str | None = None
    request_id: str | None = None
    input_tokens: int | None = None
    output_tokens: int | None = None


class ProviderReply(tuple):
    """`(raw_json, cost_usd)` exactly as before, with the call's metadata riding along as `.meta`."""

    meta: CallMeta | None

    def __new__(cls, raw_json: str, cost_usd: float, meta: CallMeta | None = None):
        self = super().__new__(cls, (raw_json, cost_usd))
        self.meta = meta
        return self


_STATUS_RE = re.compile(r"^[A-Z][A-Z_]{1,40}$")


def http_error_fields(exc: BaseException) -> dict[str, int | str | None]:
    """HTTP code and status name of a provider error. The message is never read."""
    code = getattr(exc, "code", None)
    status = getattr(exc, "status", None)
    return {
        "http_code": code if isinstance(code, int) else None,
        "http_status": status if isinstance(status, str) and _STATUS_RE.match(status) else None,
    }


class CallLog:
    """Append-only JSONL, one line per provider attempt. Starts empty so the file always exists."""

    def __init__(self, path: Path) -> None:
        self._path = path
        self._lock = threading.Lock()
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text("", encoding="utf-8")

    def record(
        self,
        *,
        solution: str,
        constraints: list[str],
        outcome: str,
        latency_ms: int,
        model: str | None,
        meta: CallMeta | None = None,
        cost_usd: float | None = None,
        error: BaseException | None = None,
    ) -> None:
        line = {
            "ts": datetime.now(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z"),
            "solution": solution,
            "constraints": constraints,
            "model": (meta.model if meta and meta.model else model),
            "request_id": meta.request_id if meta else None,
            "input_tokens": meta.input_tokens if meta else None,
            "output_tokens": meta.output_tokens if meta else None,
            "cost_usd": cost_usd,
            "latency_ms": latency_ms,
            "outcome": outcome,
        }
        if outcome == "provider_error" and error is not None:
            line.update(http_error_fields(error))
        with self._lock, self._path.open("a", encoding="utf-8") as fh:
            fh.write(json.dumps(line, ensure_ascii=False) + "\n")
