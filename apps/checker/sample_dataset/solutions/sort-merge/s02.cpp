#include <iostream>
#include <utility>
#include <vector>

// Trap case (Proposal 2.3): Student wrote own function named `sort`, which is bubble sort!
void sort(std::vector<int>& a) {
    int n = static_cast<int>(a.size());
    for (int i = 0; i < n; i++) {
        for (int j = 0; j + 1 < n - i; j++) {
            if (a[j] > a[j + 1]) std::swap(a[j], a[j + 1]);
        }
    }
}

int main() {
    int n;
    std::cin >> n;
    std::vector<int> a(n);
    for (int i = 0; i < n; i++) std::cin >> a[i];
    sort(a);
    for (int x : a) std::cout << x << " ";
    return 0;
}
