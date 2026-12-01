# Count Inversions

Given an array of $n$ integers ($1 \le n \le 10^5$), print the number of pairs $i < j$ with $a_i > a_j$.

## Requirements

- Do not call `std::sort`, `std::stable_sort`, `std::inplace_merge`, `std::merge`.
- Use a merge-sort based $O(n \log n)$ algorithm in which you write the merge step yourself.
