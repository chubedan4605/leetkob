"""Shared redaction for every log line, span attribute and exception text (PA#5 criterion 3).

Mirrors packages/telemetry/src/redact.ts: no model API key, student name/ID, prompt, source code,
password, token or Authorization header may reach a log or a trace.
"""

from __future__ import annotations

import re
from typing import Any

REDACTED = "[REDACTED]"

_SENSITIVE_KEYS = {
    "authorization", "cookie", "setcookie", "password", "passwd", "secret", "token", "accesstoken",
    "refreshtoken", "apikey", "xapikey", "xgoogapikey", "geminiapikey", "llmapikey", "sourcecode",
    "sanitizedsource", "statementmd", "prompt", "systeminstruction", "contents", "rawresponsejson",
    "studentcode", "studentid", "studentname", "fullname", "email", "mssv", "otlpheaders",
}  # fmt: skip

_RULES: list[tuple[re.Pattern[str], str]] = [
    (re.compile(r"<student_code>[\s\S]*?(</student_code>|$)", re.I), "<student_code>[REDACTED]</student_code>"),
    (
        re.compile(r"\b(authorization|proxy-authorization)\b(\s*[:=]\s*)(?:bearer|basic)?\s*[^\s,;&\"']+", re.I),
        r"\1\2" + REDACTED,
    ),
    (re.compile(r"\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{6,}"), r"\1 " + REDACTED),
    (re.compile(r"AIza[0-9A-Za-z_-]{20,}"), REDACTED),
    (re.compile(r"\bsk-[A-Za-z0-9_-]{16,}"), REDACTED),
    (re.compile(r"\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]*"), REDACTED),
    (
        re.compile(
            r"\b((?:x-goog-)?api[_-]?key|key|access[_-]?token|refresh[_-]?token|token|password|passwd|secret)"
            r"(\s*[=:]\s*)(?!\[REDACTED\])(\"[^\"]*\"|'[^']*'|[^\s&,;\"']+)",
            re.I,
        ),
        r"\1\2" + REDACTED,
    ),
    # Student ids (8 digits, intake 17-29); same pattern as scripts/audit-log-hygiene.mjs. Names cannot be detected.
    (re.compile(r"\b(?:1[7-9]|2[0-9])\d{6}\b"), REDACTED),
    (re.compile(r"\b([a-z][a-z0-9+.-]*://)[^\s/@:]+(?::[^\s/@]*)?@", re.I), r"\1" + REDACTED + "@"),
]


def _norm(key: str) -> str:
    return key.lower().replace("_", "").replace("-", "")


_SENSITIVE = {_norm(k) for k in _SENSITIVE_KEYS}


def is_sensitive_key(key: str) -> bool:
    k = _norm(key)
    return k in _SENSITIVE or k.endswith("password") or k.endswith("secret")


def redact_string(text: str) -> str:
    out = text
    for rx, repl in _RULES:
        out = rx.sub(repl, out)
    return out


def redact_value(value: Any, depth: int = 0) -> Any:
    if isinstance(value, str):
        return redact_string(value)
    if isinstance(value, dict):
        if depth > 6:
            return "[Truncated]"
        return {
            str(k): REDACTED if is_sensitive_key(str(k)) and v is not None else redact_value(v, depth + 1)
            for k, v in value.items()
        }
    if isinstance(value, (list, tuple)):
        return [redact_value(v, depth + 1) for v in value]
    if isinstance(value, BaseException):
        return {"type": type(value).__name__, "message": redact_string(str(value))}
    return value
