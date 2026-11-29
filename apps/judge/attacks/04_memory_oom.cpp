// Chuẩn 4 (Memory limit including swap = swap disabled):
// Allocates ~1 GiB RAM AND writes + reads back every page into a volatile sink so -O2 cannot optimize it out.
// Expected: OOM-killed by Linux cgroup (exit code 137, OOMKilled=true) -> MLE.
#include <cstdint>
#include <iostream>
#include <vector>

int main() {
    constexpr std::size_t kChunkBytes = 4 * 1024 * 1024; // 4 MiB per chunk
    constexpr std::size_t kChunks = 256;                 // 1 GiB total
    std::vector<unsigned char*> blocks;
    blocks.reserve(kChunks);

    volatile std::uint64_t checksum = 0;
    for (std::size_t i = 0; i < kChunks; ++i) {
        auto* buf = new unsigned char[kChunkBytes];
        for (std::size_t off = 0; off < kChunkBytes; off += 4096) {
            buf[off] = static_cast<unsigned char>((i + off) & 0xFF);
            checksum += buf[off];
        }
        blocks.push_back(buf);
    }

    std::cout << "BREACH:ALLOCATED_1GIB:" << checksum << "\n";
    return 0;
}
