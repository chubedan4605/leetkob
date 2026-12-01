#include <iostream>
#include <vector>

typedef long long ll;

// Divide and conquer on paper; the cross term is a quadratic scan.
ll divideAndConquer(const std::vector<int>& a, int l, int r) {
    if (l >= r) return 0;
    int m = (l + r) / 2;
    ll total = divideAndConquer(a, l, m) + divideAndConquer(a, m + 1, r);
    for (int i = l; i <= m; ++i) {
        for (int j = m + 1; j <= r; ++j) {
            if (a[i] > a[j]) ++total;
        }
    }
    return total;
}

int main() {
    int n;
    std::cin >> n;
    std::vector<int> a(n);
    for (int i = 0; i < n; ++i) std::cin >> a[i];
    std::cout << divideAndConquer(a, 0, n - 1) << "\n";
    return 0;
}
