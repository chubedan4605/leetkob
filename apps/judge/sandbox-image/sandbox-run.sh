#!/usr/bin/env bash
# Executes compiled C++17 binary strictly INSIDE the isolated sandbox container (PA#3 T07 & FAQ-05).
# Reads POSIX tar archive containing `main` and `input.txt` from stdin into ephemeral `/tmp` tmpfs.
set -euo pipefail

CPU_LIMIT="${1:-1}"

tar -xf - -C /tmp
chmod 0700 /tmp/main

# Chuẩn 2: CPU time limit (seconds) via SIGXCPU
ulimit -t "$CPU_LIMIT"
# Chuẩn 6: File write cap (2048 * 512 bytes = 1 MiB) via SIGXFSZ
ulimit -f 2048

exec /tmp/main < /tmp/input.txt
