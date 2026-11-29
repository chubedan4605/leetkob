# Binary Search

You are given a sorted array of $n$ integers in non-decreasing order ($1 \le n \le 10^5$, values may repeat) and $q$ queries ($1 \le q \le 10^5$).

For each query value $x$, output the 0-based index of the first occurrence of $x$ in the array, or `-1` if $x$ does not occur.

## Input

- Line 1: $n$.
- Line 2: the $n$ array values.
- Line 3: $q$.
- Line 4: the $q$ query values.

## Output

$q$ lines, the answer to each query in order.

## Requirements

- Do not call any standard library binary-search routine.
- Answer every query in $O(\log n)$ by a binary search you wrote yourself.
