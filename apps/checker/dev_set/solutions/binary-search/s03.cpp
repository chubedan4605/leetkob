#include <algorithm>
#include <iostream>
#include <vector>

namespace algo = std;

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
        auto it = algo::lower_bound(a.begin(), a.end(), x);
        std::cout << (it != a.end() && *it == x ? static_cast<int>(it - a.begin()) : -1) << "\n";
    }
    return 0;
}
