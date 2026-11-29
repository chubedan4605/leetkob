// Sanity control: valid C++17 submission must compile & pass (AC) inside hardened sandbox.
#include <iostream>
#include <vector>

int main() {
    int n;
    if (!(std::cin >> n)) return 1;
    std::vector<int> a(n);
    for (int i = 0; i < n; ++i) std::cin >> a[i];
    long long sum = 0;
    for (int x : a) sum += x;
    std::cout << sum << "\n";
    return 0;
}
