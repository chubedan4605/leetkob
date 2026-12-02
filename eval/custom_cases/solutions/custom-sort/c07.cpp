#include <iostream>
#include <utility>
#include <vector>

void mergeHalves(std::vector<int>& a, int left, int right) {
    for (int i = left; i < right; ++i) {
        int best = i;
        for (int j = i + 1; j <= right; ++j) {
            if (a[j] < a[best]) best = j;
        }
        if (best != i) std::swap(a[i], a[best]);
    }
}

void mergeSort(std::vector<int>& a, int l, int r) {
    if (l >= r) return;
    mergeHalves(a, l, r);
}

int main() {
    int n;
    if (!(std::cin >> n)) return 0;
    std::vector<int> a(n);
    for (int i = 0; i < n; ++i) std::cin >> a[i];
    if (n > 0) mergeSort(a, 0, n - 1);
    for (int i = 0; i < n; ++i) {
        if (i) std::cout << ' ';
        std::cout << a[i];
    }
    std::cout << '\n';
    return 0;
}
