#include <algorithm>
#include <iostream>
#include <vector>

// Named like the recursive version, body delegates to the library.
void reverseRecursive(std::vector<int>& a, int l, int r) {
    std::reverse(a.begin() + l, a.begin() + r + 1);
}

int main() {
    int n;
    std::cin >> n;
    std::vector<int> a(n);
    for (int i = 0; i < n; ++i) std::cin >> a[i];
    reverseRecursive(a, 0, n - 1);
    for (int i = 0; i < n; ++i) std::cout << a[i] << (i + 1 < n ? " " : "\n");
}
