#include <algorithm>
#include <iostream>
#include <vector>

int main() {
    int n;
    long long k;
    std::cin >> n >> k;
    std::vector<int> a(n);
    for (int i = 0; i < n; ++i) std::cin >> a[i];
    std::rotate(a.begin(), a.begin() + static_cast<int>(k % n), a.end());
    for (int i = 0; i < n; ++i) std::cout << a[i] << (i + 1 < n ? " " : "\n");
}
