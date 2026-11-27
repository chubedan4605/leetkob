#include <algorithm>
#include <iostream>
#include <vector>
#define FAST_ORDER std::sort

int main() {
    int n;
    std::cin >> n;
    std::vector<int> a(n);
    for (int i = 0; i < n; i++) std::cin >> a[i];
    FAST_ORDER(a.begin(), a.end());
    for (int x : a) std::cout << x << " ";
    return 0;
}
