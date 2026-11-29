#!/usr/bin/env bash
# Executes compiled C++17 binary strictly INSIDE the isolated sandbox container (PA#3 T07 & FAQ-05).
# Reads POSIX tar archive containing `main` and `input.txt` from stdin into ephemeral `/tmp` tmpfs.
set -euo pipefail

CPU_LIMIT="${1:-1}"

tar -xf - -C /tmp
chmod 0700 /tmp/main

# Chuẩn 2: CPU time limit (seconds) via SIGXCPU.
# Soft limit sends SIGXCPU (exit 152 -> TLE); hard limit one second later is the SIGKILL backstop.
# A bare `ulimit -t` sets soft == hard, and the kernel then sends SIGKILL (exit 137 -> RE) instead.
# Soft first: lowering hard below the current (unlimited) soft fails with EINVAL.
ulimit -S -t "$CPU_LIMIT"
ulimit -H -t "$((CPU_LIMIT + 1))"
# Chuẩn 6: File write cap (2048 * 512 bytes = 1 MiB) via SIGXFSZ
ulimit -f 2048

# Not `exec`: as the container's PID 1 the binary would ignore default-action signals such as
# SIGXCPU, so it would only die at the hard limit (SIGKILL, exit 137). As a child of this shell it
# dies on SIGXCPU and `set -e` exits with its status (152).
/tmp/main < /tmp/input.txt
