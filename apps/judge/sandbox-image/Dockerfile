# =============================================================================
# LeeTKOB Hardened C++17 Execution & Compile Sandbox Image (PA#3 T07)
# - Minimal Debian slim + g++ (C++17) ONLY (no curl, wget, python, secrets)
# - Non-root user `runner` (UID/GID 10001) — Chuẩn 7
# - Read-only rootfs compatible: all compile/run I/O occurs in ephemeral `/tmp` tmpfs
# - Zero host mounts, zero Docker socket, zero env secrets — Chuẩn 8 & 9
# =============================================================================
FROM debian:bookworm-slim

RUN apt-get update && apt-get install -y --no-install-recommends \
    g++ \
    tar \
  && rm -rf /var/lib/apt/lists/* \
  && groupadd -g 10001 runner \
  && useradd -u 10001 -g 10001 -M -d /nonexistent -s /usr/sbin/nologin runner

COPY apps/judge/sandbox-image/sandbox-compile.sh /usr/local/bin/sandbox-compile.sh
COPY apps/judge/sandbox-image/sandbox-run.sh /usr/local/bin/sandbox-run.sh

RUN sed -i 's/\r$//' /usr/local/bin/sandbox-compile.sh /usr/local/bin/sandbox-run.sh \
  && chmod 0755 /usr/local/bin/sandbox-compile.sh /usr/local/bin/sandbox-run.sh \
  && chown root:root /usr/local/bin/sandbox-compile.sh /usr/local/bin/sandbox-run.sh

USER 10001:10001
WORKDIR /tmp
