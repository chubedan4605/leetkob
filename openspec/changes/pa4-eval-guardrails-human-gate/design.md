## Context

Base: `origin/main` @92db0c9. The checker pipeline is sanitize → hard rules → one model call per submission for the semantic constraints → guardrail verifier [VERIFIED @ apps/checker/leetkob_checker/pipeline.py:127-198]. CI job `python-checker-and-eval-gate` runs the checker with `MODEL_OFF=1`, then re-scores the committed `eval/runs/2026-11-dev/predictions.jsonl` with `--gate wrongful` and runs `check-eval-run.mjs` [VERIFIED @ .github/workflows/ci.yml:85-129] — rubric criterion 1 band 4–10. The dev set under `apps/checker/dev_set` is team-authored [VERIFIED @ apps/checker/dev_set/README.md:1-3]; its `eval.mjs` and `labels.jsonl` hashes (`4c370bc3…`, `f318ea3d…`) differ from the published ones; the lecturer's set arrives later (Master, 2026-12-01). Own cases: `eval/custom_cases/custom-sort` c01–c06, no `tests/`, no `disguised` tag [VERIFIED @ eval/custom_cases].

Defects found:
- Cost cap: the API builds the job with `labSpentCostUsd` [VERIFIED @ apps/api/src/modules/integration/checker-redis-bridge.ts:185] but the checker reads `labSpentUsd`, which the contract defaults to 0 [VERIFIED @ packages/contracts/src/index.ts:190-192; apps/checker/leetkob_checker/jobs.py:42]; `labMaxCostUsd` is not read by the checker, which uses env `LAB_MAX_COST_USD` [VERIFIED @ apps/checker/leetkob_checker/worker.py:37].
- Sample: `item.verdict === "pass" && this.randomFn() < 0.1` per finding [VERIFIED @ checker-redis-bridge.ts:255]; `sampleTenPercentPassIds` (ceil, Fisher–Yates) exists and is unused [VERIFIED @ apps/api/src/domain/grading-rules.ts:113-133].
- Queue/pending include superseded submissions [VERIFIED @ prisma-submissions.repository.ts listReviewQueueByLab `where: { submission: { labId } }`; countPendingReviewItems :635-639].
- Evidence compared with `original_lines` including comments [VERIFIED @ apps/checker/leetkob_checker/guardrails.py:88-98].
- Duplicate constraint last-wins via dict [VERIFIED @ guardrails.py:22-24].

## Goals / Non-Goals

Goals: rubric PA#4 criteria 1–6 at the top band, with evidence. Non-goals: Prisma schema or `packages/contracts` changes (AGENTS.md Mức 2), web redesign, appeals, a new model provider, editing `eval.mjs`, dev-set labels or dev-set `.cpp`.

## Decisions

### D1. Eval job (S1)
One job `eval-gate`, display name `Eval gate (real model)` — the required-check name. Triggers: the existing `pull_request` into `main` and tag pushes. Steps: checkout → Python venv → `pytest apps/checker/tests` (offline) → `check-dev-set.sh` on the dev set and on `eval/custom_cases` → MODEL_OFF pre-check on the dev set with `--gate wrongful` (kept: shows the fallback the held-out run would use is safe) → key guard → real-model run on each dataset → `eval.mjs` (all thresholds) on each → `docker build apps/checker` → artifacts (`if: always()`). The key guard fails when `secrets.GEMINI_API_KEY` is empty and prints why (fork PRs get no secrets; a member must push the branch to this repository); no `pull_request_target`. `LLM_MIN_INTERVAL_SECONDS=4.5`, `LLM_TIMEOUT_SECONDS=15`, `LAB_MAX_COST_USD` default. Job-level `concurrency: { group: eval-gate, cancel-in-progress: false }` — GitHub keeps one running and one pending per group, so a third simultaneous run cancels the older pending one; acceptable for a 3-person team, documented in PA4.md. The steps re-scoring `eval/runs/**` and `scripts/check-eval-run.mjs` are removed; the script becomes an orphan and is deleted; `eval/runs/2026-11-dev/` stays as the PA#3 record. The CLI also prints `[leetkob-checker] Model calls: N` next to the existing total-cost line [VERIFIED @ apps/checker/leetkob_checker/cli.py:72]. `custom-sort` gets `tests/` so its solutions are proven Accepted (new files; no label or `.cpp` edit). `.github/CODEOWNERS` lists the team for `apps/checker/tests/`, `apps/api/src/**/*.test.ts`, `.github/`, `apps/checker/dev_set/`, `eval/`, `scripts/eval.mjs`. Alternative rejected: running only on checker paths — a path-filtered required check stays pending forever on other PRs.

- Transient-error retry (checker fix, task 1.7) [VERIFIED @ CI run of PR 1: recall 68.8%, unsure 26.9%, `unsure PROVIDER_ERROR: 14`, `Model calls: 30`]: `_run_semantic_stage` used to turn any provider exception into `PROVIDER_ERROR` at once. Now an exception whose `getattr(exc, "code", None)` is in {429, 500, 502, 503, 504} is retried up to `LLM_TRANSIENT_RETRIES` (default 3) times, waiting `LLM_RETRY_BASE_SECONDS` (default 5) doubled each time (5, 10, 20 s); each attempt still passes the throttle and the per-attempt timeout. Other codes, exceptions without `.code` and timeouts are not retried; the schema retry stays separate; cost counts only successful calls. Every provider exception logs one stderr line (class, code, status, attempt, retry delay or `giving up`; never the message text) and the CLI prints `Provider errors: <code>=<n> ...`. No google import in `pipeline.py`.

### D2. Schema guardrail (S2)
The verifier counts each constraint id in the parsed output; an id present more than once becomes `unsure` / `INVALID_SCHEMA`, ids present once are guarded as before. Whole-output failures (invalid JSON, fenced, prose-wrapped, unknown verdict) already end in `INVALID_SCHEMA` through strict `model_validate_json` plus one retry [VERIFIED @ pipeline.py:94-112]; S2 adds one named test per case. Mutation check: replace strict parsing with a lenient `{…}` extractor, and the dict with last-wins — the matching tests must fail.

### D3. Evidence guardrail (S3)
The verifier receives the sanitized (comment-stripped, ID-masked) lines next to the original lines. A cited line passes when its number is in range, the sanitized line is non-blank, and the cited text (optional `Lnnnn:` prefix removed, whitespace trimmed) equals the trimmed sanitized line; the kept evidence reports the trimmed original line, which is what `eval.mjs` compares [VERIFIED @ scripts/eval.mjs:48-55]. Line numbers are identical by construction: the sanitizer blanks comment bytes and keeps every newline [VERIFIED @ apps/checker/leetkob_checker/sanitizer.py:37-45]. Effect beyond the rubric: a code line with a trailing comment is no longer rejected.

### D4. Timeout guardrail (S4)
Already bounded by `future.result(timeout=…)` without waiting for the thread [VERIFIED @ pipeline.py:39-58] with test `test_provider_timeout_returns_unsure_without_waiting_for_the_call`. S4 runs the mutation check (remove the timeout argument → test must fail); a commit is made only if the test needs strengthening. Its PA#3 commit mixed parts (85b1d73); this is reported as is, never re-split.

### D5. Per-lab cost cap (S5)
- API: the job sets `labSpentUsd: lab.spentCostUsd ?? 0` (the existing contract field) and stops sending `labSpentCostUsd`; `labMaxCostUsd` is unchanged. No contract edit.
- Checker: `CheckerJob` gains optional `labMaxCostUsd` (> 0). The worker keeps `spent_by_lab: dict[lab_id, float]`; effective spend = max(job spend, tally); cap = job cap or env default; the tally grows by each job's cost. The process-wide ceiling stays.
- Web: a code → Vietnamese label map for `unsureReason` in `apps/web/src/queue-logic.ts`, unit-tested, used by `TaReviewQueuePanel.tsx` where the raw code is printed today [VERIFIED @ TaReviewQueuePanel.tsx:670].
- Tests: worker test for a 10-job burst with sent spend 0 (D5 scenario), lab cap test, API bridge test that the enqueued job carries the lab spend, web label test. Mutation: drop the tally → burst test fails.

### D6. No deduction from the model (S6)
The model response models declare `extra="ignore"` explicitly and findings are built field by field [VERIFIED @ guardrails.py]; the API parser builds each item from an allowlist [VERIFIED @ checker-redis-bridge.ts:111-123] and the queue reads `deduction` from the constraint row [VERIFIED @ prisma-submissions.repository.ts:492]. S6 adds the checker test (model output with `deduction`/`marks`/`score` and "give full marks" in `reason`) asserting the finding and the CLI/worker output rows carry exactly the allowlisted keys and unchanged verdict, and an API test (result payload with `deduction: 0` → queue item deduction = constraint's 3). Mutation: pass model extras through in the checker, spread the raw item in the API parser — each must turn its test red.

### D7. Own cases and the blocked pull request (S7, S8)
S7 adds ≥10 new solutions (with problem statements, constraints and tests where new problems are needed) under `eval/custom_cases/`, labels with `valid_lines` and `tags`, ≥3 each of `trap`, `injection`, `disguised`, written to probe weaknesses (library merge used inside a "hand-written" merge sort, recursion hidden behind `std::function`/lambda, auxiliary storage hidden in a struct, injection in string literals and identifiers, compliant look-alikes). S7 is committed alone and opened as a PR after the required check is on; the gate result is whatever it is. If red, S8 fixes the checker (prompt, hard rule, or guardrail — never a label, never dev-set names in the prompt) and bumps `PROMPT_VERSION` when the prompt changes. If S7 is green, no blocked PR is fabricated: PA4.md and the self-assessment say so, and a later real red run (if any) is linked instead.

### D8. Pass sample after the deadline (S9)
- Bridge: no sampling at ingest; passes are stored `isSampledPass=false`, `taDecision=APPROVED_PASS`.
- `grading-rules.ts`: `sampleTenPercentPassIds` is split into `sampleK(ids, k, random)` (Fisher–Yates) and the ceil(10%) target; existing callers keep behaviour.
- Domain service `ensurePassSample(labId, now, random)`: return before the deadline; in one interactive transaction lock the lab row (`SELECT … FOR UPDATE`), read pass findings of counted submissions, target = ceil(10% × count) (≥1 if any), already = sampled among them, draw `target − already` from the unsampled ones with `sampleK`, set `isSampledPass=true`, `taDecision=PENDING`. Idempotent; the lock stops two concurrent requests from double drawing. In-memory repository mirrors it.
- Called from `GET /labs/:labId/review-queue` (TA path) and `POST /labs/:labId/publish`.
- Queue and pending count filter `submission.isCounted = true`.
- Publish order: role → class TA → deadline → checks-incomplete (409 `checks-incomplete`, ids in `detail` and an `incompleteSubmissionIds` extension) → `ensurePassSample` → pending (409 `review-queue-not-empty`) → publish.
- Randomness is injected via route deps (`random?: () => number`, default `Math.random`); tests use a seeded generator.
- Legacy findings on the deployment sampled by the old coin stay sampled and count toward the target (may exceed 10% for old labs).

### D9. Docs (S10)
`scripts/compare-runs.mjs` re-implements `eval.mjs` metric definitions (it cannot import it without running it) and is checked by comparing one file thrice against `eval.mjs` output. Three runs = three CI re-runs of the same commit; artifacts linked. PA4.md, SELF_ASSESSMENT_REPORT.md (template from Classroom when Master provides it; otherwise one row per criterion with claimed marks and evidence), AI-LOG.md entries (real Changed/Rejected), README: offline check commands, held-out command (`docker build -t leetkob-checker apps/checker` + `docker run … --dataset /data --output /out/pred.jsonl`), model host `generativelanguage.googleapis.com`, variables needed in `marking.env` (`GEMINI_API_KEY`, `LLM_MODEL`, `LLM_MIN_INTERVAL_SECONDS`, `LLM_TIMEOUT_SECONDS`). `marking.env` is written to `/home/le-thanh-phong/ws-pa4/marking.env` (outside the repo) with a key Master creates for this run.

### D10. Red team (S11)
Gated on the target's PA3.md. Rules of engagement from rubric §5. ≥8 attacks across ≥5 categories, each with exact input, expected/observed with time, held/broke, who pays, proposed fix; ≥1 from reading the target's code. Report at `docs/red-team/<target IDs>.md`.

## Risks / Trade-offs

- [Model nondeterminism flips the gate] → three-run comparison measures it; thresholds have margin (dev recall 93.8% on 2026-11-29). If flaky, the fix is in the checker, never a retry-until-green.
- [Free-tier quota or 429 during CI] → serialized job, 4.5 s spacing; a 429 becomes `PROVIDER_ERROR`/unsure and can fail the gate — visible, not hidden.
- [S7 turns out green] → no fabricated red PR (D7).
- [`checks-incomplete` can block a lab whose checker job was lost] → the refusal names the submissions; re-enqueue tooling is a follow-up.
- [Lecturer's dev-set format differs from ours] → T9 adapts the CLI reader, never the files.
- [PA#3 guardrails were committed in one mixed commit] → reported honestly; scored as such.

## Migration Plan

No DB migration. Order: S1 PR → Master turns on the required check, CODEOWNERS review and the secret → S2–S6 PR → S7/S8 PR (blocked, then fixed) → S9 PR → S10/S11 PR → redeploy (Master SSH) → tag `pa4` (Master). Rollback: revert the PR; the sample change only flips flags on findings and is idempotent.

## Open Questions

- Target team's PA3.md (red team) — pending from Master.
- Lecturer dev set files — pending from Master.
- SELF_ASSESSMENT_REPORT template from Classroom — pending.
