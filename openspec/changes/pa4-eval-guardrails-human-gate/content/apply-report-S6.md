# Apply report S6 (G5 no deduction from the model)

Files
- apps/checker/leetkob_checker/schemas.py: explicit `ConfigDict(extra="ignore")` (G5 comment) on LLMConstraintPrediction and LLMBatchResponse.
- apps/checker/tests/test_no_deduction.py (new, 4 tests): extras declared; finding verdict/evidence identical with/without extras and dump keys == allowlist; CLI row (run_dataset_cli on tiny temp dataset) keys == {solution, constraint, verdict, evidence} and equal to clean run; worker._run_job result item keys == allowlist, no deduction/marks/score.
- apps/api/src/modules/integration/checker-redis-bridge.test.ts: new test "checker result cannot set a deduction (G5)": payload item with deduction 0/marks 10/score 10 for a constraint set to 3 -> parsed item has none of those keys; review-queue route item deduction 3, no marks/score.
- tasks.md: 6.1-6.3 ticked.

GREEN: pytest 61 passed; `pnpm --filter @leetkob/api test` 23 passed; typecheck, lint, format:check clean (prettier --write only on the bridge test).

Mutations (all restored from backups; git diff shows only the intended schemas.py change + the test files)
- Checker: extra="allow" on the three models + `**pred.model_extra` into the violation finding -> RED: test_response_models_declare_extra_ignore_explicitly and test_model_extras_and_mark_instructions_change_nothing_in_the_finding (extra keys deduction/score/marks in dump).
- API, as briefed (spread `...obj` in parser + queue prefers item deduction): NOT red, test stayed green, because `CheckerResultPayloadSchema.parse` (zod z.object, strip) in packages/contracts drops unknown keys, so the spread is neutralised (second defence layer). Contracts are AGENTS.md level 2, not touched. Strengthened mutation: spread plus replacing the zod parse with a cast -> RED: "expected parsed item to not have property deduction" in the new G5 test (the queue assertion would also catch it). Reported honestly: the allowlist in the parser alone is not what blocks the spread; the zod strip is.

Hard-rules-first existing tests green: test_model_off_decides_hard_rules_and_never_builds_provider, test_provider_exception_becomes_provider_error_and_keeps_hard_rules, test_hard_rule_passes_user_defined_sort_trap_and_catches_macro_alias (test_checker.py; 9 hard_rule tests pass).

Note: the checker-result `rawResponseJson` falls back to the whole raw payload (audit blob, not a deduction source; queue deduction comes from the constraint).
