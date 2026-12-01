# Apply report S2 (G1 schema guardrail)

Files: apps/checker/tests/test_guardrail_schema.py (new, 5 tests), apps/checker/leetkob_checker/guardrails.py (Counter; id seen >1 -> unsure/INVALID_SCHEMA, reason "Mô hình trả trùng kết quả cho ràng buộc này."), tasks.md 2.1-2.3 ticked.

RED before fix: `1 failed, 4 passed` - only test_duplicate_constraint_is_invalid_schema_and_other_keeps_guarded_verdict failed (got 'violation', last-wins). Fenced, prose, unknown-verdict and missing-C3 were already GREEN (strict parsing + missing check existed).
GREEN after fix: `5 passed in 0.07s`.

Mutations (temporary, reverted, diff-verified against backups):
(a) duplicate check disabled (threshold > 99, equals last-wins): `FAILED ...test_duplicate_constraint_is_invalid_schema_and_other_keeps_guarded_verdict` / `1 failed, 4 passed`.
(b) pipeline.py lenient first-{..last-} extraction: `FAILED ...[fenced]`, `FAILED ...[prose-wrapped]` / `2 failed, 3 passed`.
After restore: `5 passed`; full suite `38 passed in 0.86s`.
MODEL_OFF dev run + `eval.mjs --gate wrongful`: FP 0, RESULT: PASS, exit 0.
