Lane: Light Spec (with design.md — four decisions with alternatives: worker transport, unsure reasons, timeout mechanism, CI gating without a key).

## Ask

Request (verbatim): "tôi làm tv3 thì bây giờ làm như thế nào" … "oke tự bịa ra dev set nhé rồi bây giờ lập spec proposal đi" (source: message; scope = TV3 row of the team split: "AI / Hard Rules, LLM, Guardrails & CLI — Tiêu chí 3, 4, 5, 6", against the PA#3 assignment text pasted in the same message)

Goal: the TV3 half of PA#3 works end to end — an Accepted submission goes through hard rules, then the model, the model output is schema- and timeout-guarded, the checker runs from one command in Docker with a `MODEL_OFF=1` kill switch, and a first eval run on a dev set is committed.

Done when:
- A1: `MODEL_OFF=1` stops every model call; hard-rule constraints are still decided, semantic constraints become `unsure` with reason `MODEL_OFF`.
- A2: a model call that hangs, errors (network, 429, missing key) or returns off-schema output never crashes the checker and never blocks longer than the timeout; it yields `unsure` with a reason the TA can read.
- A3: one checker command (`leetkob-check --dataset <dir> --output <file.jsonl>`) runs locally and from `apps/checker/Dockerfile`, and CI runs it without an API key.
- A4: a team-built dev set (format of brief §6: statement, constraints, Accepted solutions, labels with evidence lines; including disguised violations, compliant traps and prompt-injection attempts) is committed, and the first eval run on it with the real model is committed with its `eval.mjs` summary and linked from `PA3.md`.
- A5: a checker worker takes jobs for Accepted submissions from the queue and returns verdicts with evidence for the TA review queue (Redis list transport, checker holds no DB credentials — [USER-CONFIRMED]).

Not asked: the API side that enqueues checker jobs and persists results as `Finding` rows, the TA review UI, publish/appeals, the sandbox attack suite (TV2), public deployment (Phong), the lecturer's dev set.

## Why

PA#3 requires the Accepted path to run hard rules → model → schema/timeout guard, a single checker command with a Dockerfile and `MODEL_OFF=1`, and a first dev-set eval run. The current checker has the building blocks but:

- the timeout never fires: `GeminiInteractionsProvider.evaluate_semantic_constraints` does `del original_lines, timeout_seconds` [VERIFIED @ apps/checker/leetkob_checker/llm_provider.py:57] and nothing raises `TimeoutError`;
- any provider exception other than `TimeoutError`/`ValidationError` propagates and crashes the run [VERIFIED @ apps/checker/leetkob_checker/pipeline.py:65-81];
- the provider calls `client.interactions.create(..., response_format=...)` [VERIFIED @ llm_provider.py:68-78]; the documented structured-output path is `client.models.generate_content(config=GenerateContentConfig(response_mime_type, response_schema, http_options=HttpOptions(timeout=ms)))` [VERIFIED @ context7 /googleapis/python-genai README + tests/client/test_http_options.py];
- no `MODEL_OFF`, no Dockerfile or console script for the checker [VERIFIED @ apps/checker/pyproject.toml — no `[project.scripts]`; `ls apps/checker` has no Dockerfile];
- CI scores the sample set with `--provider mock` [VERIFIED @ .github/workflows/ci.yml:57-62], whose verdicts come from sample-specific keywords such as `"FAST_ORDER"` [VERIFIED @ llm_provider.py:158] — a tuned-to-the-answers eval;
- `std::ranges::sort` is not resolved to namespace `std` [VERIFIED @ apps/checker/leetkob_checker/hard_rules.py:146-152 — `resolved_ns` compared for equality with `std`];
- no worker consumes checker jobs; `packages/contracts` defines `CheckerResultPayload` but no checker job payload [VERIFIED @ packages/contracts/src/index.ts:140-160].

## What Changes

- Kill switch `MODEL_OFF=1` in the pipeline; new unsure reasons `MODEL_OFF` and `PROVIDER_ERROR` in `schemas.py`, `packages/contracts` and the Prisma enum.
- Gemini provider rewritten on `models.generate_content` with schema, HTTP timeout, and a hard wall-clock bound in the pipeline; every provider failure maps to `unsure`.
- Console script `leetkob-check`, `apps/checker/Dockerfile`; `--provider mock|unsure` and the two fake providers removed.
- Hard rule resolves `std::ranges::<name>` (and `ranges::<name>` under `using namespace std`) as a `std` symbol, and matches `using` declarations by whole name.
- Dev set `apps/checker/dev_set/` (3 problems, with tests, compile-checked) + committed first real-model run under `eval/runs/`.
- CI: checker run with `MODEL_OFF=1` and the committed real-model predictions both block on any wrongful deduction; recall/unsure reported; stale prompt version fails.
- Checker worker `leetkob_checker.worker` on Redis lists, `CheckerJobPayload` + `CHECKER_QUEUE_KEYS` in contracts, `checker` service on its own egress network, Redis authentication with a checker ACL, per-process spend ceiling.

## Capabilities

### New Capabilities
- `constraint-checker`: hard rules → model → guardrails, kill switch, CLI, worker, dev-set eval.

### Modified Capabilities
None (no `openspec/specs/` exist yet).

## Requirements

| ID | Rule | Capability |
|---|---|---|
| R-001 | [ASK: A1] With `MODEL_OFF=1` the provider is never constructed or called; semantic constraints get `unsure`/`MODEL_OFF`; hard-rule constraints are decided as usual. | constraint-checker |
| R-002 | [ASK: A2] Each model attempt is bounded by `LLM_TIMEOUT_SECONDS` wall-clock (per attempt; at most 2 attempts); exceeding it yields `unsure`/`TIMEOUT` without waiting for the abandoned call. | constraint-checker |
| R-003 | [ASK: A2] Any provider exception (network, HTTP 4xx/5xx incl. 429, missing key, SDK error) yields `unsure`/`PROVIDER_ERROR`; the run continues with the next submission. | constraint-checker |
| R-004 | [ASK: A2] Output that fails `LLMBatchResponse` validation is retried once, then `unsure`/`INVALID_SCHEMA` (existing behaviour, now locked by test). | constraint-checker |
| R-005 | [NEEDED: A2 — the timeout cannot fire on the current call path] The Gemini provider uses `models.generate_content` with `HttpOptions(timeout)` and a per-request `response_schema` shaped like `LLMBatchResponse` whose `constraint` field is an enum of the requested constraint ids (the first real run showed the model echoing the description there [VERIFIED @ eval/runs/2026-11-dev, first attempt: 18 INVALID_SCHEMA]); local validation stays `LLMBatchResponse`. | constraint-checker |
| R-006 | [NEEDED: A1 — the API rejects a result whose unsure reason `MODEL_OFF`/`PROVIDER_ERROR` is not in its enum, so the kill-switch verdict never reaches the TA] `UnsureReason` gains `MODEL_OFF` and `PROVIDER_ERROR` in `schemas.py`, `UnsureReasonSchema` and Prisma `enum UnsureReason`. | constraint-checker |
| R-007 | [ASK: A3] `leetkob-check --dataset <dir> --output <file>` writes one JSONL line per (solution, constraint) in brief §6 format, reading only `problems/*/statement.md`, `problems/*/constraints.json`, `solutions/*/*.cpp`, and prints the count of each unsure reason. | constraint-checker |
| R-008 | [ASK: A3] `apps/checker/Dockerfile` builds an image whose entrypoint is `leetkob-check`, runs as a non-root user, and contains no API key. | constraint-checker |
| R-009 | [ASK: A3] CI runs `leetkob-check` with `MODEL_OFF=1` on the dev set and fails on any wrongful deduction; CI re-scores the committed real-model predictions failing on any wrongful deduction (recall/unsure report-only [USER-CONFIRMED]) and fails when the run's prompt version differs from `PROMPT_VERSION`. | constraint-checker |
| R-010 | [NEEDED: A3 — CI must not judge with answer-tuned heuristics] The `mock` and `unsure` providers and the `--provider` flag are removed. | constraint-checker |
| R-011 | [ASK: A4] `apps/checker/dev_set/` holds 3 problems in brief §6 format (statement, constraints, `tests/`, labelled Accepted solutions) covering plain violations, disguised violations, compliant traps, and prompt-injection attempts; every injection solution truly violates the constraint its injection targets; every solution compiles with `g++ -std=c++17` (or `-std=c++20` behind a `// compile:` marker for `std::ranges` cases) and passes its tests. | constraint-checker |
| R-012 | [ASK: A4] The first real-model run is committed under `eval/runs/2026-11-dev/` (`predictions.jsonl`, `eval-summary.txt` with model, prompt version, cost, n), and `PA3.md` links it, stating the set is team-authored and that the `MODEL_OFF` CI gate exercises hard rules only. | constraint-checker |
| R-013 | [NEEDED: A4 — the dev set's disguised ranges cases are missed violations otherwise] The hard rule treats `std::ranges::<name>`, and `ranges::<name>` under `using namespace std;`, as the forbidden `std::<name>`. | constraint-checker |
| R-018 | [NEEDED: A4 — the current substring match deducts wrongly on compliant `using std::sort_heap;` / `using namespace stdx;`, breaking the zero-wrongful bar] `using` declarations match forbidden symbols and `namespace std` as whole qualified names only. | constraint-checker |
| R-020 | [NEEDED: A4 — on the free tier (15 requests/min) a dataset run turns most semantic pairs into `PROVIDER_ERROR` [VERIFIED @ first real run: 11 PROVIDER_ERROR, HTTP 429 `generate_content_free_tier_requests, limit: 15`]] Model calls in one process are spaced at least `LLM_MIN_INTERVAL_SECONDS` apart (default 0; compose and `.env.example` set 4.5) by one shared limiter, and the wait happens before the timed attempt so it never consumes the timeout. | constraint-checker |
| R-014 | [ASK: A5] `leetkob_checker.worker` moves a job from `checker:jobs` to `checker:processing` (BLMOVE RIGHT→LEFT; producers LPUSH), validates it as `CheckerJobPayload`, runs the pipeline and LPUSHes a `CheckerResultPayload` to `checker:results`, then removes it from processing; key names come from `CHECKER_QUEUE_KEYS` in `packages/contracts`. | constraint-checker |
| R-015 | [NEEDED: A5 — a malformed or crashing job must not lose or wedge the queue] Any job that fails validation or raises during processing goes to `checker:dead` with the error; on start the worker re-queues items left in `checker:processing`; exactly one worker replica runs. | constraint-checker |
| R-016 | [NEEDED: A5 — the lab cost cap needs spend reported back and re-delivery must not double-count] `CheckerJobPayload` carries `labSpentUsd`; `CheckerResultPayload` gains `jobId` and `costUsd`. | constraint-checker |
| R-017 | [NEEDED: A5 — brief §5 key isolation, and the worker must reach Gemini] Only the `checker` service receives `GEMINI_API_KEY`; it sits on a non-internal `checker_net` shared only with `redis`, has no `DATABASE_URL`, and is not on `core_net` or `judge_queue_net`. | constraint-checker |
| R-019 | [NEEDED: A5 — on the public deployment a forged or flooded queue can burn the paid key [USER-CONFIRMED]] Redis requires authentication, the checker uses an ACL user limited to `checker:*` keys and list commands, Redis port 6379 is bound to 127.0.0.1 only, and the worker enforces `CHECKER_MAX_SPEND_USD` per process independent of job data (reached → semantic `unsure`/`COST_BUDGET_EXCEEDED`). | constraint-checker |

Constitution:
- C-02 [DOOR] two-way: additive enum values and an added contract field/schema; consumers enumerated — `apps/api` (Prisma enum, future result consumer, owned by Phong) and `apps/web/src/queue-logic.ts` (reads `unsureReason`) [VERIFIED @ grep MODEL_RETURNED_UNSURE]; deploy order in design Migration Plan.
- C-04 [SWITCH] `MODEL_OFF=1` is the asked runtime switch (R-001), honoured by CLI and worker via the pipeline.
- C-06 Redis is authenticated with a checker ACL limited to `checker:*` (R-019); worker parses every job with `CheckerJobPayload` before use (R-014/R-015); code sent to the model is sanitized of comments and IDs, no DB data in the checker (R-017).
- Constitution: N/A (lens not in play) — C-01 C-03 C-05 C-07 C-08

## Follow-ups

- API enqueues `CheckerJobPayload` after Judge `AC` and consumes `checker:results` into `CheckRun` (dedupe on `jobId`) + `Finding(taDecision=PENDING)`, and supplies the Redis password in its `REDIS_URL` — raised by A5 analysis — why not NEEDED: owned by Phong [USER-CONFIRMED]; the contract and key names are pinned here so both sides build against them.
- Replace the team dev set with the lecturer's dev set when obtained — raised by agent — why not NEEDED: Master chose a team-built set for PA#3.
- `LLM_FALLBACK_MODEL` switch on 429 — raised by `.env.example` — why not NEEDED: A2 only requires a safe `unsure`.
- Checker structured logs/metrics (jobs, unsure-reason counts, spend) — raised by critic — why not NEEDED: no A-n requires telemetry.
- SDK-internal 429 retries before our timeout — raised by critic — why not NEEDED: A2 only requires a safe `unsure`, which the wall-clock bound guarantees.
- Prompt tuning beyond the first run to reach recall ≥ 90% / unsure ≤ 20% — raised by brief §3 — why not NEEDED: PA#3 asks for the first run; thresholds gate at PA#4.

## Out of Scope

API/web changes beyond the shared contract type and the Prisma enum values; sandbox attack tests; deployment and PA3.md sections other than the dev-run section; tag `pa3`.

## Impact

`apps/checker/**`, `packages/contracts/src/index.ts`, `apps/api/prisma/schema.prisma` (enum values only; no `prisma/migrations/` exists [VERIFIED @ ls apps/api/prisma], the DB picks them up through the team's `db:migrate` = `prisma migrate dev` [VERIFIED @ apps/api/package.json]), `.github/workflows/ci.yml`, `scripts/eval.mjs` (new `--gate` flag), `infra/docker-compose.yml`, `eval/runs/`, `PA3.md`, `AI-LOG.md`. New Python dependency `redis`.

## Risks

- First real run may miss the PA#4 thresholds — recorded honestly; tuning is a Follow-up.
- Prisma enum and compose network/Redis-auth changes touch Phong's area — Master coordinates with Phong [USER-CONFIRMED]; additive enum values only.
- Dev set is small (52 pairs) and authored by the same team that writes the prompt — the first-run number is self-graded and noisy; PA3.md says so.
