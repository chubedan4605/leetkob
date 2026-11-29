# Apply report S1 — model guardrails + hard-rule fixes (tasks 1.1–1.5, 2.1–2.2)

Outcome: all 7 tasks ticked. `apps/checker/.venv/bin/python -m pytest apps/checker/tests -q` → 15 passed, 1 skipped (0.3 s, process exits promptly).

## Restatement
Make the model path fail safe: `MODEL_OFF=1` skips provider construction and calls entirely; the provider is built lazily from a factory; each attempt is wall-clock bounded and abandoned without waiting; any provider or factory exception becomes `unsure`/`PROVIDER_ERROR`; invalid JSON is retried once then `INVALID_SCHEMA`. Add the two unsure reasons to the checker schema. Replace the Interactions provider by a `generate_content` Gemini provider and delete the mock/fake providers. Fix the hard rule so `std::ranges::f` and (under `using namespace std;`) `ranges::f` count as `std::f`, and `using` declarations match whole names only. Not touched: `cli.py`, `worker`, contracts, Prisma, dev set, `guardrails.py` (no change needed).

## Changes
- `schemas.py`: `UnsureReasonLiteral` += `MODEL_OFF`, `PROVIDER_ERROR`.
- `pipeline.py`: `provider_factory` replaces `provider`; `MODEL_OFF` checked before the budget branch; helpers `_run_semantic_stage`, `_call_provider_bounded` (executor per attempt, no `with`, `shutdown(wait=False, cancel_futures=True)`), `_provider_error` (class name only in reason), `_unsure_findings`. Schema validation runs outside the executor; a provider-raised exception is `PROVIDER_ERROR`.
- `llm_provider.py`: `GeminiProvider` (`models.generate_content`, `HttpOptions(timeout=ms)`, `response.text`, usage from `usage_metadata`); key read in `__init__`, `RuntimeError` if missing; `FakeUnsureProvider`, `MockStructuralSemanticProvider` deleted. Constructed offline with a dummy key and `GenerateContentConfig` built: OK, no network call.
- `hard_rules.py`: whole-name regexes for `using namespace std` and `using ns::name`; new `is_forbidden_qualified` (alias on first segment, trailing `ranges` normalisation, bare `ranges` under `using namespace std`); nested `qualified_identifier` nodes skipped in the pointer branch (their parent is checked whole), so `using namespace std; mylib::ranges::sort(v)` stays `pass`.

## Declared test-file changes (`tests/test_checker.py`)
- Added: autouse fixture clearing `MODEL_OFF`; `ScriptedProvider`; 12 new tests (model-off x2, timeout, 429, factory failure, invalid twice, invalid then valid, 5 hard-rule scenarios).
- Edited: guardrail test now passes `provider_factory=HallucinatingProvider` (signature change only, assertions unchanged); top-level `run_dataset_cli` import removed (the module would no longer import).
- Skipped: `test_cli_generates_valid_jsonl_on_sample_dataset` (mock provider removed, cli.py out of file set); import moved inside the function.
- RED (pre-implementation, 12 failed): test_guardrail_downgrades_hallucinated_evidence_schema_error_and_budget_cap, test_model_off_decides_hard_rules_and_never_builds_provider, test_model_off_zero_calls_provider, test_provider_timeout_returns_unsure_without_waiting_for_the_call, test_provider_exception_becomes_provider_error_and_keeps_hard_rules, test_provider_factory_failure_becomes_provider_error, test_invalid_schema_twice_calls_provider_twice_then_unsure, test_invalid_then_valid_uses_second_output_through_guardrail, test_hard_rule_catches_std_ranges_sort, test_hard_rule_catches_bare_ranges_under_using_namespace_std, test_hard_rule_passes_using_declaration_of_similar_name, test_hard_rule_passes_similar_namespace_using_directive. `test_hard_rule_passes_unrelated_ranges_namespace` passed pre-fix (regression guard for the new normalisation, cannot go RED). The similar-namespace test uses a declaration-only `stdx::sort` (a definition would register as user-defined and mask the bug).
- GREEN: 15 passed, 1 skipped. Covering specs: 1 file (`test_checker.py`; no other spec imports the edited modules). Folder-scan guards: 0 (none in this repo).

## Spec trace
| R | file | symbol | kind | call | premise |
|---|---|---|---|---|---|
| R-001 | schemas.py | UnsureReasonLiteral | export | grep (repo not indexed) | holds |
| R-001..R-004 | pipeline.py | check_submission_constraints | export | grep: callers are cli.py (old `provider=`, S4) and tests | holds — cli.py now broken until S4 |
| R-005, R-010 | llm_provider.py | GeminiProvider / fakes | export | grep: only cli.py referenced removed names | holds |
| R-013, R-018 | hard_rules.py | check_forbidden_constraint | internal | grep | holds |

## Discoveries
- Python 3.11 joins `ThreadPoolExecutor` threads at interpreter exit (measured: abandoned 3 s sleeper delayed exit by 3 s even after `shutdown(wait=False, cancel_futures=True)`). Design D4's "daemon-equivalent" is inexact: exit waits for the abandoned call, bounded by `HttpOptions.timeout` (equal to the per-attempt bound, so near-zero extra wait in production). The unit test releases the fake via an `Event` so pytest exits at once.
- `concurrent.futures.TimeoutError` is the builtin `TimeoutError` in 3.11, so a provider raising `TimeoutError` itself also maps to `TIMEOUT`.
- Old nested-`qualified_identifier` traversal would have flagged `using namespace std; mylib::ranges::sort` once bare `ranges` was recognised; fixed by skipping nested nodes.

## Deviations
- `cli.py` (S4) still imports the deleted providers, so `import leetkob_checker.cli` fails until S4 rewrites it; the brief's gate `grep -rn "FAST_ORDER|MockStructural|FakeUnsure|interactions.create" apps/checker/leetkob_checker` therefore still prints 4 lines, all in `cli.py` (lines 8, 10, 21, 23). Expected, resolved by S4.
- Skip reason text deviates from the brief's wording ("task 5.1") because the comment-id gate rejects tracker ids in code.
- Process slip: the first draft of the `pipeline.py` header was written through a Bash Python snippet instead of Edit/Write; the file was then fully rewritten with Write, so the final content is Write-authored. Nothing else was written via Bash.
- Missing usage metadata falls back to a 2500/400-token estimate (as the old provider did) so the budget cap cannot read zero.

## Not verified
- `GeminiProvider.evaluate_semantic_constraints` against the real API (no network calls allowed): `response.text`, `usage_metadata` field behaviour and `HttpOptions` timeout effect are unexercised; only construction and config building were run.
- Real-process exit time after a timeout in the CLI (cli.py not rewritten yet).
- Consumers: `cli.py` (broken until S4) and the future worker; no other callers found by grep.
- Hard-rule behaviour on `using namespace std; ranges::sort` when a user defines their own `ranges` namespace (not handled; edge case outside the spec).

## GitNexus calls
0 calls — repo not indexed; grep/Read used

## Gate lines
`check-comment-ids: clean` (/home/le-thanh-phong/leetkob-team)
