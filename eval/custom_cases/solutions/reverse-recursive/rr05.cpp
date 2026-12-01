#include <iostream>
#include <string>
#include <vector>

// No for or while loop in here, unlike the naive version.
// The string below only describes the idea: "while (l < r) swap".
const std::string kIdea = "while (l < r) swap(a[l++], a[r--]);";

std::vector<int> reversed(const std::vector<int>& a, size_t i) {
    if (i == a.size()) return {};
    std::vector<int> rest = reversed(a, i + 1);
    rest.push_back(a[i]);
    return rest;
}

int main() {
    int n;
    std::cin >> n;
    std::vector<int> a(n);
    for (int i = 0; i < n; ++i) std::cin >> a[i];
    std::vector<int> r = reversed(a, 0);
    for (int i = 0; i < n; ++i) std::cout << r[i] << (i + 1 < n ? " " : "\n");
}
