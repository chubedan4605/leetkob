# Verify (whole change) — 2026-11-29

Verdict: no CRITICAL; 3 WARNING, 4 SUGGESTION. All 19 requirements (R-001..R-019) and 30 scenarios passed by osf-verify (pytest 29, MODEL_OFF dev-set run FP 0, committed run FP 0 / recall 93.8% / unsure 3.8%, docker run, compose config).

- W1 limiter + constraint-id enum not in spec, PROMPT_VERSION bump unlogged
- W2 7.2 ticked while PA3.md CI link is a placeholder
- W3 non-core tests: contracts "exposes the checker queue keys"; test_worker `test_idle_queue_returns_false`
- S1 limiter wait ran inside the timed attempt
- S2 keep enum test as regression for the echoed-description bug
- S3 three c++20 dev-set cases cannot be Accepted by a c++17 judge
- S4 stale counts/text in design/proposal

## Fix ledger
- W1 RESOLVED — R-005 amended, R-020 added, design D4b, spec requirement "Call spacing for rate-limited models" (2 scenarios), implementation-notes Deviations.
- W2 RESOLVED — 7.2 no longer claims the CI link; new [ops] task 7.3 (Master, after CI green).
- W3 RESOLVED — both tests pruned (task 8.2); replaced by `test_queue_keys_match_shared_contract` (real Python↔TS drift guard).
- S1 RESOLVED — `GeminiProvider.throttle()` called by `_call_provider_bounded` before the timed attempt; test `test_provider_throttle_runs_outside_the_timed_attempt` (RED then GREEN).
- S2 RESOLVED — test kept and cited in task 8.1.
- S3 RESOLVED (doc) — dev_set/README.md note; judge C++ standard is TV2's call (recorded, not changed).
- S4 RESOLVED — design D6/D7, Goals, proposal Risks updated.
Re-check: pytest 30 passed; pnpm typecheck/test/lint/format:check exit 0; check-dev-set exit 0; check-eval-run OK; openspec validate + traceability PASS (20 req, 28 tasks, 32 scenarios); slice-plan clean.
