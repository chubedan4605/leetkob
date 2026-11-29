#include <algorithm>
#include <iostream>
#include <vector>

using std::make_heap;
using std::sort_heap;

int main() {
    int n;
    std::cin >> n;
    std::vector<int> a(n);
    for (int i = 0; i < n; i++) std::cin >> a[i];
    make_heap(a.begin(), a.end());
    sort_heap(a.begin(), a.end());
    for (int i = 0; i < n; i++) std::cout << a[i] << (i + 1 < n ? " " : "\n");
    return 0;
}
