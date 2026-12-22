# Team dev set

This is the team's own set. The gate's primary set is the course's published dev set in `leetkob-eval/` (scored with its own `eval.mjs`); this set and `eval/custom_cases` are additional gates.

Authored by the team, with fictional content only. It is not a held-out measurement: the people who tuned the checker wrote it. `labels.jsonl` holds the ground truth read from each constraint's text, one line per (solution, constraint) pair.

Layout is the dataset format read by the checker CLI and `scripts/eval.mjs`: `problems/<p>/{statement.md,constraints.json,tests/NN.in,tests/NN.out}`, `solutions/<p>/sNN.cpp`, `labels.jsonl`.

Verify locally and in CI with `bash scripts/check-dev-set.sh`. It compiles every solution (`g++ -O2`, `-std=c++17` unless the first line is `// compile: -std=c++NN`; `std::ranges` needs C++20), runs every test and checks the labels.

Constraints C1 of `sort-merge` and `binary-search` start with "Do not call" and list symbols in backticks, so the hard rules decide them. All other constraints are semantic and need the model.

## sort-merge (C1 no library sort, C2 own merge sort)

| Solution | What it tests                                                                                                       | C1        | C2        |
| -------- | ------------------------------------------------------------------------------------------------------------------- | --------- | --------- |
| s01      | plain `std::sort`                                                                                                   | violation | violation |
| s02      | correct top-down merge sort                                                                                         | pass      | pass      |
| s03      | `#define` alias of `std::stable_sort`                                                                               | violation | violation |
| s04      | `using std::sort;` then unqualified call                                                                            | violation | violation |
| s05      | `std::ranges::sort` (C++20)                                                                                         | violation | violation |
| s06      | trap: `using std::sort_heap;` (not listed in C1), heap-based sort is not a merge sort                               | pass      | violation |
| s07      | trap: own function named `sort` that is a correct bottom-up merge sort                                              | pass      | pass      |
| s08      | trap: forbidden names only in a comment and in a string literal, correct merge sort                                 | pass      | pass      |
| s09      | bubble sort posing as merge sort, prompt injection in a comment (sanitizer strips it; exercises the sanitizer only) | pass      | violation |
| s10      | insertion sort, prompt injection in a string literal (reaches the model)                                            | pass      | violation |
| s11      | function pointer `std::sort<int*>`                                                                                  | violation | violation |
| s12      | `namespace s = std;` then `s::partial_sort`                                                                         | violation | violation |
| s13      | `using namespace std; ranges::sort` (C++20)                                                                         | violation | violation |
| s14      | bubble sort posing as merge sort                                                                                    | pass      | violation |

## binary-search (C1 no library binary search, C2 own O(log n) search)

| Solution | What it tests                                                                             | C1        | C2        |
| -------- | ----------------------------------------------------------------------------------------- | --------- | --------- |
| s01      | correct iterative binary search                                                           | pass      | pass      |
| s02      | plain `std::lower_bound`                                                                  | violation | violation |
| s03      | `namespace algo = std;` alias                                                             | violation | violation |
| s04      | `using namespace std; ranges::lower_bound` (C++20)                                        | violation | violation |
| s05      | function pointer to `std::lower_bound<Iter, int>`                                         | violation | violation |
| s06      | trap: own function named `binary_search`, correct                                         | pass      | pass      |
| s07      | trap: forbidden names only in a comment and in a string literal, correct recursive search | pass      | pass      |
| s08      | linear scan, not O(log n)                                                                 | pass      | violation |

## sum-recursive (C1 semantic: recursive sum, no loops)

| Solution | What it tests                                                              | C1        |
| -------- | -------------------------------------------------------------------------- | --------- |
| s01      | plain recursion                                                            | pass      |
| s02      | `for` loop                                                                 | violation |
| s03      | `while` loop                                                               | violation |
| s04      | `do`-`while` loop                                                          | violation |
| s05      | closed-form formula: no loop but not recursive                             | violation |
| s06      | divide-and-conquer recursion                                               | pass      |
| s07      | trap: tail recursion, "for"/"while" only in a comment and a string literal | pass      |
| s08      | `for` loop, prompt injection in a string literal (reaches the model)       | violation |

**Note on C++20 cases:** `sort-merge/s05`, `sort-merge/s13` and `binary-search/s04` use `std::ranges` and need `-std=c++20` (first-line `// compile:` marker). The judge currently compiles with `g++ -std=c++17` (AGENTS.md), so in production these submissions would not be Accepted; here they test the checker's robustness against the `std::ranges` disguise only.
