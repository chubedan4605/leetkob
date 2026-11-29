from __future__ import annotations

import argparse
import json
import os
import sys
from pathlib import Path

from . import PROMPT_VERSION
from .llm_provider import (
    FakeUnsureProvider,
    GeminiInteractionsProvider,
    MockStructuralSemanticProvider,
    SemanticLLMProvider,
)
from .pipeline import check_submission_constraints
from .schemas import ConstraintSpec, EvalPredictionRow


def build_provider(kind: str) -> SemanticLLMProvider:
    # PA#3 Criterion 6: When MODEL_OFF=1, NEVER open network connections; semantic constraints -> unsure
    if os.environ.get("MODEL_OFF") == "1":
        return FakeUnsureProvider()
    if kind == "gemini":
        return GeminiInteractionsProvider()
    if kind == "unsure":
        return FakeUnsureProvider()
    if kind == "mock":
        return MockStructuralSemanticProvider()
    raise ValueError(f"Unknown provider '{kind}'")


def run_dataset_cli(dataset_dir: Path, output_path: Path, provider_kind: str) -> int:
    """
    Dataset CLI (Feature E5 & Proposal Section 2.1 / 2.4):
    Reads ONLY `problems/<prob>/statement.md`, `problems/<prob>/constraints.json`,
    and `solutions/<prob>/<sol>.cpp` — zero problem-specific configuration.
    Outputs JSONL matching `eval.mjs` format.
    """
    problems_root = dataset_dir / "problems"
    solutions_root = dataset_dir / "solutions"
    provider = build_provider(provider_kind)

    rows: list[str] = []
    for prob_dir in sorted(p for p in problems_root.iterdir() if p.is_dir()):
        problem_id = prob_dir.name
        statement_md = (prob_dir / "statement.md").read_text(encoding="utf-8")
        raw_constraints = json.loads((prob_dir / "constraints.json").read_text(encoding="utf-8"))
        constraints = [ConstraintSpec.model_validate(item) for item in raw_constraints]

        sol_dir = solutions_root / problem_id
        if not sol_dir.exists():
            continue

        for cpp_file in sorted(sol_dir.glob("*.cpp")):
            solution_key = f"{problem_id}/{cpp_file.stem}"
            source_code = cpp_file.read_text(encoding="utf-8")
            findings, _cost = check_submission_constraints(
                statement_md=statement_md,
                constraints=constraints,
                source_code=source_code,
                provider=provider,
            )
            for f in findings:
                row = EvalPredictionRow(
                    solution=solution_key,
                    constraint=f.constraint,
                    verdict=f.verdict,
                    evidence=f.evidence,
                )
                rows.append(row.model_dump_json())

    output_path.parent.mkdir(parents=True, exist_ok=True)
    output_path.write_text("\n".join(rows) + ("\n" if rows else ""), encoding="utf-8")
    return len(rows)


def run_single_submission_stdin(provider_kind: str) -> None:
    """
    Single-submission JSON bridge invoked by Core API Integration Pipeline (PA#3 T17).
    Reads JSON from stdin: { statementMd, constraints, sourceCode }
    Writes JSON to stdout: { model, promptVersion, results: CheckedFinding[] }
    """
    payload = json.loads(sys.stdin.read())
    statement_md = str(payload.get("statementMd", ""))
    source_code = str(payload.get("sourceCode", ""))
    constraints = [ConstraintSpec.model_validate(c) for c in payload.get("constraints", [])]
    provider = build_provider(provider_kind)

    findings, cost_usd = check_submission_constraints(
        statement_md=statement_md,
        constraints=constraints,
        source_code=source_code,
        provider=provider,
    )
    out = {
        "model": provider.model_name,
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
    parser = argparse.ArgumentParser(description="LeeTKOB Constraint Checker Eval & Integration CLI")
    parser.add_argument("--dataset", type=Path, help="Path to eval dataset folder")
    parser.add_argument("--output", type=Path, help="Output predictions JSONL path")
    parser.add_argument(
        "--check-one-stdin",
        action="store_true",
        help="Read single submission JSON from stdin and emit CheckedFinding JSON to stdout (T17)",
    )
    parser.add_argument(
        "--provider",
        choices=["gemini", "mock", "unsure"],
        default="gemini",
        help="Semantic LLM backend (default: gemini; overridden to unsure if MODEL_OFF=1)",
    )
    args = parser.parse_args()

    if args.check_one_stdin:
        run_single_submission_stdin(args.provider)
        return

    if not args.dataset or not args.output:
        parser.error("--dataset and --output are required unless --check-one-stdin is passed")

    count = run_dataset_cli(args.dataset, args.output, args.provider)
    print(f"[leetkob-checker] Wrote {count} predictions to {args.output}")


if __name__ == "__main__":
    main()
