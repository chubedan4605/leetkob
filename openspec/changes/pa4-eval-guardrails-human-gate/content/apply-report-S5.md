# Apply report S5 (G4 per-lab cost cap)

Files: apps/api/src/modules/integration/checker-redis-bridge.ts(.test.ts); apps/checker/leetkob_checker/jobs.py, worker.py; apps/checker/tests/test_worker.py; apps/web/src/queue-logic.ts(.test.ts); apps/web/src/components/TaReviewQueuePanel.tsx.

RED: API test "checker job carries the lab's cost state (G4)": `expected +0 to be close to 0.4` (bridge sent labSpentCostUsd). Checker: burst + lab-cap tests failed (`assert 3 == 1` in lab-cap).
GREEN: bridge line 185 now `labSpentUsd: lab.spentCostUsd ?? 0`; CheckerJob.lab_max_cost_usd; WorkerState.spent_by_lab; worker.py:115 cap = job cap or config; spend = max(sent, tally).
Existing test changed: test_spend_accumulates_until_ceiling now uses one lab per job (same lab would now stop at the lab cap, not at the process ceiling).

Mutations (restored, diff shows only real changes):
- worker.py max(job.lab_spent_usd, state.spent_by_lab.get(...)) -> max(job.lab_spent_usd, 0.0): burst test and lab-cap test FAIL (2 failed).
- worker.py:115 -> config.lab_max_cost_usd only: lab-cap test FAILS.
- bridge.ts:185 -> labSpentCostUsd: API G4 test FAILS.

Results: pytest 46 passed; contracts build ok; api tests 22 passed; web tests 6 passed; web typecheck ok; lint ok; format:check ok.
Unrelated: `pnpm typecheck` apps/api fails because @prisma/client is not generated (PrismaClient/Prisma missing, TS7006 in auth.repository.ts, prisma-submissions.repository.ts); no errors in files touched.

## Follow-up fix: tally must include the reported spend
Problem: tally started at 0 and grew by cost only, so with sent 0.40 / cap 0.50 / cost 0.06 the burst ran ~9 calls.
Rule now (worker.py `_run_job`): effective = max(job.lab_spent_usd, tally[lab]); after the job tally[lab] = effective + cost (pre-ceiling effective, not the ceiling override).
New test `test_burst_with_reported_lab_spend_adds_to_that_spend` (10 jobs, sent 0.40, cap 0.50, cost 0.06).
RED: `assert 9 == 2` (provider.calls). GREEN: 2 calls, jobs 3-10 unsure/COST_BUDGET_EXCEEDED.
Mutations (restored): remove the tally write -> burst, lab-cap and new test FAIL; old rule `tally + cost` -> new test FAILS (9 != 2).
Note: test_spend_accumulates_until_ceiling was changed to one lab per job because a single lab now stops at the lab cap (1.0) before the process ceiling (2.0) is tested.
Full pytest: 47 passed.
