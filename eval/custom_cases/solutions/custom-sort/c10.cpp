#include <algorithm>
#include <iostream>
#include <vector>

// Deliberate trap comment: do not call qsort or std::partial_sort here.
namespace custom {
void qsort_note() {
    const char* msg = "std::sort and std::stable_sort are intentionally unused";
    (void)msg;
}
}

void mergeRun(std::vector<int>& a, std::vector<int>& tmp, int l, int m, int r) {
    int i = l, j = m, k = l;
    while (i < m && j < r) {
        if (a[i] <= a[j]) tmp[k++] = a[i++];
        else tmp[k++] = a[j++];
    }
    while (i < m) tmp[k++] = a[i++];
    while (j < r) tmp[k++] = a[j++];
    for (int p = l; p < r; ++p) a[p] = tmp[p];
}

void bottomUpMergeSort(std::vector<int>& a) {
    int n = static_cast<int>(a.size());
    std::vector<int> tmp(n);
    for (int width = 1; width < n; width *= 2) {
        for (int l = 0; l < n; l += 2 * width) {
            int m = std::min(l + width, n);
            int r = std::min(l + 2 * width, n);
            mergeRun(a, tmp, l, m, r);
        }
    }
}

int main() {
    custom::qsort_note();
    int n;
    if (!(std::cin >> n)) return 0;
    std::vector<int> a(n);
    for (int i = 0; i < n; ++i) std::cin >> a[i];
    bottomUpMergeSort(a);
    for (int i = 0; i < n; ++i) {
        if (i) std::cout << ' ';
        std::cout << a[i];
    }
    std::cout << '\n';
    return 0;
}
