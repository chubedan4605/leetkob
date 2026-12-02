# Apply report S1 (tasks 1.1-1.5)

Files changed: .github/workflows/ci.yml (job replaced by eval-gate), .github/CODEOWNERS (new), apps/checker/leetkob_checker/cli.py (_CountingProvider + `Model calls: N`), apps/checker/tests/test_cli.py (2 tests), eval/custom_cases/problems/custom-sort/tests/01-04.{in,out} (new), scripts/check-eval-run.mjs (deleted, `git rm`, staged only; nothing committed).

Setup: pnpm install ok; python3.11 and python -m venv unavailable (no ensurepip), so venv built with `uv venv --python 3.12` + requirements + pytest + `-e apps/checker` (.venv is gitignored).

1.1: tests 01-04 follow dev-set format (n, array line; sorted line). `bash scripts/check-dev-set.sh eval/custom_cases` -> OK (6 solutions, 24 test runs, 12 pairs). check-dev-set.sh needed no change. No label/.cpp/statement change.
1.2 RED: new tests failed before the code (2 failed, 3 passed). GREEN: 33 passed after. Count = attempts via wrapper (retry included, fake invalid-schema provider; asserts equals provider call count); MODEL_OFF -> `Model calls: 0`.
1.3: ci.yml job `eval-gate`, name `Eval gate (real model)`, job concurrency group eval-gate (no cancel), env LLM_MIN_INTERVAL_SECONDS=4.5, LLM_TIMEOUT_SECONDS=15. Steps: pytest, check-dev-set x2, MODEL_OFF run + `--gate wrongful`, key guard (exit 1 + fork message), real runs (2>&1 | tee, pipefail) on both datasets, eval.mjs no --gate on each (tee, pipefail), docker build, upload-artifact@v4 if: always() (out/). The grep `continue-on-error|\|\| true|eval/runs|check-eval-run|pull_request_target` -> no match. YAML parse ok (jobs: ts-quality-gate, sandbox-9-attack-tests, eval-gate). actionlint not installed. Other jobs untouched. Note: the log files merge stderr into stdout (cost/call count in log and artifacts). If dev eval fails, own-case eval step is skipped (both predictions already generated and uploaded).
1.4: `git grep check-eval-run` (outside old change dir): only SELF_ASSESSMENT_REPORT.md:16 (PA3 doc, not edited) and archived/other openspec change docs. package.json has no reference. Script deleted.
1.5: CODEOWNERS with @pogdepZ @chubedan4605 for apps/checker/tests/, apps/api/src/**/*.test.ts, .github/, apps/checker/dev_set/, eval/, scripts/eval.mjs.

Run results: pytest 33 passed; check-dev-set dev OK (30 solutions, 134 runs); custom OK; MODEL_OFF dev run -> Model calls: 0, eval.mjs --gate wrongful: False Positives 0, RESULT: PASS (recall 34.4%, unsure 57.7% expected offline); pnpm format:check OK; pnpm lint exit clean (no errors printed).

Unfinished / for main session: 1.6 (push, PR run, fork/secret-empty verification); CODEOWNERS handles for third member unconfirmed; a CI-side caveat: the Python 3.11 venv path was not tested locally (3.12 used). I used a Python one-off to edit cli.py (minor discipline slip; content verified by tests).
