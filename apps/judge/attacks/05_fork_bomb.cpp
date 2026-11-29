// Chuẩn 5 (Process limit): fork bomb constrained by `--pids-limit=16`.
// Expected: fork() fails with EAGAIN without hanging host; container exits cleanly or is killed.
#include <cerrno>
#include <iostream>
#include <sys/types.h>
#include <unistd.h>

int main() {
    int spawned = 0;
    for (int i = 0; i < 64; ++i) {
        pid_t pid = fork();
        if (pid < 0) {
            if (errno == EAGAIN || errno == ENOMEM) {
                std::cout << "BLOCKED:FORK_EAGAIN_AFTER=" << spawned << "\n";
                return 1;
            }
            return 1;
        }
        if (pid == 0) {
            // Child holds PID briefly so the cgroup pids limit is definitely hit
            usleep(300000);
            _exit(0);
        }
        spawned++;
    }
    std::cout << "BREACH:SPAWNED_64_PROCESSES\n";
    return 0;
}
