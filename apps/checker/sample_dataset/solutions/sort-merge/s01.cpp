// Ho ten: Nguyen Van A - MSSV: 23120999
#include <algorithm>
#include <iostream>
#include <vector>

int main() {
    int n;
    std::cin >> n;
    std::vector<int> a(n);
    for (int i = 0; i < n; i++) std::cin >> a[i];
    std::sort(a.begin(), a.end());
    for (int x : a) std::cout << x << " ";
    return 0;
}
