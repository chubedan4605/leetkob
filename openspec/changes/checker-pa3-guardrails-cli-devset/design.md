## Context

`apps/checker` already sanitizes code, runs tree-sitter hard rules, calls Gemini and verifies evidence lines (see proposal Why). PA#3 needs the model path to be safe under failure, switchable off, runnable from one command/container, connected to the queue, and measured on a dev set. AGENTS.md §2 tier 2 requires Master's approval for schema, contract, compose-network, new-library and paid-model changes; Master approved the Redis transport, the `MODEL_OFF` enum value and running the real model with their own key [USER-CONFIRMED].

## Goals / Non-Goals

Goals: R-001…R-020. Non-goals: API enqueue/persist side, UI, prompt tuning, lecturer dev set (proposal Follow-ups).

## Decisions

### D1. Worker transport: Redis lists with a processing list [USER-CONFIRMED]
`BLMOVE checker:jobs checker:processing RIGHT LEFT <timeout>` → process → `LPUSH checker:results` → `LREM checker:processing`. On start, `LMOVE` everything from processing back to jobs.
- Why: at-least-once delivery without a broker library; checker needs no DB credentials, so the API stays the only writer of `Finding` rows — which keeps "never visible to students before TA review" enforced in one place (API).
- Rejected: plain `BLPOP` (job lost on crash); checker writes Postgres (second writer, duplicates Prisma logic in Python, spreads DB credentials); BullMQ (Node-only protocol).
- Re-delivery can produce a duplicate result. `Finding` is unique on `(submissionId, constraintId)` [VERIFIED @ apps/api/prisma/schema.prisma `@@unique([submissionId, constraintId])`] but `constraintId` is a UUID, so the consumer maps code → id before upserting; `CheckRun` has no unique key [VERIFIED @ schema.prisma `model CheckRun`], so the result carries `jobId` and the consumer (Phong) dedupes `CheckRun` on it — stated in the contract doc comment.
- `recover()` re-queues all of `checker:processing`, which is correct only for one consumer: compose pins `deploy.replicas: 1`. A per-worker processing list is the path if scaling is ever needed (Follow-up, not needed for A5).
- Any exception while processing (not only validation) dead-letters the job with the error, so a poison job cannot crash-loop through `recover()`.
- Dependency: `redis` (redis-py ≥ 5, provides `blmove`/`lmove`).

### D2. Contract shapes (packages/contracts)
```ts
CheckerJobPayloadSchema = z.object({
  jobId: z.string().uuid(), submissionId: z.string().uuid(), labId: z.string().uuid(),
  statementMd: z.string(), sourceCode: z.string(),
  constraints: z.array(z.object({ id: z.string(), description: z.string(), deduction: z.number().min(0).max(10) })).min(1),
  labSpentUsd: z.number().nonnegative(),
});
CheckerResultPayloadSchema += { jobId: z.string().uuid(), costUsd: z.number().nonnegative() }
CHECKER_QUEUE_KEYS = { jobs: "checker:jobs", processing: "checker:processing", results: "checker:results", dead: "checker:dead" } as const
// producers LPUSH; the checker consumes jobs with BLMOVE RIGHT LEFT (FIFO); the API consumes results with BRPOP
UnsureReasonSchema += "MODEL_OFF", "PROVIDER_ERROR"
```
`constraints[].id` is the constraint code (`C1`), matching `CheckerProposalItem.constraintId` and `Constraint.code`. The Python side mirrors these with pydantic models in `schemas.py` (camelCase aliases), and a contract test on each side parses the same fixture JSON (`packages/contracts/fixtures/checker-job.json`) so drift fails CI.

### D3. Unsure reasons: two new values [USER-CONFIRMED for MODEL_OFF]
`MODEL_OFF` (kill switch) and `PROVIDER_ERROR` (any provider exception). Reusing `TIMEOUT` for a 429 would mislabel the cause the TA reads (FAQ-09 shows the reason to the TA). Prisma: the two values are added to `enum UnsureReason` in `schema.prisma` only — the repo has no `prisma/migrations/` yet [VERIFIED @ ls apps/api/prisma], so the database gets them when the schema owner runs `db:migrate` (`prisma migrate dev`) [VERIFIED @ apps/api/package.json]. Additive; no rows change.

### D4. Timeout: HTTP timeout + hard wall-clock bound
Provider passes `HttpOptions(timeout=ms)` to `generate_content` [VERIFIED @ context7 python-genai test_http_options.py], and the pipeline runs the call in a single-worker `ThreadPoolExecutor`, `future.result(timeout=timeout_seconds)`. The executor is created per attempt without a `with` block (its `__exit__` would `shutdown(wait=True)` and wait for the hung call) and closed with `shutdown(wait=False, cancel_futures=True)`; the thread is a daemon-equivalent bounded by the HTTP timeout, so the CLI exits once output is written. On expiry it returns `TIMEOUT` immediately. The bound is per attempt (≤ 2 attempts). An abandoned call's cost is not counted — a known undercount, bounded by the HTTP timeout. Rejected: HTTP timeout alone (SDK-internal retries can multiply it); `signal.alarm` (main thread only, breaks in the worker).

### D4b. Response schema and call spacing (added after the first real run)
The schema sent to Gemini is built per request by `build_response_model(ids)`: same shape as `LLMBatchResponse`, `constraint` restricted to the requested ids, so the model cannot echo the description; the pipeline still validates with `LLMBatchResponse` and the evidence guardrail. `MinIntervalLimiter` (one per process, `LLM_MIN_INTERVAL_SECONDS`) spaces calls for the free-tier 15 RPM quota; the pipeline calls the provider's `throttle()` before submitting the timed attempt, so spacing never eats `LLM_TIMEOUT_SECONDS` and an abandoned attempt never sleeps. Prompt rule 6 (return the id only) bumped `PROMPT_VERSION` to v1.1.0.

### D5. Kill switch location
Read `MODEL_OFF` in `check_submission_constraints` before any provider use, and make the CLI/worker build the provider lazily via a factory passed in — so `MODEL_OFF=1` never constructs `GeminiProvider` (which needs the key). Unit test injects a factory that raises if called.

### D6. CI without a key [USER-CONFIRMED gating]
Step 1: `MODEL_OFF=1 leetkob-check` on `dev_set` → `eval.mjs --gate wrongful` (fails only on wrongful deductions; exercises hard rules + guardrails, not the model — PA3.md says so). Step 2: `eval.mjs --gate wrongful` on the committed `eval/runs/2026-11-dev/predictions.jsonl` — blocks on any wrongful deduction, prints recall/unsure; no `hashFiles` guard, so a deleted file fails. This step is static (a PR changing prompt code does not change it); it catches label edits and is honest only while the run is current, hence Step 3: compare `PROMPT_VERSION=` in `eval-summary.txt` with `leetkob_checker.PROMPT_VERSION`, fail on mismatch. Step 4: `scripts/check-dev-set.sh` compiles every dev-set solution with `g++ -std=c++17` (or `-std=c++20` behind a `// compile:` first-line marker) and runs its problem's tests. `eval.mjs` gains `--gate all|wrongful` (default `all`, so existing usage is unchanged).

### D7. Dev set shape
3 problems, 30 solutions (14 / 8 / 8), 52 pairs: `sort-merge` (C1 forbidden library sort, C2 own merge sort), `binary-search` (C1 forbidden `std::lower_bound`/`std::upper_bound`/`std::binary_search`, C2 own iterative or recursive binary search), `sum-recursive` (C1 "Compute the sum recursively; no loops" semantic). Placed at `apps/checker/dev_set/`; `sample_dataset/` is kept for the existing CLI test. All identities are fictional.

### D8. Checker network, Redis auth, spend ceiling [USER-CONFIRMED]
`judge_queue_net` is `internal: true` [VERIFIED @ infra/docker-compose.yml:83], so the checker gets its own non-internal `checker_net` holding `redis` and `checker` only. Redis starts with `--requirepass ${REDIS_PASSWORD}` and an ACL user `checker` (`on >${REDIS_CHECKER_PASSWORD} ~checker:* +@list +@connection`); the published port becomes `127.0.0.1:6379:6379` [VERIFIED @ docker-compose.yml:27 currently `"6379:6379"`] so host-run dev tools still connect while the public interface does not. The worker sums its own spend and stops calling the model at `CHECKER_MAX_SPEND_USD`, so a forged `labSpentUsd: 0` cannot burn the key. API and judge must add the default-user password to their Redis URL — Phong's side, coordinated by Master.

## Risks / Trade-offs

- [First real run below thresholds] → committed as-is with `--report-only`; tuning is a Follow-up.
- [Abandoned thread after timeout keeps a socket open] → bounded by `HttpOptions.timeout`; executor is per call so no pool exhaustion.
- [Enum migration on a shared DB] → additive only; Phong reviews the PR.
- [Redis at-least-once duplicates] → consumer upserts `Finding` and dedupes `CheckRun` on `jobId` (D1).
- [Redis auth breaks API/judge until their URLs carry the password] → same PR updates `.env.example`; Master coordinates with Phong.
- [Dev set authored by the prompt author, 52 pairs] → stated in PA3.md; not presented as a held-out measurement.
- [Student-ID masking alters line text the model sees] → evidence on such a line fails the exact-match guardrail and becomes `unsure` (safe direction).

## Migration Plan

Deploy order: contracts + Prisma enum (`db:migrate`) → Redis auth + API/judge URLs with password → checker image → compose `checker` service. Rollback: stop the `checker` service (jobs stay queued), or set `MODEL_OFF=1`.
