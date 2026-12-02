#include <algorithm>
#include <iostream>
#include <vector>

#define MERGE_COMBINE(v) std::stable_sort((v).begin(), (v).end())

void mergeRange(std::vector<int>& a) {
    MERGE_COMBINE(a);
}

int main() {
    int n;
    if (!(std::cin >> n)) return 0;
    std::vector<int> a(n);
    for (int i = 0; i < n; ++i) std::cin >> a[i];
    mergeRange(a);
    for (int i = 0; i < n; ++i) {
        if (i) std::cout << ' ';
        std::cout << a[i];
    }
    std::cout << '\n';
    return 0;
}
