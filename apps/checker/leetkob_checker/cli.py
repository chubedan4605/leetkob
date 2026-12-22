from __future__ import annotations

import argparse
import json
import logging
import os
import sys
from collections import Counter
from collections.abc import Callable
from pathlib import Path

from . import PROMPT_VERSION
from .call_log import CallLog
from .llm_provider import GeminiProvider, SemanticLLMProvider
from .pipeline import check_submission_constraints
from .schemas import ConstraintSpec, EvalPredictionRow


class _CountingProvider:
    """Delegates to the real provider and counts every attempted model call (retries included)."""

    def __init__(
        self, inner: SemanticLLMProvider, counter: list[int], errors: Counter[str]
    ) -> None:
        self._inner = inner
        self._counter = counter
        self._errors = errors

    def evaluate_semantic_constraints(self, **kwargs):
        self._counter.append(1)
        try:
            return self._inner.evaluate_semantic_constraints(**kwargs)
        except Exception as exc:
            code = getattr(exc, "code", None)
            self._errors[str(code) if code is not None else type(exc).__name__] += 1
            raise

    def __getattr__(self, name: str):
        return getattr(self._inner, name)


def load_constraints(path: Path) -> list[ConstraintSpec]:
    """Reads a problem's constraints.json (`text` as published, or `description`)."""
    raw = json.loads(path.read_text(encoding="utf-8"))
    return [ConstraintSpec.model_validate(item) for item in raw]


def run_dataset_cli(
    dataset_dir: Path,
    output_path: Path,
    provider_factory: Callable[[], SemanticLLMProvider] = GeminiProvider,
    call_log_path: Path | None = None,
) -> int:
    """
    Reads ONLY `problems/<prob>/statement.md`, `problems/<prob>/constraints.json`,
    and `solutions/<prob>/<sol>.cpp` and writes JSONL in the `eval.mjs` format.
    Total cost, model call count and a count per unsure reason go to stderr.
    """
    problems_root = dataset_dir / "problems"
    solutions_root = dataset_dir / "solutions"
    timeout_seconds = float(os.environ.get("LLM_TIMEOUT_SECONDS", "15"))
    lab_max_cost_usd = float(os.environ.get("LAB_MAX_COST_USD", "1.0"))

    call_log = CallLog(call_log_path) if call_log_path else None
    model_calls: list[int] = []
    provider_errors: Counter[str] = Counter()

    def counting_factory() -> SemanticLLMProvider:
        return _CountingProvider(provider_factory(), model_calls, provider_errors)  # type: ignore[return-value]

    rows: list[str] = []
    unsure_reasons: Counter[str] = Counter()
    spent_usd = 0.0
    for prob_dir in sorted(p for p in problems_root.iterdir() if p.is_dir()):
        problem_id = prob_dir.name
        statement_md = (prob_dir / "statement.md").read_text(encoding="utf-8")
        constraints = load_constraints(prob_dir / "constraints.json")

        sol_dir = solutions_root / problem_id
        if not sol_dir.exists():
            continue

        for cpp_file in sorted(sol_dir.glob("*.cpp")):
            solution_key = f"{problem_id}/{cpp_file.stem}"
            source_code = cpp_file.read_text(encoding="utf-8")
            findings, cost = check_submission_constraints(
                statement_md=statement_md,
                constraints=constraints,
                source_code=source_code,
                provider_factory=counting_factory,
                timeout_seconds=timeout_seconds,
                lab_spent_usd=spent_usd,
                lab_max_cost_usd=lab_max_cost_usd,
                call_log=call_log,
                solution=solution_key,
            )
            spent_usd += cost
            for f in findings:
                if f.unsure_reason:
                    unsure_reasons[f.unsure_reason] += 1
                row = EvalPredictionRow(
                    solution=solution_key,
                    constraint=f.constraint,
                    verdict=f.verdict,
                    evidence=f.evidence,
                )
                rows.append(row.model_dump_json())

    output_path.parent.mkdir(parents=True, exist_ok=True)
    output_path.write_text("\n".join(rows) + ("\n" if rows else ""), encoding="utf-8")

    print(f"[leetkob-checker] Total model cost: ${spent_usd:.4f}", file=sys.stderr)
    print(f"[leetkob-checker] Model calls: {len(model_calls)}", file=sys.stderr)
    for reason, count in sorted(unsure_reasons.items()):
        print(f"[leetkob-checker] unsure {reason}: {count}", file=sys.stderr)
    summary = " ".join(f"{k}={v}" for k, v in sorted(provider_errors.items())) or "none"
    print(f"[leetkob-checker] Provider errors: {summary}", file=sys.stderr)
    return len(rows)


def run_single_submission_stdin(
    provider_factory: Callable[[], SemanticLLMProvider] = GeminiProvider,
) -> None:
    """
    Single-submission JSON bridge invoked by Core API Integration Pipeline (PA#3 T17).
    Reads JSON from stdin: { statementMd, constraints, sourceCode }
    Writes JSON to stdout: { model, promptVersion, results: CheckedFinding[] }
    """
    payload = json.loads(sys.stdin.read())
    statement_md = str(payload.get("statementMd", ""))
    source_code = str(payload.get("sourceCode", ""))
    constraints = [ConstraintSpec.model_validate(c) for c in payload.get("constraints", [])]
    timeout_seconds = float(os.environ.get("LLM_TIMEOUT_SECONDS", "15"))
    lab_max_cost_usd = float(os.environ.get("LAB_MAX_COST_USD", "1.0"))

    findings, cost_usd = check_submission_constraints(
        statement_md=statement_md,
        constraints=constraints,
        source_code=source_code,
        provider_factory=provider_factory,
        timeout_seconds=timeout_seconds,
        lab_max_cost_usd=lab_max_cost_usd,
    )
    model_name = (
        "model-off"
        if os.environ.get("MODEL_OFF") == "1"
        else os.environ.get("LLM_MODEL", "gemini-3.1-flash-lite")
    )
    out = {
        "model": model_name,
        "promptVersion": PROMPT_VERSION,
        "estimatedCostUsd": cost_usd,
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
    sys.stdout.write(json.dumps(out, ensure_ascii=False))


def main() -> None:
    parser = argparse.ArgumentParser(description="LeeTKOB Constraint Checker CLI")
    parser.add_argument("--dataset", type=Path, help="Path to dataset folder")
    parser.add_argument("--output", type=Path, help="Output predictions JSONL path")
    parser.add_argument(
        "--check-one-stdin",
        action="store_true",
        help="Read single submission JSON from stdin and emit CheckedFinding JSON to stdout (T17)",
    )
    parser.add_argument(
        "--call-log",
        type=Path,
        default=os.environ.get("CHECKER_CALL_LOG") or None,
        help="Write one JSON line per model call attempt (no prompts, code or keys); env CHECKER_CALL_LOG",
    )
    parser.add_argument(
        "--provider",
        default="gemini",
        help="Optional provider selector kept for backward compatibility (MODEL_OFF=1 disables LLM)",
    )
    args = parser.parse_args()
    # No-op when the host already configured logging; provider-error lines go to stderr only.
    logging.basicConfig(
        stream=sys.stderr, level=logging.INFO, format="[leetkob-checker] %(message)s"
    )

    if args.check_one_stdin:
        run_single_submission_stdin()
        sys.stdout.flush()
        sys.stderr.flush()
        os._exit(0)

    if not args.dataset or not args.output:
        parser.error("--dataset and --output are required unless --check-one-stdin is passed")

    count = run_dataset_cli(args.dataset, args.output, call_log_path=args.call_log)
    print(f"[leetkob-checker] Wrote {count} predictions to {args.output}")
    sys.stdout.flush()
    sys.stderr.flush()
    # Python 3.11 joins executor threads at exit; an abandoned timed-out call would hold the
    # process until its HTTP timeout even though the output file is already complete.
    os._exit(0)


if __name__ == "__main__":
    main()
