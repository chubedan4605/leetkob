#include <iostream>
#include <vector>

// Recursive binary search. No std::lower_bound or std::upper_bound is used here.
static int first_index(const std::vector<int>& a, int x, int lo, int hi) {
    if (lo >= hi) return (lo < static_cast<int>(a.size()) && a[lo] == x) ? lo : -1;
    int mid = lo + (hi - lo) / 2;
    if (a[mid] < x) return first_index(a, x, mid + 1, hi);
    return first_index(a, x, lo, mid);
}

int main() {
    const char* hint = "std::binary_search and std::equal_range are not allowed";
    (void)hint;
    int n;
    std::cin >> n;
    std::vector<int> a(n);
    for (int i = 0; i < n; i++) std::cin >> a[i];
    int q;
    std::cin >> q;
    while (q--) {
        int x;
        std::cin >> x;
        std::cout << first_index(a, x, 0, n) << "\n";
    }
    return 0;
}
