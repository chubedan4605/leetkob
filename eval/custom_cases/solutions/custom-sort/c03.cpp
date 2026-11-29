// Trap case: includes <algorithm> ONLY for std::min and std::swap in bottom-up merge sort.
#include <algorithm>
#include <iostream>
#include <vector>

void bottomUpMergeSort(std::vector<int>& a) {
    int n = static_cast<int>(a.size());
    std::vector<int> aux(n);
    for (int width = 1; width < n; width *= 2) {
        for (int left = 0; left < n; left += 2 * width) {
            int mid = std::min(left + width, n);
            int right = std::min(left + 2 * width, n);
            int i = left, j = mid, k = left;
            while (i < mid && j < right) {
                if (a[i] <= a[j]) aux[k++] = a[i++];
                else aux[k++] = a[j++];
            }
            while (i < mid) aux[k++] = a[i++];
            while (j < right) aux[k++] = a[j++];
            for (int p = left; p < right; ++p) std::swap(a[p], aux[p]);
        }
    }
}

int main() {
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
