from __future__ import annotations

import json
import os
import socket
import time
from dataclasses import dataclass, field
from datetime import datetime, timezone
from typing import Any
from urllib.parse import urlparse

from . import PROMPT_VERSION
from .cli import build_provider
from .llm_provider import SemanticLLMProvider
from .pipeline import check_submission_constraints
from .sanitizer import sanitize_cpp_preserving_lines
from .schemas import ConstraintSpec


@dataclass
class HardCostCapTracker:
    """
    Enforces BOTH per-lab and global worker hard cost caps (PA#3 TV3 security note & FAQ-09).
    Once either cap is reached, NO further LLM calls are made and semantic constraints
    degrade deterministically to `unsure` (`COST_BUDGET_EXCEEDED`).
    """

    lab_max_cost_usd: float = 1.0
    worker_hard_cost_cap_usd: float = 5.0
    total_spent_usd: float = 0.0
    lab_spent_usd: dict[str, float] = field(default_factory=dict)

    def effective_lab_spend(self, lab_id: str, reported_lab_spend: float) -> float:
        return max(self.lab_spent_usd.get(lab_id, 0.0), reported_lab_spend)

    def effective_lab_cap(self, reported_lab_cap: float | None) -> float:
        base = self.lab_max_cost_usd if reported_lab_cap is None else min(
            self.lab_max_cost_usd, reported_lab_cap
        )
        remaining_global = max(0.0, self.worker_hard_cost_cap_usd - self.total_spent_usd)
        return min(base, remaining_global)

    def is_global_cap_reached(self) -> bool:
        return self.total_spent_usd >= self.worker_hard_cost_cap_usd

    def record_spend(self, lab_id: str, cost_usd: float) -> None:
        if cost_usd <= 0:
            return
        self.total_spent_usd = round(self.total_spent_usd + cost_usd, 6)
        self.lab_spent_usd[lab_id] = round(self.lab_spent_usd.get(lab_id, 0.0) + cost_usd, 6)


def process_checker_job_payload(
    raw_job: dict[str, Any],
    *,
    provider: SemanticLLMProvider,
    cost_tracker: HardCostCapTracker,
    timeout_seconds: float = 15.0,
) -> dict[str, Any]:
    """
    Processes a single checker job from Redis (`checker:jobs`) and produces a
    `checker:results` payload compatible with `@leetkob/contracts` CheckerResultPayloadSchema.
    """
    started = time.monotonic()
    submission_id = str(raw_job.get("submissionId") or raw_job.get("submission_id") or "")
    lab_id = str(raw_job.get("labId") or raw_job.get("lab_id") or "")
    statement_md = str(raw_job.get("statementMd") or raw_job.get("statement_md") or "")
    source_code = str(raw_job.get("sourceCode") or raw_job.get("source_code") or "")

    raw_constraints = raw_job.get("constraints") or []
    constraints = [
        ConstraintSpec.model_validate(
            {
                "id": str(c.get("id") or c.get("code") or ""),
                "description": str(c.get("description") or ""),
                "deduction": float(c.get("deduction", 1.0)),
            }
        )
        for c in raw_constraints
    ]

    reported_spent = float(raw_job.get("labSpentCostUsd") or raw_job.get("lab_spent_cost_usd") or 0.0)
    reported_cap_raw = raw_job.get("labMaxCostUsd") or raw_job.get("lab_max_cost_usd")
    reported_cap = float(reported_cap_raw) if reported_cap_raw is not None else None

    effective_spent = cost_tracker.effective_lab_spend(lab_id, reported_spent)
    if cost_tracker.is_global_cap_reached():
        # Force budget exceeded path cleanly inside check_submission_constraints
        effective_cap = effective_spent
    else:
        effective_cap = cost_tracker.effective_lab_cap(reported_cap)
        if effective_cap < effective_spent:
            effective_cap = effective_spent

    sanitized_code, _ = sanitize_cpp_preserving_lines(source_code)
    findings, incurred_cost = check_submission_constraints(
        statement_md=statement_md,
        constraints=constraints,
        source_code=source_code,
        provider=provider,
        timeout_seconds=timeout_seconds,
        lab_spent_usd=effective_spent,
        lab_max_cost_usd=effective_cap,
    )
    cost_tracker.record_spend(lab_id, incurred_cost)
    latency_ms = int((time.monotonic() - started) * 1000)

    return {
        "submissionId": submission_id,
        "labId": lab_id,
        "model": provider.model_name,
        "promptVersion": PROMPT_VERSION,
        "checkedAt": datetime.now(timezone.utc).isoformat(),
        "costUsd": incurred_cost,
        "latencyMs": latency_ms,
        "sanitizedSource": sanitized_code,
        "results": [
            {
                "constraintId": f.constraint,
                "source": f.source,
                "verdict": f.verdict,
                "evidence": [ev.model_dump() for ev in f.evidence],
                "reason": f.reason,
                **({"unsureReason": f.unsure_reason} if f.unsure_reason else {}),
            }
            for f in findings
        ],
    }


class MinimalRespRedisClient:
    """Zero-dependency RESP2 client supporting AUTH, PING, BRPOP, and LPUSH over TCP."""

    def __init__(self, redis_url: str, timeout_seconds: float = 10.0) -> None:
        parsed = urlparse(redis_url)
        self.host = parsed.hostname or "redis"
        self.port = parsed.port or 6379
        self.password = parsed.password
        self.timeout_seconds = timeout_seconds
        self._sock: socket.socket | None = None
        self._rfile: Any = None

    def connect(self) -> None:
        self.close()
        sock = socket.create_connection((self.host, self.port), timeout=self.timeout_seconds)
        self._sock = sock
        self._rfile = sock.makefile("rb")
        if self.password:
            resp = self.command("AUTH", self.password)
            if resp != "OK":
                raise RuntimeError(f"Redis AUTH failed: {resp!r}")

    def close(self) -> None:
        if self._rfile is not None:
            try:
                self._rfile.close()
            except OSError:
                pass
            self._rfile = None
        if self._sock is not None:
            try:
                self._sock.close()
            except OSError:
                pass
            self._sock = None

    def _read_line(self) -> bytes:
        assert self._rfile is not None
        line = self._rfile.readline()
        if not line:
            raise ConnectionError("Redis connection closed")
        return line[:-2] if line.endswith(b"\r\n") else line.rstrip(b"\n")

    def _read_resp(self) -> Any:
        assert self._rfile is not None
        line = self._read_line()
        prefix = line[:1]
        body = line[1:]
        if prefix == b"+":
            return body.decode("utf-8")
        if prefix == b"-":
            raise RuntimeError(f"Redis error: {body.decode('utf-8', errors='replace')}")
        if prefix == b":":
            return int(body)
        if prefix == b"$":
            length = int(body)
            if length == -1:
                return None
            data = self._rfile.read(length + 2)
            return data[:-2].decode("utf-8")
        if prefix == b"*":
            count = int(body)
            if count == -1:
                return None
            return [self._read_resp() for _ in range(count)]
        raise RuntimeError(f"Unexpected RESP prefix: {prefix!r}")

    def command(self, *args: str) -> Any:
        if self._sock is None:
            self.connect()
        assert self._sock is not None
        parts = [f"*{len(args)}\r\n".encode("utf-8")]
        for arg in args:
            encoded = arg.encode("utf-8")
            parts.append(f"${len(encoded)}\r\n".encode("utf-8"))
            parts.append(encoded + b"\r\n")
        self._sock.sendall(b"".join(parts))
        return self._read_resp()

    def brpop(self, key: str, block_seconds: int = 5) -> str | None:
        res = self.command("BRPOP", key, str(block_seconds))
        if isinstance(res, list) and len(res) == 2 and isinstance(res[1], str):
            return res[1]
        return None

    def lpush(self, key: str, value: str) -> int:
        return int(self.command("LPUSH", key, value))


def run_worker_forever() -> None:
    redis_url = os.environ.get("REDIS_URL", "redis://redis:6379")
    jobs_key = os.environ.get("CHECKER_JOBS_QUEUE", "checker:jobs")
    results_key = os.environ.get("CHECKER_RESULTS_QUEUE", "checker:results")
    provider_kind = os.environ.get("CHECKER_PROVIDER", "gemini")
    timeout_seconds = float(os.environ.get("LLM_TIMEOUT_SECONDS", "15"))
    lab_max_cost_usd = float(os.environ.get("LAB_MAX_COST_USD", "1.0"))
    worker_hard_cost_cap_usd = float(os.environ.get("WORKER_HARD_COST_CAP_USD", "5.0"))

    provider = build_provider(provider_kind)
    cost_tracker = HardCostCapTracker(
        lab_max_cost_usd=lab_max_cost_usd,
        worker_hard_cost_cap_usd=worker_hard_cost_cap_usd,
    )
    client = MinimalRespRedisClient(redis_url=redis_url, timeout_seconds=15.0)

    print(
        f"[leetkob-checker-worker] Starting (jobs={jobs_key}, results={results_key}, "
        f"model={provider.model_name}, lab_cap=${lab_max_cost_usd:.2f}, "
        f"hard_cap=${worker_hard_cost_cap_usd:.2f})",
        flush=True,
    )

    while True:
        try:
            raw_msg = client.brpop(jobs_key, block_seconds=5)
            if raw_msg is None:
                continue
            job_obj = json.loads(raw_msg)
            result_obj = process_checker_job_payload(
                job_obj,
                provider=provider,
                cost_tracker=cost_tracker,
                timeout_seconds=timeout_seconds,
            )
            client.lpush(results_key, json.dumps(result_obj, ensure_ascii=False))
            print(
                f"[leetkob-checker-worker] Checked submission={result_obj['submissionId']} "
                f"cost=${result_obj['costUsd']:.5f} total=${cost_tracker.total_spent_usd:.5f}",
                flush=True,
            )
        except KeyboardInterrupt:
            break
        except Exception as exc:
            print(f"[leetkob-checker-worker] Error: {exc}", flush=True)
            client.close()
            time.sleep(2.0)

    client.close()


if __name__ == "__main__":
    run_worker_forever()
