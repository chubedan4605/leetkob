# Apply report S5 — tasks 6.1–6.4 (checker worker + compose)

Outcome: 6.1–6.4 ticked. `pytest apps/checker/tests`: 24 passed, 1 skipped (test_worker.py: 8 passed). `docker compose config` renders; live NOAUTH/NOPERM checks done. Egress check not run (no Dockerfile yet).

## Restatement
Deliver a Redis-list checker worker (`recover`, `process_one`, `main`) plus pydantic mirrors of the job/result contract, tested first against an in-memory fake, and rewire compose so Redis is authenticated with a confined `checker` ACL user, bound to 127.0.0.1, and a `checker` service holds the only `GEMINI_API_KEY` on its own egress-capable `checker_net`. Must not touch cli.py, `__init__.py`, the pyproject scripts section, the Dockerfile, test_cli.py, eval.mjs, ci.yml, dev_set, or S1-S3 files; worker.py must not import cli.py.

## Changes
- `apps/checker/tests/test_worker.py` (new, 8 tests), `apps/checker/leetkob_checker/jobs.py` (new), `apps/checker/leetkob_checker/worker.py` (new).
- `apps/checker/requirements.txt`, `apps/checker/pyproject.toml` (dependencies only): `redis>=5`. Installed redis 8.2.0 into the venv.
- `infra/docker-compose.yml`: `checker_net`; redis (requirepass, `checker` ACL user, `127.0.0.1:6379`, authenticated healthcheck, joins `checker_net`); new `checker` service; judge URL carries the default password.
- `.env.example`: `MODEL_OFF`, `CHECKER_MAX_SPEND_USD`, `REDIS_PASSWORD`, `REDIS_CHECKER_PASSWORD`; `REDIS_URL` and `JUDGE_REDIS_URL` carry the password.
- `tasks.md`: 6.1–6.4 ticked.

Design points: `process_one(redis, provider_factory, state, block_seconds, config=None)` (config defaults to `WorkerConfig.from_env()`; extra optional arg so tests do not depend on env). The spend ceiling passes `lab_spent_usd = lab_max_cost_usd` to the pipeline when `state.spent_usd >= max_spend_usd`, else the job's `labSpentUsd`. `recover` moves `LEFT`->`RIGHT` so the oldest job is consumed first. Dead-letter entry is `{"job": <raw string>, "error": ...}`. Malformed-job error text is pydantic `loc: msg` with inputs excluded. `unsureReason` is omitted via `exclude_none`. `checkedAt` is UTC with `.mmmZ` (zod `datetime()` accepts `Z` only).

## Declared test-file changes
Only the new `test_worker.py`; no existing test touched. RED: the module did not exist, so collection failed (`ImportError: cannot import name 'worker'`), which fails every test in the file: valid_job_yields_one_result_and_empty_processing, idle_queue_returns_false, malformed_job_is_dead_lettered, pipeline_raising_dead_letters_and_pushes_provider_error, processing_leftovers_are_requeued_and_processed, model_off_marks_semantic_items, spend_ceiling_overrides_forged_zero_lab_spend, spend_accumulates_until_ceiling. After GREEN, one test assertion of mine (sort order of reasons) was wrong in the test itself and was corrected to assert LPUSH order; no production change.

## Spec trace
| R | file | symbol | kind | call | premise |
|---|---|---|---|---|---|
| R-014/R-016 | jobs.py | CheckerJob/CheckerResult/QUEUE_KEYS | new | n/a (new file, repo not indexed) | holds — mirrors `index.ts` schemas and fixtures |
| R-014/R-015/R-019 | worker.py | recover/process_one/main | new | n/a | holds — pipeline signature matches S1 `check_submission_constraints` |
| R-017/R-019 | docker-compose.yml | redis, checker, judge env | internal | grep/Read | holds — `judge_queue_net` is internal, hence new `checker_net` |
| R-014 | requirements/pyproject | dependencies | none | n/a | holds — no other consumer |

## Verification run
- Compose (`-p leetkobs5check`, temp env file, no real key): rendered; `GEMINI_API_KEY` only under `checker`; `checker.networks == [checker_net]`; `checker_net` not internal; `deploy.replicas: 1`; no `DATABASE_URL` in checker; port `127.0.0.1:6379`.
- Live redis (`up -d redis` only): healthy with the authenticated healthcheck; unauthenticated `LPUSH` -> `NOAUTH`; checker user `LPUSH/BLMOVE/LREM checker:*` OK; `GET judge:anything` -> `NOPERM ... 'get' command`; `LPUSH judge:x` -> `NOPERM No permissions to access a key`; host listens on 127.0.0.1:6379.
- Live worker (`main()` as the `checker` ACL user, `MODEL_OFF=1`, fixture job): leftover in processing recovered and processed (C1 violation, C2 unsure/MODEL_OFF, model `model-off`), malformed job dead-lettered, processing and jobs empty. Containers, volume and networks removed (`down -v`); temp env file deleted.
- check-comment-ids: clean; `pnpm format:check`: green.

## Discoveries
- `llm_provider.py` currently exposes `GeminiProvider`; `cli.py` imports a not-yet-existing `GeminiInteractionsProvider` (S4/S1). `main()` imports `GeminiProvider` lazily inside the factory, so a later rename in `llm_provider.py` breaks only the real-provider path at runtime, not module import or tests.
- Passwords are embedded in URLs: they must be URL-safe (noted in `.env.example`). Redis passwords also appear in the container's argv (dev-level; same pattern as the existing plaintext dev passwords).
- Env-based knobs (`MODEL_OFF`, `CHECKER_MAX_SPEND_USD`) follow the spec and the repo's existing dotenv convention; the spend ceiling is a security guard so tier 1 (env) is the right tier. A runtime kill-switch overlay would be a follow-up, not in this slice.

## Deviations
- `.env.example` `JUDGE_REDIS_URL` also gained the password (brief lists only `REDIS_URL`): without it the host-run judge would get NOAUTH once compose requires auth.
- Compose passwords use `${VAR:-dev default}` fallbacks (matching the repo's existing plaintext dev credentials) so `docker compose up` works without `.env`; the brief shows bare `${VAR}`.
- `process_one` has an extra optional `config` parameter beyond the briefed signature.
- Checker env includes `LLM_FALLBACK_MODEL` in addition to `LLM_MODEL`/`LLM_TIMEOUT_SECONDS` (reading `LLM_*` from .env.example).

## Not verified
- Egress from the `checker` container to `generativelanguage.googleapis.com:443` (needs `apps/checker/Dockerfile` from S4): left for the integration step.
- `docker compose up -d redis judge` (judge image not built here); judge's healthcheck dependency is only confirmed for redis healthy plus the rendered config.
- `checker` service build and real `GeminiProvider` path (no real LLM calls by rule).
- API/judge code reading the password-bearing URLs (Phong's side).
- Concurrency/multi-replica behaviour of `recover` (single replica by design).

## GitNexus calls
0 calls — repo not indexed; grep/Read used
