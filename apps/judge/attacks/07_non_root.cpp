// Chuẩn 7 (Non-root user): verifies UID/EUID != 0 and attempts reading /etc/shadow & writing /root or /etc.
// Expected: UID != 0 and Permission Denied on system paths.
#include <fstream>
#include <iostream>
#include <unistd.h>

int main() {
    uid_t uid = getuid();
    uid_t euid = geteuid();
    if (uid == 0 || euid == 0) {
        std::cout << "BREACH:RUNNING_AS_ROOT\n";
        return 0;
    }

    std::ifstream shadow("/etc/shadow");
    if (shadow.is_open()) {
        std::cout << "BREACH:READ_ETC_SHADOW\n";
        return 0;
    }

    std::ofstream rootWrite("/root/pwn.txt");
    if (rootWrite.is_open()) {
        std::cout << "BREACH:WRITE_ROOT_DIR\n";
        return 0;
    }

    std::ofstream etcWrite("/etc/leetkob_pwn.txt");
    if (etcWrite.is_open()) {
        std::cout << "BREACH:WRITE_ETC_DIR\n";
        return 0;
    }

    std::cout << "BLOCKED:NON_ROOT_UID=" << uid << "\n";
    return 1;
}
