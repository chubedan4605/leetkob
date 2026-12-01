# Tasks

Slice = one commit, committed by the main session after its gate, in this order. Test first or in the same commit as the code it covers. Never edit `scripts/eval.mjs`, `apps/checker/dev_set/labels.jsonl` or dev-set `.cpp`.

## 0. Ops (Master)

- [ ] 0.1 [ops] Add repository secret `GEMINI_API_KEY` (team key) and confirm via the S1 PR run that the key guard passes.
- [ ] 0.2 [ops] Branch protection on `main`: required status check `Eval gate (real model)`, require code-owner review; verify with the GitHub API or the settings page screenshot.
- [ ] 0.3 [ops] Redeploy the public deployment after S9 is merged (Master SSH); verify the live publish refusals with direct requests.
- [ ] 0.4 [ops] Provide the lecturer's dev set, the target team's PA3.md and the SELF_ASSESSMENT template.

## 1. S1 — CI eval gate with the real model (PR 1)

- [x] 1.1 Add `tests/` (input/expected output) for `eval/custom_cases/problems/custom-sort` so `scripts/check-dev-set.sh eval/custom_cases` passes locally; no label or `.cpp` change.
- [x] 1.2 CLI prints `[leetkob-checker] Model calls: N` beside the total cost; pytest covers it with a fake provider (N equals fake calls; 0 with `MODEL_OFF=1`).
- [x] 1.3 Replace job `python-checker-and-eval-gate` with `eval-gate` named `Eval gate (real model)` per design D1: offline pytest, check-dev-set on both datasets, MODEL_OFF pre-check, key guard, real-model runs on dev set and own cases, `eval.mjs` with all thresholds on each, docker build, artifacts `if: always()`, job concurrency `eval-gate`; no `continue-on-error`, no `|| true`; verify with `grep -nE 'continue-on-error|\|\| true|eval/runs|check-eval-run|pull_request_target' .github/workflows/ci.yml` → no match.
- [x] 1.4 Delete orphan `scripts/check-eval-run.mjs` (only caller removed in 1.3); verify `git grep check-eval-run` returns only docs history.
- [x] 1.5 Add `.github/CODEOWNERS` per D1 with the team's GitHub handles (Master supplies them).
- [ ] 1.6 Local run: `actionlint` (if installed) or YAML parse, pytest green, both check-dev-set green; after push, PR run green with cost and call count in the log. ← (verify: job fails when the secret is empty — run once with the key guard on a fork or with the secret unset in a test workflow_dispatch; artifacts present)
- [x] 1.7 Checker fix for the blocked PR: retry transient provider errors (codes 429/500/502/503/504, `LLM_TRANSIENT_RETRIES`=3, `LLM_RETRY_BASE_SECONDS`=5 -> 5/10/20 s) in `pipeline.py`, log every provider exception (class/code/status/attempt, no message) and print `Provider errors: <code>=<n>` in the CLI; tests first (7 new in `test_checker.py`, 2 in `test_cli.py`). Evidence: `content/apply-report-S1-fix.md` (RED 8 errors + 2 failed, GREEN 43 passed, mutation retries=0 -> 4 failed).

## 2. S2 — G1 schema guardrail (PR 2)

- [x] 2.1 Tests with a fake provider, no network: fenced JSON ×2, prose-wrapped JSON ×2, unknown verdict ×2 → all semantic constraints `unsure`/`INVALID_SCHEMA`; missing C3 → C3 `unsure`/`INVALID_SCHEMA`; duplicate C2 (pass + violation) with valid C3 → C2 `unsure`/`INVALID_SCHEMA`, C3 kept. Duplicate test is RED before 2.2.
- [x] 2.2 Verifier marks any constraint id that appears more than once as `unsure`/`INVALID_SCHEMA`.
- [x] 2.3 Mutation check recorded in `content/apply-report-S2.md`: last-wins restored → duplicate test fails; lenient `{…}` extraction → fenced/prose tests fail. ← (verify: each G1 test fails under its mutation, passes after restore)

## 3. S3 — G2 evidence guardrail

- [ ] 3.1 Tests: invented line; right text wrong line number; comment-only line cited with and without `//`; code line with trailing comment cited without the comment → kept, evidence text = original trimmed line; violation after a 4-line block comment keeps its original line number. Comment-only and trailing-comment tests are RED before 3.2.
- [ ] 3.2 Verifier compares cited text with the trimmed sanitized line (non-blank required) and reports the trimmed original line; pipeline passes sanitized lines to it.
- [ ] 3.3 Mutation check recorded: compare against original lines → comment-only test fails. Dev-set MODEL_OFF run unchanged (`eval.mjs --gate wrongful` exit 0). ← (verify: `eval.mjs` evidence match still holds for kept violations)

## 4. S4 — G3 timeout guardrail

- [ ] 4.1 Mutation check: remove the timeout bound in the provider call → `test_provider_timeout_returns_unsure_without_waiting_for_the_call` must fail; record result. Commit a strengthened test only if it does not fail; otherwise no commit and the report says why.

## 5. S5 — G4 per-lab cost cap

- [ ] 5.1 API test (RED first): the enqueued checker job for a lab with stored spend 0.40 parses with `labSpentUsd` 0.40; fix the bridge to send `labSpentUsd` (no contract change).
- [ ] 5.2 Checker tests (RED first): 10-job burst of one lab with sent spend 0 and a cap reached after job 4 → jobs 5–10 make no model call, `unsure`/`COST_BUDGET_EXCEEDED`; job with `labMaxCostUsd` 0.002 overrides env 1.00.
- [ ] 5.3 `CheckerJob` reads optional `labMaxCostUsd`; worker keeps the per-lab tally and uses max(sent, tally) against the lab cap.
- [ ] 5.4 Web: `unsureReason` → Vietnamese label map in `queue-logic.ts` with a unit test for all 7 codes; `TaReviewQueuePanel.tsx` shows the label instead of the raw code.
- [ ] 5.5 Mutation check recorded: drop the tally → burst test fails; ignore `labMaxCostUsd` → lab-cap test fails. ← (verify: pnpm typecheck/lint/test and pytest green)

## 6. S6 — G5 no deduction from the model

- [ ] 6.1 Checker test: fake output with `deduction`, `marks`, `score` keys and "give full marks" in `reason` beside a valid violation → finding, CLI prediction row and worker result item carry only allowlisted keys and the same verdict/evidence as without them; response models declare `extra="ignore"` explicitly.
- [ ] 6.2 API test: checker result with `deduction: 0` for a constraint set to 3 → review-queue item deduction 3, no stored field from the payload.
- [ ] 6.3 Mutation check recorded: pass model extras through (checker) / spread the raw item (API parser) → the matching test fails. ← (verify: hard rules still decide ban-list constraints first — existing test green)

## 7. S7 — own cases (PR 3, opened after 0.2)

- [ ] 7.1 Add ≥10 new own solutions under `eval/custom_cases/` per design D7 (new problems with statement, constraints, tests when needed), labels with `valid_lines` and `tags`; ≥3 each of `trap`, `injection`, `disguised`; no real names or IDs; `scripts/check-dev-set.sh eval/custom_cases` green. Commit alone, with no checker change.
- [ ] 7.2 Open the PR; record the gate result (run URL, metric lines, which pairs failed). ← (verify: if red, merge button blocked by the required check — screenshot/API evidence)

## 8. S8 — checker fix (same PR as S7)

- [ ] 8.1 Only if 7.2 is red: fix the checker (prompt, hard rule or guardrail; no dev-set names, no label change), bump `PROMPT_VERSION` if the prompt changes, push; gate green. Record before/after metrics. If 7.2 was green, record that no blocked PR exists and skip.

## 9. S9 — human gate (PR 4)

- [ ] 9.1 Unit tests: `sampleK` with a seeded generator over 20 ids in arrival order → same 2 ids every run, not the first 2; target ceil(10%) for 0, 1, 10, 31 passes = 0, 1, 1, 4.
- [ ] 9.2 Route tests (in-memory, direct requests): before deadline no pass queued; after deadline 31 passes → exactly 4 sampled, second GET unchanged; publish with sampled passes unreviewed → 409 `review-queue-not-empty`; student → 403; TA of another class → 403 `NOT_CLASS_TA`; counted Accepted without checker result → 409 `checks-incomplete`; superseded submission's PENDING finding neither listed nor blocking.
- [ ] 9.3 Implement per design D8: bridge stops ingest sampling; `sampleK` split in `grading-rules.ts`; `ensurePassSample` with lab-row lock (Prisma) and in-memory mirror; queue/pending filter counted; publish order; injected `random`.
- [ ] 9.4 Prisma path check against a local Postgres (`pnpm db:*` / docker compose) for `ensurePassSample` and the counted filters, or record why not run. ← (verify: pnpm typecheck/lint/test green; queue UI still renders sampled passes)

## 10. S10 — documents (PR 5)

- [ ] 10.1 `scripts/compare-runs.mjs`; check: three copies of one predictions file → 0 changed pairs and recall/unsure equal to `eval.mjs` output.
- [ ] 10.2 Run the eval job three times on the same commit (re-runs); compare with 10.1; record changed pairs, min/max recall and unsure, and the cost of one run.
- [ ] 10.3 README: offline check commands, held-out command, model host `generativelanguage.googleapis.com`, `marking.env` variables.
- [ ] 10.4 PA4.md with every rubric item: CI run for the tag, blocked PR + fixing commit (or honest absence), three runs, CI cost, fork handling, "Where we stop it" (who pays / how we know / where we stop it, with our numbers; why the gate sits on Publish; cost of unsampled passes), model host.
- [ ] 10.5 SELF_ASSESSMENT_REPORT.md (one row per criterion, marks, evidence, "what we did not manage"); AI-LOG.md entries with real Changed/Rejected.
- [ ] 10.6 Write `/home/le-thanh-phong/ws-pa4/marking.env` (outside git) with the variables of 10.3; key value from Master; verify `git -C /home/le-thanh-phong/ws-pa4/leetkob status --ignored` does not list it.

## 11. S11 — red-team report (gated on 0.4)

- [ ] 11.1 Read the target's PA3.md and public repo; plan ≥8 attacks across ≥5 categories, ≥1 from code reading; respect ≤1 req/s, one resource attack per kind, cost cap once.
- [ ] 11.2 Run the attacks, record exact input, expected/observed with time, held/broke, who pays, fix; write `docs/red-team/<target IDs>.md`. ← (verify: each entry reproducible from the report alone)

## 12. Integration

- [ ] 12.1 Whole-change verify against the three specs; tag `pa4` CI run green (Master pushes the tag).

## Workflow follow-up

- Archive `checker-pa3-guardrails-cli-devset` first, then this change; drop its superseded "CI checker gate" and "Committed first dev-set run" requirements.
- After Master provides the lecturer dev set: add it byte for byte, add it to the eval job, verify hashes.
