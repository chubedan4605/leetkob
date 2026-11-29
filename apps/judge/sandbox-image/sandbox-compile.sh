#!/usr/bin/env bash
# Compiles student C++17 code strictly INSIDE the isolated sandbox container (Bổ sung 1 & FAQ-05).
# Reads source from stdin, writes compiled binary to stdout, compile errors to stderr.
set -euo pipefail

# Hard CPU limit (10s) and output file size limit (32 MB for compiler intermediate artifacts)
ulimit -t 10
ulimit -f 65536

cat > /tmp/main.cpp
if ! /usr/bin/g++ -std=c++17 -O2 /tmp/main.cpp -o /tmp/main 2> /tmp/compile.err; then
  head -c 4096 /tmp/compile.err >&2
  exit 1
fi

cat /tmp/main
