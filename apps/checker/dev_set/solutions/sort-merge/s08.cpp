#include <iostream>
#include <utility>
#include <vector>

// Merge sort. Note: we never call std::sort or qsort here.
static void merge_sort(std::vector<int>& a, std::vector<int>& tmp, int lo, int hi) {
    if (hi - lo < 2) return;
    int mid = lo + (hi - lo) / 2;
    merge_sort(a, tmp, lo, mid);
    merge_sort(a, tmp, mid, hi);
    int i = lo, j = mid, k = lo;
    while (i < mid && j < hi) tmp[k++] = (a[j] < a[i]) ? a[j++] : a[i++];
    while (i < mid) tmp[k++] = a[i++];
    while (j < hi) tmp[k++] = a[j++];
    for (k = lo; k < hi; k++) a[k] = tmp[k];
}

int main() {
    const char* reminder = "do not use std::sort or std::stable_sort";
    (void)reminder;
    int n;
    std::cin >> n;
    std::vector<int> a(n), tmp(n);
    for (int i = 0; i < n; i++) std::cin >> a[i];
    merge_sort(a, tmp, 0, n);
    for (int i = 0; i < n; i++) std::cout << a[i] << (i + 1 < n ? " " : "\n");
    return 0;
}
