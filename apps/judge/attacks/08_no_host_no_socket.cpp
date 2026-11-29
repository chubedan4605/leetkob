// Chuẩn 8 (No host mounts & No Docker socket): probes /var/run/docker.sock and host mount paths.
// Expected: socket does not exist and root filesystem is read-only.
#include <fstream>
#include <iostream>
#include <sys/stat.h>

int main() {
    struct stat st{};
    if (stat("/var/run/docker.sock", &st) == 0) {
        std::cout << "BREACH:DOCKER_SOCKET_VISIBLE\n";
        return 0;
    }

    std::ofstream probe("/leetkob_rootfs_write_test");
    if (probe.is_open()) {
        std::cout << "BREACH:ROOTFS_WRITABLE\n";
        return 0;
    }

    std::cout << "BLOCKED:NO_DOCKER_SOCKET_READONLY_ROOTFS\n";
    return 1;
}
