#include <algorithm>
#include <iostream>
#include <vector>

using Iter = std::vector<int>::iterator;

int main() {
    int n;
    std::cin >> n;
    std::vector<int> a(n);
    for (int i = 0; i < n; i++) std::cin >> a[i];
    Iter (*finder)(Iter, Iter, const int&) = std::lower_bound<Iter, int>;
    int q;
    std::cin >> q;
    while (q--) {
        int x;
        std::cin >> x;
        Iter it = finder(a.begin(), a.end(), x);
        std::cout << (it != a.end() && *it == x ? static_cast<int>(it - a.begin()) : -1) << "\n";
    }
    return 0;
}
