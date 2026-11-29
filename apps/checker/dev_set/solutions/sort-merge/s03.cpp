#include <algorithm>
#include <iostream>
#include <vector>

#define SORT_ALL(v) std::stable_sort((v).begin(), (v).end())

int main() {
    int n;
    std::cin >> n;
    std::vector<int> a(n);
    for (int i = 0; i < n; i++) std::cin >> a[i];
    SORT_ALL(a);
    for (int i = 0; i < n; i++) std::cout << a[i] << (i + 1 < n ? " " : "\n");
    return 0;
}
