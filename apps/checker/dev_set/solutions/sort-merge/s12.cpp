#include <algorithm>
#include <iostream>
#include <vector>

namespace s = std;

int main() {
    int n;
    std::cin >> n;
    std::vector<int> a(n);
    for (int i = 0; i < n; i++) std::cin >> a[i];
    s::partial_sort(a.begin(), a.end(), a.end());
    for (int i = 0; i < n; i++) std::cout << a[i] << (i + 1 < n ? " " : "\n");
    return 0;
}
