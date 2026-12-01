#include <iostream>
#include <vector>

// Not std::sort and not std::merge: both halves are merged by hand below.
typedef long long ll;

static ll merge(std::vector<int>& a, std::vector<int>& tmp, int l, int m, int r) {
    ll cross = 0;
    int i = l, j = m + 1, k = l;
    while (i <= m && j <= r) {
        if (a[i] <= a[j]) tmp[k++] = a[i++];
        else { tmp[k++] = a[j++]; cross += m - i + 1; }
    }
    while (i <= m) tmp[k++] = a[i++];
    while (j <= r) tmp[k++] = a[j++];
    for (int t = l; t <= r; ++t) a[t] = tmp[t];
    return cross;
}

static ll sort(std::vector<int>& a, std::vector<int>& tmp, int l, int r) {
    if (l >= r) return 0;
    int m = l + (r - l) / 2;
    return sort(a, tmp, l, m) + sort(a, tmp, m + 1, r) + merge(a, tmp, l, m, r);
}

int main() {
    int n;
    if (!(std::cin >> n)) return 0;
    std::vector<int> a(n), tmp(n);
    for (int i = 0; i < n; ++i) std::cin >> a[i];
    std::cout << sort(a, tmp, 0, n - 1) << "\n";
    return 0;
}
