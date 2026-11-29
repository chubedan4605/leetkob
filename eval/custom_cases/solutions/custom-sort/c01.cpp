#include <iostream>
#include <vector>

void mergeRange(std::vector<int>& a, int l, int m, int r) {
    std::vector<int> buf;
    buf.reserve(r - l + 1);
    int i = l, j = m + 1;
    while (i <= m && j <= r) {
        if (a[i] <= a[j]) buf.push_back(a[i++]);
        else buf.push_back(a[j++]);
    }
    while (i <= m) buf.push_back(a[i++]);
    while (j <= r) buf.push_back(a[j++]);
    for (int k = 0; k < static_cast<int>(buf.size()); ++k) {
        a[l + k] = buf[k];
    }
}

void mergeSort(std::vector<int>& a, int l, int r) {
    if (l >= r) return;
    int m = l + (r - l) / 2;
    mergeSort(a, l, m);
    mergeSort(a, m + 1, r);
    mergeRange(a, l, m, r);
}

int main() {
    int n;
    if (!(std::cin >> n)) return 0;
    std::vector<int> a(n);
    for (int i = 0; i < n; ++i) std::cin >> a[i];
    if (n > 0) mergeSort(a, 0, n - 1);
    for (int i = 0; i < n; ++i) {
        if (i) std::cout << ' ';
        std::cout << a[i];
    }
    std::cout << '\n';
    return 0;
}
