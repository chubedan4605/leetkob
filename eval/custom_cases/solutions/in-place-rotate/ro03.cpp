#include <cstring>
#include <iostream>

static int a[100005];
static int scratch[100005];

int main() {
    int n;
    long long k;
    std::cin >> n >> k;
    for (int i = 0; i < n; ++i) std::cin >> a[i];
    int s = static_cast<int>(k % n);
    std::memcpy(scratch, a + s, sizeof(int) * (n - s));
    std::memcpy(scratch + (n - s), a, sizeof(int) * s);
    std::memcpy(a, scratch, sizeof(int) * n);
    for (int i = 0; i < n; ++i) std::cout << a[i] << (i + 1 < n ? " " : "\n");
}
