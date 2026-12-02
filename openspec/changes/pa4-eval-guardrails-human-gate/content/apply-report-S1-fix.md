# Apply report S1-fix (task 1.7): transient provider-error retry

## Root cause
PR 1 real-model CI run on the dev set: recall 68.8%, unsure 26.9%, 0 false positives; stderr `Model calls: 30`, `unsure PROVIDER_ERROR: 14`. Locally on 2026-11-29 the same set gave 2 unsure (TIMEOUT) and recall 93.8%. `pipeline.py::_run_semantic_stage` turned ANY provider exception into `PROVIDER_ERROR` at once (no retry for transient 429/503) and nothing logged which error it was.

## Files
- apps/checker/leetkob_checker/pipeline.py: `TRANSIENT_CODES`, injectable `_sleep`, `_call_with_transient_retry` (env `LLM_TRANSIENT_RETRIES` default 3, `LLM_RETRY_BASE_SECONDS` default 5; waits 5/10/20 s; each attempt via `_call_provider_bounded` so throttle + timeout apply; TIMEOUT re-raised unchanged; `getattr(exc,"code")`, no google import); logger `leetkob_checker.pipeline` warns per exception: `provider error <Class> code=<c> status=<s> attempt=i/n retry_in=<d>s | giving up` (no message text).
- apps/checker/leetkob_checker/cli.py: `_CountingProvider` also counts errors by code (class name if no code); prints `[leetkob-checker] Provider errors: <code>=<n> ...|none`; `main()` calls `logging.basicConfig(stream=stderr, format="[leetkob-checker] %(message)s")` (no-op if configured). worker.py untouched (it already calls basicConfig and its logger propagates).
- apps/checker/tests/test_checker.py (7 tests/9 cases), apps/checker/tests/test_cli.py (2 tests).
- .env.example, infra/docker-compose.yml: the two new vars (same `${VAR:-default}` style). README lists no LLM_* vars, so unchanged.
- openspec: tasks.md 1.7 ticked, design.md D1 bullet.

## Evidence
- RED (before implementation): `2 failed, 33 passed, 8 errors` (errors: missing `pipeline._sleep`; failures: missing summary line).
- GREEN: `43 passed in 0.99s` (`apps/checker/.venv/bin/python -m pytest apps/checker/tests -q`); includes existing timeout test unchanged.
- Mutation: default `LLM_TRANSIENT_RETRIES` "3" -> "0": `4 failed, 39 passed` (test (a) `test_transient_429_is_retried...` among them); restored -> 43 passed.
- MODEL_OFF dev run: `Provider errors: none`; `eval.mjs --gate wrongful` -> FP 0, RESULT: PASS (recall 34.4%, unsure 57.7% expected with model off).
- Not run: real-model run (no key here); ruff not installed in the venv.
