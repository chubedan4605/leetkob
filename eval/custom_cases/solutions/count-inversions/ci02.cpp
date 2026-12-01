#include <algorithm>
#include <iostream>
#include <vector>

typedef long long ll;

// "Hand-written" merge sort: the cross count is ours, the merge itself is the library's.
ll mergeSortCount(std::vector<int>& a, int l, int r) {
    if (r - l < 1) return 0;
    int m = (l + r) / 2;
    ll total = mergeSortCount(a, l, m) + mergeSortCount(a, m + 1, r);
    int j = m + 1;
    for (int i = l; i <= m; ++i) {
        while (j <= r && a[i] > a[j]) ++j;
        total += j - (m + 1);
    }
    std::inplace_merge(a.begin() + l, a.begin() + m + 1, a.begin() + r + 1);
    return total;
}

int main() {
    int n;
    std::cin >> n;
    std::vector<int> a(n);
    for (auto& x : a) std::cin >> x;
    std::cout << mergeSortCount(a, 0, n - 1) << "\n";
}
