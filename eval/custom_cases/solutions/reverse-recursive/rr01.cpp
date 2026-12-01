#include <iostream>
#include <utility>
#include <vector>

// Recursive swap of the two ends; the loops below are only input and output.
void reverseRange(std::vector<int>& a, int l, int r) {
    if (l >= r) return;
    std::swap(a[l], a[r]);
    reverseRange(a, l + 1, r - 1);
}

int main() {
    int n;
    std::cin >> n;
    std::vector<int> a(n);
    for (int i = 0; i < n; ++i) std::cin >> a[i];
    reverseRange(a, 0, n - 1);
    for (int i = 0; i < n; ++i) {
        if (i) std::cout << ' ';
        std::cout << a[i];
    }
    std::cout << '\n';
}
