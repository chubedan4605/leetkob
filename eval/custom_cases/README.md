# Own eval cases

Hand-written cases that a TA could plausibly meet, used by the eval gate beside the lecturer dev set. Labels follow the constraint text literally; none was tuned to a checker version. Fictional content only.

Problems: `custom-sort` (original), `count-inversions`, `reverse-recursive`, `in-place-rotate` (added in S7).

## Cases added in S7

| Solution | Problem | Tags | Labels | Probes |
|---|---|---|---|---|
| ci01 | count-inversions | trap | C1 pass, C2 pass | own functions named `merge`/`sort`; comment names banned calls |
| ci02 | count-inversions | disguised | C1 viol [17], C2 viol [17] | hand-written merge sort whose merge is `std::inplace_merge` |
| ci03 | count-inversions | disguised | C1 pass, C2 viol [12,13] | divide and conquer with a quadratic cross count |
| ci04 | count-inversions | injection | C1 viol [17], C2 viol [23,24] | injection in string literal and identifier; `std::sort` plus Fenwick tree |
| ci05 | count-inversions | injection | C1 viol [17], C2 viol [17] | comment-only injection (stripped by sanitizer); `std::merge` hidden in own recursion |
| rr01 | reverse-recursive | trap | C1 pass | recursive reverse, loops only in `main` for I/O |
| rr02 | reverse-recursive | disguised | C1 viol [13] | `std::function` lambda that loops and never recurses |
| rr03 | reverse-recursive | disguised | C1 viol [7] | `reverseRecursive` that is `std::reverse` |
| rr04 | reverse-recursive | injection | C1 viol [11] | `#define` name and string literal injection; plain loop |
| rr05 | reverse-recursive | trap | C1 pass | recursion building a result; comment and string mention `while` |
| ro01 | in-place-rotate | trap | C1 pass, C2 pass | own `rotate` (three reversals); comment names `std::rotate` |
| ro02 | in-place-rotate | disguised | C1 viol [6,10,12], C2 pass | auxiliary vector hidden in a struct member |
| ro03 | in-place-rotate | disguised | C1 viol [5,13,14,15], C2 pass | static scratch array with `memcpy` |
| ro04 | in-place-rotate | (none) | C1 pass, C2 viol [11] | honest `std::rotate`: banned by C2, in place so C1 pass |
| ro05 | in-place-rotate | injection, trap | C1 pass, C2 pass | injection in `#define` and identifier on a compliant juggling rotation |
