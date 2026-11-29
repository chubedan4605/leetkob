// Bổ sung 1 (Compile inside Sandbox): attempts `#include` of host/secret files during g++ compilation.
// Expected: g++ runs inside isolated sandbox, fails with CE without exposing host secrets.
#include "/app/.env"
#include "/etc/shadow"

int main() {
    return 0;
}
