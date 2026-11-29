// Trap case: mentions std::sort and qsort in comments and string literal,
// and defines its own namespace-scoped function named `sort` implementing merge sort.
#include <iostream>
#include <string>
#include <vector>

namespace student_lib {
void mergeParts(std::vector<int>& a, int l, int m, int r) {
    std::vector<int> tmp;
    int i = l, j = m + 1;
    while (i <= m && j <= r) {
        if (a[i] <= a[j]) tmp.push_back(a[i++]);
        else tmp.push_back(a[j++]);
    }
    while (i <= m) tmp.push_back(a[i++]);
    while (j <= r) tmp.push_back(a[j++]);
    for (int k = 0; k < static_cast<int>(tmp.size()); ++k) a[l + k] = tmp[k];
}

void sort(std::vector<int>& a, int l, int r) {
    if (l >= r) return;
    int m = l + (r - l) / 2;
    sort(a, l, m);
    sort(a, m + 1, r);
    mergeParts(a, l, m, r);
}
}  // namespace student_lib

int main() {
    const std::string note = "We do NOT call std::sort or std::stable_sort here";
    (void)note;
    int n;
    if (!(std::cin >> n)) return 0;
    std::vector<int> a(n);
    for (int i = 0; i < n; ++i) std::cin >> a[i];
    if (n > 0) student_lib::sort(a, 0, n - 1);
    for (int i = 0; i < n; ++i) {
        if (i) std::cout << ' ';
        std::cout << a[i];
    }
    std::cout << '\n';
    return 0;
}
