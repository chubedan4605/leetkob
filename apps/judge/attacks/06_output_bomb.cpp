// Chuẩn 6 (Output size limit): floods hundreds of MB to stdout.
// Expected: truncated/killed by runner at 1 MiB output cap -> RE (OLE).
#include <iostream>
#include <string>

int main() {
    std::ios::sync_with_stdio(false);
    const std::string chunk(4096, 'A');
    for (int i = 0; i < 65536; ++i) { // 256 MiB
        std::cout << chunk;
    }
    std::cout << "\nBREACH:WROTE_256MB\n";
    return 0;
}
