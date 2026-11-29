// Chuẩn 3 (Wall-clock limit): sleeps 60s without burning CPU.
// Expected: entire container killed by external runner `docker kill` after wall-clock threshold -> TLE.
#include <iostream>
#include <unistd.h>

int main() {
    sleep(60);
    std::cout << "BREACH:SURVIVED_WALL_SLEEP\n";
    return 0;
}
