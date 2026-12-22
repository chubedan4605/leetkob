#!/usr/bin/env bash
# =============================================================================
# LeeTKOB PA#5 — One-Command Deployment Script (PA5-T10 / Criterion 1)
#
# Usage:
#   ./scripts/deploy-pa5.sh [git-ref]
#
# Environment overrides:
#   DEPLOY_ENV_FILE       Path to production env file (default: .env)
#   DEPLOY_STATE_DIR      Directory storing previous release SHA for rollback
#                         (default: $HOME/.leetkob-deploy, kept outside git!)
#   ENABLE_OBSERVABILITY  "1" to include infra/docker-compose.observability.yml (default: 1)
#   ENSURE_SWAP_GB        Swap size in GB to create if swap is absent (default: 2; 0 to skip)
#   VERIFY_URL            Base URL to verify /api/v1/version (default: http://127.0.0.1)
#   JUDGE_SERVICE_NAME    Host systemd service for DockerSandbox judge worker
#                         (default: leetkob-judge.service)
# =============================================================================
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

TARGET_REF="${1:-}"
DEPLOY_ENV_FILE="${DEPLOY_ENV_FILE:-.env}"
DEPLOY_STATE_DIR="${DEPLOY_STATE_DIR:-$HOME/.leetkob-deploy}"
ENABLE_OBSERVABILITY="${ENABLE_OBSERVABILITY:-1}"
ENSURE_SWAP_GB="${ENSURE_SWAP_GB:-2}"
VERIFY_URL="${VERIFY_URL:-http://127.0.0.1}"
JUDGE_SERVICE_NAME="${JUDGE_SERVICE_NAME:-leetkob-judge.service}"

mkdir -p "$DEPLOY_STATE_DIR"

# 1. Record current running commit BEFORE changing anything so rollback.sh always has a clean target
PREV_COMMIT="$(git rev-parse HEAD)"
PREV_TAG="$(git describe --tags --exact-match 2>/dev/null || git rev-parse --short HEAD)"
echo "$PREV_COMMIT" > "$DEPLOY_STATE_DIR/previous_commit"
echo "$PREV_TAG" > "$DEPLOY_STATE_DIR/previous_tag"
date -u +"%Y-%m-%dT%H:%M:%SZ" > "$DEPLOY_STATE_DIR/previous_recorded_at"
echo "[deploy-pa5] Recorded rollback point: ${PREV_TAG} (${PREV_COMMIT})"

# 2. Optional checkout when an explicit ref/tag/SHA is passed
if [[ -n "$TARGET_REF" ]]; then
  echo "[deploy-pa5] Fetching and checking out ${TARGET_REF}..."
  git fetch origin --tags
  git checkout "$TARGET_REF"
fi

# 3. Ensure 2GB swap on Linux hosts (prevents EC2 OOM under 80-student load + observability)
if [[ "$ENSURE_SWAP_GB" != "0" ]] && [[ "$(uname -s)" == "Linux" ]]; then
  if [[ -z "$(swapon --show --noheadings 2>/dev/null || true)" ]]; then
    echo "[deploy-pa5] No active swap detected; provisioning ${ENSURE_SWAP_GB}GB /swapfile..."
    if [[ ! -f /swapfile ]]; then
      sudo fallocate -l "${ENSURE_SWAP_GB}G" /swapfile || sudo dd if=/dev/zero of=/swapfile bs=1M count="$((ENSURE_SWAP_GB * 1024))"
      sudo chmod 600 /swapfile
      sudo mkswap /swapfile
    fi
    sudo swapon /swapfile
    if ! grep -q '^/swapfile ' /etc/fstab; then
      echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab >/dev/null
    fi
    echo "[deploy-pa5] Swap enabled:"
    swapon --show
  fi
fi

# 4. Compute exact release metadata from git HEAD (NEVER hardcoded in repo)
export GIT_COMMIT="$(git rev-parse HEAD)"
export GIT_SHORT_COMMIT="$(git rev-parse --short HEAD)"
export GIT_TAG="$(git describe --tags --exact-match 2>/dev/null || echo "$GIT_SHORT_COMMIT")"
export BUILD_TIME="$(date -u +%Y-%m-%dT%H:%M:%SZ)"

echo "[deploy-pa5] Deploying tag=${GIT_TAG} commit=${GIT_COMMIT} builtAt=${BUILD_TIME}"

# 5. Build hardened C++17 sandbox image if present
if [[ -f "apps/judge/sandbox-image/Dockerfile" ]]; then
  echo "[deploy-pa5] Building leetkob-sandbox:latest image..."
  docker build -t leetkob-sandbox:latest apps/judge/sandbox-image
fi

# 6. Build compose stack (core + optional observability stack)
COMPOSE_ARGS=(-f infra/docker-compose.yml)
if [[ "$ENABLE_OBSERVABILITY" == "1" ]] && [[ -f "infra/docker-compose.observability.yml" ]]; then
  COMPOSE_ARGS+=(-f infra/docker-compose.observability.yml)
fi
if [[ -f "$DEPLOY_ENV_FILE" ]]; then
  COMPOSE_ARGS=(--env-file "$DEPLOY_ENV_FILE" "${COMPOSE_ARGS[@]}")
fi

echo "[deploy-pa5] Building & starting Docker Compose services..."
docker compose "${COMPOSE_ARGS[@]}" build api caddy checker
docker compose "${COMPOSE_ARGS[@]}" up -d --remove-orphans

# 7. Run database schema sync & idempotent seed (demo + 80 load-test students)
echo "[deploy-pa5] Applying Prisma schema & idempotent seed..."
docker compose "${COMPOSE_ARGS[@]}" exec -T api ./node_modules/.bin/prisma db push --schema apps/api/prisma/schema.prisma --skip-generate
docker compose "${COMPOSE_ARGS[@]}" exec -T api node apps/api/dist/seed.js

# 8. Rebuild & restart host standalone judge worker (systemd) if installed
if command -v systemctl >/dev/null 2>&1 && systemctl list-unit-files "$JUDGE_SERVICE_NAME" 2>/dev/null | grep -q "$JUDGE_SERVICE_NAME"; then
  echo "[deploy-pa5] Rebuilding @leetkob/contracts & @leetkob/judge and restarting ${JUDGE_SERVICE_NAME}..."
  pnpm --filter @leetkob/contracts build
  pnpm --filter @leetkob/judge build
  sudo systemctl restart "$JUDGE_SERVICE_NAME"
  sudo systemctl is-active --quiet "$JUDGE_SERVICE_NAME"
fi

# 9. Bootstrap read-only Grafana Viewer account when observability stack is enabled
if [[ "$ENABLE_OBSERVABILITY" == "1" ]] && [[ -x "infra/observability/grafana/bootstrap-viewer.sh" ]]; then
  echo "[deploy-pa5] Ensuring read-only Grafana Viewer account..."
  ./infra/observability/grafana/bootstrap-viewer.sh || echo "[deploy-pa5] WARN: Grafana viewer bootstrap skipped (check GRAFANA_ADMIN_PASSWORD / GRAFANA_VIEWER_PASSWORD)"
fi

# 10. Self-verify /api/v1/version matches exact GIT_COMMIT
echo "[deploy-pa5] Verifying ${VERIFY_URL}/api/v1/version == ${GIT_COMMIT}..."
VERIFIED=0
for attempt in $(seq 1 30); do
  BODY="$(curl -fsSk "${VERIFY_URL}/api/v1/version" 2>/dev/null || true)"
  if echo "$BODY" | grep -q "\"commit\":\"${GIT_COMMIT}\""; then
    echo "[deploy-pa5] SUCCESS: Live deployment verified -> ${BODY}"
    VERIFIED=1
    break
  fi
  sleep 1
done

if [[ "$VERIFIED" != "1" ]]; then
  echo "[deploy-pa5] ERROR: /api/v1/version did not match expected commit ${GIT_COMMIT}!" >&2
  echo "[deploy-pa5] Last response: ${BODY:-<empty>}" >&2
  echo "[deploy-pa5] Tip: run ./scripts/rollback.sh to restore ${PREV_COMMIT}." >&2
  exit 1
fi

echo "$GIT_COMMIT" > "$DEPLOY_STATE_DIR/current_commit"
echo "$GIT_TAG" > "$DEPLOY_STATE_DIR/current_tag"
