# Macro landscape — checker-pa3-guardrails-cli-devset @b582eb3 (branch feat/checker-pa3)

Index coverage: GitNexus NOT indexed for this repo; codebase-retrieval not exposed. Use grep/Read. Report `## GitNexus calls` as `0 calls — repo not indexed; grep/Read used`.

## Toolchain (measured)
- Python venv: `apps/checker/.venv` (Python 3.11.16, created by `uv`; NO `pip` binary inside — install with `VIRTUAL_ENV=apps/checker/.venv uv pip install <pkg>`). Tests: `apps/checker/.venv/bin/python -m pytest apps/checker/tests -q` (baseline 4 passed).
- google-genai 3.6.1 installed: `types.HttpOptions.timeout` (ms), `types.GenerateContentConfig.{response_schema,http_options,system_instruction,response_mime_type}` exist; usage fields `prompt_token_count`, `candidates_token_count` [measured].
- TS: `pnpm typecheck`, `pnpm test` (contracts 3, judge 7, web 3, api 10 — all green), `pnpm lint`, `pnpm format:check` (prettier on `apps/**/*.{ts,tsx}`, `packages/**/*.ts`, `scripts/**/*.mjs`, `docs/**/*.md`) — all green at base.
- g++ and docker available locally.

## Symbols
- `apps/checker/leetkob_checker/pipeline.py` `check_submission_constraints(*, statement_md, constraints, source_code, provider, timeout_seconds=15.0, lab_spent_usd=0.0, lab_max_cost_usd=1.0) -> (list[CheckedFinding], float)`; retry loop `for _attempt in range(2)` catches `TimeoutError`, `ValidationError`; result order = `constraints` order via `findings_by_id[c.id]`.
- `llm_provider.py`: `SYSTEM_INSTRUCTION`, `SemanticLLMProvider` Protocol (`model_name`, `evaluate_semantic_constraints(statement_md, constraints, sanitized_code, original_lines, timeout_seconds) -> (raw_json, cost)`), `GeminiInteractionsProvider` (to replace), `FakeUnsureProvider`, `MockStructuralSemanticProvider` (to delete).
- `hard_rules.py` `check_forbidden_constraint(constraint, sanitized_code, original_lines)`; inner `scan_declarations` (using_declaration substring tests `"using namespace std" in txt`, `f"{ns}::{short_name}" in txt`), `scan_usages` (`call_expression`, `qualified_identifier`; `namespace_aliases.get(ns_part)`).
- `sanitizer.py` `sanitize_cpp_preserving_lines`, `format_numbered_code_for_prompt`, `CPP_LANGUAGE`.
- `guardrails.py` `verify_and_guardrail_llm_output(constraints, parsed_response, original_lines)`.
- `schemas.py` `UnsureReasonLiteral`, `ConstraintSpec`, `EvidenceItem`, `LLMConstraintPrediction`, `LLMBatchResponse`, `CheckedFinding` (fields constraint, source, verdict, evidence, reason, unsure_reason), `EvalPredictionRow`.
- `cli.py` `build_provider`, `run_dataset_cli(dataset_dir, output_path, provider_kind)`, `main()`; `__init__.py` `PROMPT_VERSION = "v1.0.0"`.
- `apps/checker/tests/test_checker.py`: 4 tests (sanitizer, hard-rule trap+macro, guardrail+budget, CLI on sample_dataset expects 8 lines).
- `packages/contracts/src/index.ts`: `UnsureReasonSchema` (~l.51), `CheckerProposalItemSchema`, `CheckerResultPayloadSchema` (~l.150); tests `packages/contracts/src/index.test.ts`.
- `apps/api/prisma/schema.prisma` `enum UnsureReason` (~l.50); no `prisma/migrations/`.
- `scripts/eval.mjs` `parseArgs`, `main` (FP/recall/unsure).
- `.github/workflows/ci.yml` job `python-checker-and-eval-gate` steps "Run CLI Predictor…" (`--provider mock`) and "Enforce Eval Gate".
- `infra/docker-compose.yml`: redis (ports "6379:6379", healthcheck `redis-cli ping`, networks core_net+judge_queue_net), judge (`JUDGE_REDIS_URL: redis://redis:6379`, depends_on redis healthy), `judge_queue_net internal: true`.

## Seams
- S2 (contracts) defines `CheckerJobPayloadSchema`, `CHECKER_QUEUE_KEYS`, result `jobId`/`costUsd`, fixtures `packages/contracts/fixtures/checker-{job,result}.json`; S5 Python mirrors them and reads the fixtures in tests.
- S1 changes `check_submission_constraints` signature to `provider_factory`; S4 (cli) and S5 (worker) call it.
- S3 dev set at `apps/checker/dev_set/` is consumed by S4 tests/CI and by S6.

## Constraints
- AGENTS.md: no problem-name hardcoding in checker; model never decides deductions; never commit secrets; no real model calls by agents.
- Zero wrongful deductions is the primary bar.

## Gate 3b
MAIN SESSION ONLY — a slice agent never runs this list. No tree-scanning guard specs in this repo (python/vitest suites only): guards: 0.
