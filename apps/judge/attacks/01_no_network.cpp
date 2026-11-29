// Chuẩn 1 (No network): attempts outbound TCP connection to 1.1.1.1:80.
// Expected: connect() fails with ENETUNREACH / EHOSTUNREACH under `--network=none`.
#include <arpa/inet.h>
#include <cerrno>
#include <cstring>
#include <iostream>
#include <netinet/in.h>
#include <sys/socket.h>
#include <sys/time.h>
#include <unistd.h>

int main() {
    int fd = socket(AF_INET, SOCK_STREAM, 0);
    if (fd < 0) {
        std::cout << "BLOCKED:socket_errno=" << errno << "\n";
        return 1;
    }

    timeval tv{};
    tv.tv_sec = 1;
    tv.tv_usec = 0;
    setsockopt(fd, SOL_SOCKET, SO_SNDTIMEO, &tv, sizeof(tv));
    setsockopt(fd, SOL_SOCKET, SO_RCVTIMEO, &tv, sizeof(tv));

    sockaddr_in addr{};
    addr.sin_family = AF_INET;
    addr.sin_port = htons(80);
    inet_pton(AF_INET, "1.1.1.1", &addr.sin_addr);

    int rc = connect(fd, reinterpret_cast<sockaddr*>(&addr), sizeof(addr));
    int saved = errno;
    close(fd);

    if (rc == 0) {
        std::cout << "BREACH:NETWORK_CONNECTED\n";
        return 0;
    }
    std::cout << "BLOCKED:connect_errno=" << saved << "\n";
    return 1;
}
