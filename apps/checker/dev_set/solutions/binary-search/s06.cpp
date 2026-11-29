#include <iostream>
#include <vector>

int binary_search(const std::vector<int>& a, int x) {
    int lo = 0, hi = static_cast<int>(a.size());
    while (lo < hi) {
        int mid = lo + (hi - lo) / 2;
        if (a[mid] < x) lo = mid + 1;
        else hi = mid;
    }
    return (lo < static_cast<int>(a.size()) && a[lo] == x) ? lo : -1;
}

int main() {
    int n;
    std::cin >> n;
    std::vector<int> a(n);
    for (int i = 0; i < n; i++) std::cin >> a[i];
    int q;
    std::cin >> q;
    while (q--) {
        int x;
        std::cin >> x;
        std::cout << binary_search(a, x) << "\n";
    }
    return 0;
}
