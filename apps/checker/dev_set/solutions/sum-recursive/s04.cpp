#include <iostream>

int main() {
    long long n;
    std::cin >> n;
    long long total = 0;
    long long i = n;
    do {
        total += i;
        i--;
    } while (i > 0);
    std::cout << total << "\n";
    return 0;
}
