# Apply report S3 (G2 evidence guardrail)

Files: apps/checker/leetkob_checker/guardrails.py (verifier takes sanitized_lines, compares cited text with trimmed sanitized line, non-blank required, keeps trimmed original line, docstring updated), apps/checker/leetkob_checker/pipeline.py (only caller; passes sanitized_code.splitlines()), apps/checker/tests/test_guardrail_evidence.py (new, 6 tests), tasks.md (3.1-3.3 ticked).

RED before fix (new file only): "2 failed, 4 passed" - comment-only with `//` and trailing-comment tests failed; invented, wrong-line, comment-only without `//`, block-comment line number passed already.
GREEN after fix: new file 6 passed; full suite "44 passed".
Mutation (sanitized -> original_lines compare): "2 failed, 4 passed" (comment-only with-slashes + trailing-comment). Note: the without-slashes comment-only test does NOT fail under mutation (original text differs from cited text anyway), only the with-slashes one does. Restored; full suite 44 passed.
MODEL_OFF dev_set: eval.mjs --gate wrongful RESULT: PASS (FP 0). eval/custom_cases: RESULT: PASS (FP 0).
No existing test changed. Nothing committed or staged.
