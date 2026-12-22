# =============================================================================
# LeeTKOB Judge Worker Dockerfile (Feature D3 & FAQ-05)
# Compiles IOI `isolate` v2.x (cgroup v2 support) + g++ C++17.
# Runs worker as unprivileged `judge` user; zero DB/LLM secrets, no Docker socket.
# =============================================================================
FROM node:22-bookworm-slim AS isolate-builder

RUN apt-get update && apt-get install -y --no-install-recommends \
    git build-essential pkg-config libcap-dev libsystemd-dev ca-certificates \
  && git clone --depth 1 https://github.com/ioi/isolate.git /tmp/isolate \
  && make -C /tmp/isolate isolate \
  && make -C /tmp/isolate install

FROM node:22-bookworm-slim AS runtime

RUN apt-get update && apt-get install -y --no-install-recommends \
    g++ libcap2-bin \
  && rm -rf /var/lib/apt/lists/* \
  && groupadd -r judge && useradd -r -g judge -m judge

COPY --from=isolate-builder /usr/local/bin/isolate /usr/local/bin/isolate
COPY --from=isolate-builder /usr/local/etc/isolate /usr/local/etc/isolate
# isolate requires setuid root on its own binary while the worker runs unprivileged
RUN chown root:root /usr/local/bin/isolate && chmod 4755 /usr/local/bin/isolate

WORKDIR /app
RUN corepack enable && corepack prepare pnpm@10.33.4 --activate

COPY package.json pnpm-workspace.yaml tsconfig.base.json ./
COPY packages/contracts ./packages/contracts
COPY packages/telemetry ./packages/telemetry
COPY apps/judge ./apps/judge

RUN pnpm install --filter @leetkob/judge... && pnpm --filter @leetkob/judge... build

USER judge
CMD ["node", "apps/judge/dist/worker.js"]
