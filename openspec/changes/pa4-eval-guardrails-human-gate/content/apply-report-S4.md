# Apply report S4 (task 4.1, G3 timeout guardrail)

Test: apps/checker/tests/test_checker.py::test_provider_timeout_returns_unsure_without_waiting_for_the_call
Asserts: elapsed < 1.0 with timeout_seconds=0.2 and a provider hanging 5s; hard-rule C1 still "violation"; semantic C2 "unsure" with unsure_reason "TIMEOUT".

Run from apps/checker with .venv/bin/python -m pytest tests/test_checker.py -k test_provider_timeout_returns_unsure -q

- Baseline: `1 passed, 18 deselected in 0.25s`
- Mutation A (`future.result(timeout=timeout_seconds)` -> `future.result()`): `FAILED ... test_provider_timeout_returns_unsure_without_waiting_for_the_call` / `1 failed, 18 deselected in 5.06s` (tests/test_checker.py:200 `assert elapsed < 1.0`)
- Mutation B (`shutdown(wait=False, cancel_futures=True)` -> `shutdown(wait=True)`): `1 failed, 18 deselected in 5.06s`, same assertion at line 200
- Restored pipeline.py from a copy; `git diff --stat -- apps/checker/leetkob_checker/pipeline.py` is empty.
- Full suite after restore: `44 passed in 0.85s`

Test change: none. The test fails under both mutations, so no strengthening and no commit are needed.
