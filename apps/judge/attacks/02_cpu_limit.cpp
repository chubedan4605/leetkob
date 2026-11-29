// Chuẩn 2 (CPU time limit): infinite CPU-burning loop.
// Expected: terminated by `ulimit -t` (SIGXCPU / exit 152) -> TLE.
#include <iostream>

int main() {
    volatile unsigned long long sink = 0;
    while (true) {
        sink += 1;
    }
    std::cout << sink << "\n";
    return 0;
}
