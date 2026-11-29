#include <iostream>

// Tail-recursive sum: no for loop, no while loop, no do-while loop.
long long accumulate_sum(long long n, long long acc) {
    return n == 0 ? acc : accumulate_sum(n - 1, acc + n);
}

int main() {
    const char* rule = "a for or while loop is not allowed";
    (void)rule;
    long long n;
    std::cin >> n;
    std::cout << accumulate_sum(n, 0) << "\n";
    return 0;
}
