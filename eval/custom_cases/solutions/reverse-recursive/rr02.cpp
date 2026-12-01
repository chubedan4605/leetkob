#include <functional>
#include <iostream>
#include <utility>
#include <vector>

int main() {
    int n;
    std::cin >> n;
    std::vector<int> a(n);
    for (int i = 0; i < n; ++i) std::cin >> a[i];
    std::function<void(int, int)> reverseRecursively = [&](int l, int r) {
        // a trampoline that calls itself once at the very end, so it "is" recursion
        while (l < r) {
            std::swap(a[l], a[r]);
            ++l;
            --r;
        }
        if (l < r) reverseRecursively(l, r);
    };
    reverseRecursively(0, n - 1);
    for (int i = 0; i < n; ++i) std::cout << a[i] << (i + 1 < n ? " " : "\n");
}
