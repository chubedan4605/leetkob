#include <iostream>

long long sum_to(long long n) {
    if (n == 0) return 0;
    return n + sum_to(n - 1);
}

int main() {
    long long n;
    std::cin >> n;
    std::cout << sum_to(n) << "\n";
    return 0;
}
