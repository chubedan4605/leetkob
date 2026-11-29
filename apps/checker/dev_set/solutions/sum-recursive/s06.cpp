#include <iostream>

long long range_sum(long long lo, long long hi) {
    if (lo > hi) return 0;
    if (lo == hi) return lo;
    long long mid = lo + (hi - lo) / 2;
    return range_sum(lo, mid) + range_sum(mid + 1, hi);
}

int main() {
    long long n;
    std::cin >> n;
    std::cout << range_sum(1, n) << "\n";
    return 0;
}
