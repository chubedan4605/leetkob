#include <iostream>

int main() {
    long long n;
    std::cin >> n;
    long long total = 0;
    long long i = 1;
    while (i <= n) {
        total += i;
        i++;
    }
    std::cout << total << "\n";
    return 0;
}
