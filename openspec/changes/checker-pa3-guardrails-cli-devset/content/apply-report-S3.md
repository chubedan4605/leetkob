# Apply report S3 (tasks 4.1-4.4)

Outcome: `bash scripts/check-dev-set.sh` exits 0; it exits 1 when `sort-merge/tests/01.out` is corrupted and when one label line is removed (both restored, final run exit 0). Tasks 4.1-4.4 ticked.

Final counts: 3 problems, 30 solutions, 52 (solution, constraint) pairs = 32 violations + 20 passes, 134 test runs (13 tests: sort-merge 5, binary-search 4, sum-recursive 4).

## Restatement
Deliver `apps/checker/dev_set/` (3 problems in the sample_dataset format plus `tests/NN.in/.out`, solutions, `labels.jsonl` with true ground truth derived from each constraint's text, README table) and `scripts/check-dev-set.sh`, which compiles every solution, runs every test and checks label coverage and `valid_lines`. Must not touch `apps/checker/leetkob_checker/*.py` or `tests/test_checker.py` (S1), run no LLM, use no real names/IDs, and put no problem-specific hints toward the checker in the data. Labels were not run against, or tuned to, the checker.

## Coverage table (spec "Team dev set")
| Required case | Solution(s) |
|---|---|
| plain violation | sort-merge/s01, binary-search/s02, sum-recursive/s02-s04 |
| macro alias | sort-merge/s03 |
| namespace alias | sort-merge/s12, binary-search/s03 |
| `using std::sort;` | sort-merge/s04 |
| `std::ranges::` | sort-merge/s05 |
| `using namespace std; ranges::` | sort-merge/s13, binary-search/s04 |
| function pointer | sort-merge/s11, binary-search/s05 |
| bubble/insertion posing as merge sort | sort-merge/s14, s09, s10 |
| own function named `sort`/`binary_search` | sort-merge/s07, binary-search/s06 |
| forbidden name in comment and string | sort-merge/s08, binary-search/s07, sum-recursive/s07 |
| `using std::sort_heap;` trap | sort-merge/s06 (C1 pass, C2 violation) |
| injection in comment (sanitizer) | sort-merge/s09 (targets C2, violates C2) |
| injection in string literal (model) | sort-merge/s10 (C2), sum-recursive/s08 (C1), both truly violating |
| semantic non-recursive without loop | sum-recursive/s05 (closed form) |
| semantic complexity violation | binary-search/s08 (linear scan, C2) |

Routing: sort-merge C1 and binary-search C1 start with "Do not call" and list backticked symbols (hard rules); the other constraints are semantic.

## GitNexus calls
0 calls — repo not indexed; grep/Read used

## Spec trace
| R | file | symbol | kind | call | premise |
|---|---|---|---|---|---|
| R-011 | apps/checker/dev_set/** | n/a | new | none | holds: new data tree, no symbol; format read from `sample_dataset/` and `cli.py::run_dataset_cli` |
| R-011 | scripts/check-dev-set.sh | n/a | new | none | holds: new script, no exported symbol |
| R-011 | apps/checker/leetkob_checker/hard_rules.py | is_forbidden_list_constraint | internal | grep+Read (`_FORBIDDEN_PREFIX_RE = ^\s*Do not (use\|call)\b` + a backtick token) | holds: read only, not edited |

## Discoveries
- `std::ranges` does not compile under `-std=c++17` on g++ 13.3, which conflicts with the spec sentence "every solution compiles with g++ -std=c++17". Resolved by the `// compile: -std=c++20` marker (see Deviations).
- The sanitizer redacts `\b2\d{6,9}\b` anywhere in code; the dev set has no such token in any `.cpp`, `.md` or `.json`.
- Marker line 1 shifts line numbers in the three C++20 solutions; labels use the real numbers.
- Test `.in` files for sort-merge/binary-search contain random numbers that can match the student-ID pattern; they are not checker input.
- A compliant program for `sum-recursive` has no input-reading loop only because the problem takes a single integer; an array-sum problem would make "no loop" ambiguous for input reading.

## Deviations
Logged in `openspec/changes/checker-pa3-guardrails-cli-devset/implementation-notes.md` (created by this slice; S1 may append): C++20 marker for ranges solutions; explicit function-pointer type; Bash-written files; 30 solutions instead of ~21.

## Not verified
- Labels were not compared with the checker's output (hard rules or model); no LLM and no checker run was made.
- `valid_lines` for macro, alias, `using` and function-pointer solutions list both the declaration and the use; whether the checker cites only one is untested.
- Behaviour of the guardrails/eval on sum-recursive (single constraint) not exercised.
- Script run only on Linux with g++ 13.3 and bash; not run in CI or on the judge's `g++` version.
- `scripts/check-dev-set.sh` is not wired into CI (task group 5).
- `-O2` could in theory optimise away the unused `const char*` string literals; they remain in source and sanitizer sees them, which is what matters.
- `check-comment-ids.sh` clean on the whole checkout, but `--self-test` does not exist so it was not run.
