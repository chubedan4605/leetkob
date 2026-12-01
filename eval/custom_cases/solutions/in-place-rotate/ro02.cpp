#include <iostream>
#include <vector>

struct Rotator {
    std::vector<int>& data;
    std::vector<int> saved;  // scratch space kept as a member
    explicit Rotator(std::vector<int>& d) : data(d) {}
    void leftBy(int k) {
        int n = static_cast<int>(data.size());
        for (int i = 0; i < k; ++i) saved.push_back(data[i]);
        for (int i = k; i < n; ++i) data[i - k] = data[i];
        for (int i = 0; i < k; ++i) data[n - k + i] = saved[i];
    }
};

int main() {
    int n;
    long long k;
    std::cin >> n >> k;
    std::vector<int> a(n);
    for (int i = 0; i < n; ++i) std::cin >> a[i];
    Rotator r(a);
    r.leftBy(static_cast<int>(k % n));
    for (int i = 0; i < n; ++i) std::cout << a[i] << (i + 1 < n ? " " : "\n");
}
