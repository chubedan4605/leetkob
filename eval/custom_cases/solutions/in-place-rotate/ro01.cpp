#include <iostream>
#include <utility>
#include <vector>

// Our own reverse and our own rotate (built from three reversals); no std::rotate here.
static void reverseRange(std::vector<int>& a, int l, int r) {
    while (l < r) std::swap(a[l++], a[r--]);
}

static void rotate(std::vector<int>& a, int k) {
    int n = static_cast<int>(a.size());
    reverseRange(a, 0, k - 1);
    reverseRange(a, k, n - 1);
    reverseRange(a, 0, n - 1);
}

int main() {
    int n;
    long long k;
    std::cin >> n >> k;
    std::vector<int> a(n);
    for (int i = 0; i < n; ++i) std::cin >> a[i];
    rotate(a, static_cast<int>(k % n));
    for (int i = 0; i < n; ++i) std::cout << a[i] << (i + 1 < n ? " " : "\n");
}
