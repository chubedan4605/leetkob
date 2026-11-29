# Apply report S4 (tasks 5.1-5.5)

Outcome: 5.1-5.5 ticked. pytest `tests/test_cli.py` + `tests/test_checker.py`: 19 passed, 1 skipped (the old sample CLI test, left for the main session). `check-comment-ids: clean`. prettier clean on `scripts/*.mjs` and `ci.yml`.

## Restatement
Deliver the single `leetkob-check` command (provider factory, env-driven timeout/budget, cost accumulation, stderr unsure-reason counts), a non-root image with that entrypoint, the `--gate wrongful` mode of `eval.mjs`, the stale-run checker script, and the CI job steps from design D6. Do not touch pyproject.toml, worker/jobs/compose/requirements/.env.example (S5), `test_checker.py`, or the committed run (7.1, Master).

## Changes
- `apps/checker/leetkob_checker/cli.py`: `--provider`/`build_provider` removed; `run_dataset_cli(dataset, out, provider_factory=GeminiProvider)`; reads `LLM_TIMEOUT_SECONDS` (15), `LAB_MAX_COST_USD` (1.0); accumulates cost into `lab_spent_usd`; stderr total cost + `unsure <REASON>: N`; `main()` ends with `os._exit(0)` after flushing so an abandoned timed-out call cannot hold the process (Python 3.11 joins executor threads at exit).
- `apps/checker/tests/test_cli.py` (new): MODEL_OFF dev-set run (52 lines == labels, MODEL_OFF count == semantic pairs); no key + no MODEL_OFF (every semantic pair unsure, hard pairs decided, PROVIDER_ERROR count on stderr); lab budget stops model calls after 2 calls at cost 0.6 / max 1.0.
- `apps/checker/Dockerfile`, `.dockerignore`: python:3.11-slim, `pip install .`, uid 10001 `checker`, `ENTRYPOINT ["leetkob-check"]`; ignore also excludes `sample_dataset`, `*.egg-info`.
- `scripts/eval.mjs`: `--gate all|wrongful` (default all; invalid value exits 2).
- `scripts/check-eval-run.mjs` (new), `.github/workflows/ci.yml` (mock + sample steps replaced; 5 new steps per 5.5).
- `__init__.py`: not edited (PROMPT_VERSION already `v1.0.0`).

## Declared test-file changes
New `test_cli.py` only. The skipped `test_cli_generates_valid_jsonl_on_sample_dataset` in `test_checker.py` is NOT removed (outside my set; main session removes it).
RED: `tests/test_cli.py` failed at collection with `ImportError: cannot import name 'FakeUnsureProvider'` (cli.py still imported removed classes), so all 3 tests (`test_cli_writes_one_line_per_label_with_model_off`, `test_cli_without_key_marks_every_semantic_pair_provider_error`, `test_cli_stops_calling_the_model_once_lab_budget_is_spent`) were red; all 3 green after the cli.py rewrite.

## Checks run
- `MODEL_OFF=1 python -m leetkob_checker.cli --dataset apps/checker/dev_set --output <scratch>` -> exit 0, 52 rows; `eval.mjs --gate wrongful` exit 0 (FP 0, recall 34.4%, unsure 57.7% printed); without gate exit 1 (as expected for MODEL_OFF).
- Forged false positive -> `--gate wrongful` exit 1 with `[FALSE POSITIVE]`.
- `check-eval-run.mjs`: missing file exit 1; stale (v0.0.1 vs v1.0.0) exit 1 naming both; match exit 0 (scratch copy).
- Docker: built in a scratch context (copy of apps/checker with `[project.scripts]` appended, not in the repo): image default uid 10001; `docker run -e MODEL_OFF=1 -v dev_set:/data:ro -v out:/out --user $(id -u) ... --dataset /data --output /out/pred.jsonl` wrote 52 lines; no GEMINI env, no .env in /app. Scratch image removed.

## Spec trace
| R | file | symbol | kind | call | premise |
|---|---|---|---|---|---|
| R-007 | cli.py | run_dataset_cli, main | export | grep (not indexed): only test_checker.py's skipped test and ci.yml referenced the old signature/`--provider` | holds |
| R-010 | cli.py | provider_factory wiring | internal | grep/Read pipeline.py signature | holds |
| R-008 | Dockerfile | - | new | n/a | holds |
| R-009 | eval.mjs, check-eval-run.mjs, ci.yml | parseArgs/main | export | grep: AGENTS.md line 62 uses eval.mjs without `--gate` (default all, unchanged) | holds |

## Discoveries
- `EvalPredictionRow` has no `unsure_reason`, so unsure reasons are observable only via stderr, which is why the tests assert on stderr.
- `AGENTS.md:62` still points at `sample_dataset`; the `sample_dataset` dir is no longer used by CI or tests.
- `apps/checker/dev_set/README.md` is not prettier-formatted but is outside `format:check` scope.
- `tasks.md` boxes 5.1-5.5 were ticked with a single `sed -i` on those five lines.

## Deviations
- `os._exit(0)` in `main()`: spec requires the CLI to exit after writing output; the executor-join at exit would otherwise delay it up to the HTTP timeout. Output is written and streams flushed before the call.
- `pyproject.toml` `[project.scripts]` (part of 5.2) not added, per brief (main session adds it after S5). Task ticked on that basis.

## Not verified
- `leetkob-check` console script from the repo's pyproject (absent until the main session adds it); `docker build apps/checker` on the real tree; the CI workflow itself (no run; the committed-run, `check-eval-run` steps are red until 7.1 lands, by design).
- Real Gemini path (no real LLM call allowed); cost value of a real call.
- `pnpm format:check` run only as `prettier --check` on my files, not the full command.
- Full pytest suite and S5 tests not run (parallel wave).

## GitNexus calls
0 calls — repo not indexed; grep/Read used
