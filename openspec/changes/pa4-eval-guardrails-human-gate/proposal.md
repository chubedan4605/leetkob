# Proposal

## Why

PA#4 marks whether the checker can be trusted: an eval that blocks a merge with the real model, the five guardrails of brief §3 each proven by a test that can fail, a Publish step a TA has to earn, and a held-out run. Today CI only re-scores a committed predictions file (rubric band 4–10 for criterion 1), and reading the code against the rubric and FAQ found four defects that cost marks: the per-lab cost cap never sees the lab's spend (API sends `labSpentCostUsd`, the checker reads `labSpentUsd`, which defaults to 0, and ignores `labMaxCostUsd`); passes are sampled by an independent 10% coin per verdict instead of ceil(10%) of the lab (FAQ-10); the review queue and the Publish block count findings of superseded submissions (FAQ-02); evidence is compared with the original line including comments, so a line that exists only in a stripped comment can pass and a code line with a trailing comment is wrongly rejected. A duplicate constraint in the model output is silently resolved last-wins.

## What Changes

- CI eval job runs `leetkob-check` with the real model inside the job on the dev set and the team's own cases, then `eval.mjs` with all three thresholds; any non-zero exit fails the job; the job becomes a required check on `main`. Fork pull requests (no secrets) fail closed with an explanation. **BREAKING (CI)**: the re-score of the committed `eval/runs/2026-11-dev/predictions.jsonl` and `check-eval-run.mjs` leave the gate.
- CODEOWNERS on tests, `.github/` and eval data.
- Guardrails, one commit each with its test: schema (duplicate/missing constraint, fenced or prose-wrapped JSON, unknown verdict → unsure), evidence (match against the comment-stripped line; wrong line number, comment-only line → unsure; original line text reported), timeout, per-lab cost cap (real lab spend and the TA's `maxCostUsd`, in-process per-lab tally, readable reason for the TA), no deduction from the model (extra keys dropped at the checker and the API; the deduction shown is the constraint's).
- At least 10 new own cases tagged `trap` / `injection` / `disguised`, committed before the checker change that handles them, on a pull request whose gate goes red and is fixed by a checker commit.
- Human gate: the pass sample is drawn once, after the deadline, over counted submissions, exactly ceil(10%), by the server; the queue and the Publish block consider counted submissions only; Publish is refused while a counted submission is unjudged or Accepted without a checker result.
- PA4.md (including "Where we stop it"), SELF_ASSESSMENT_REPORT.md, AI-LOG.md entries, README commands, a three-run comparison script, and the red-team report on the assigned target.

## Capabilities

### New Capabilities
- `eval-gate`: the CI job that runs the checker with the real model on the dev set and own cases, applies the brief §3 thresholds and blocks the merge; own-case requirements; repeated-run comparison.
- `checker-guardrails`: the five deterministic guardrails between the model's raw output and a finding (schema, evidence, timeout, per-lab cost cap, no model-decided deduction), plus hard rules first.
- `review-gate`: which verdicts enter the TA review queue (pass sample), and when Publish is allowed.

### Modified Capabilities
- None in `openspec/specs/` (empty). The unarchived PA#3 change `checker-pa3-guardrails-cli-devset` adds requirements "CI checker gate" and "Committed first dev-set run" to `constraint-checker`; `eval-gate` supersedes them. Archive the PA#3 change first, then remove those two requirements when this change is archived.

## Impact

- `.github/workflows/ci.yml`, new `.github/CODEOWNERS`, `scripts/check-eval-run.mjs` (removed), new `scripts/compare-runs.mjs`.
- Checker: `apps/checker/leetkob_checker/{guardrails,pipeline,jobs,worker}.py` and tests.
- API: `apps/api/src/modules/integration/checker-redis-bridge.ts`, `apps/api/src/modules/submissions/{submissions.routes,submissions.repository,prisma-submissions.repository}.ts`, `apps/api/src/domain/grading-rules.ts` (reused) and tests.
- Web: unsure-reason label in `apps/web/src/components/TaReviewQueuePanel.tsx`.
- Data: new files under `eval/custom_cases/` (never `apps/checker/dev_set` labels or `.cpp`, never `scripts/eval.mjs`).
- No Prisma schema change, no `packages/contracts` change, no new dependency.
- Ops (Master): GitHub secret `GEMINI_API_KEY`, branch protection with the required check and code-owner review, redeploy of the public deployment, `marking.env` outside git.
