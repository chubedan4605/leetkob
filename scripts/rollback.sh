#!/usr/bin/env bash
# =============================================================================
# LeeTKOB PA#5 — Fast Rollback Script (PA5-T10 / Criterion 1)
#
# Reverts deployment to the previous recorded release (or an explicit git ref)
# and verifies /api/v1/version matches the restored commit SHA.
#
# Usage:
#   ./scripts/rollback.sh              # Rolls back to previous_commit saved by deploy-pa5.sh
#   ./scripts/rollback.sh <git-ref>    # Rolls back to an explicit commit SHA or tag (e.g. pa4)
# =============================================================================
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

DEPLOY_STATE_DIR="${DEPLOY_STATE_DIR:-$HOME/.leetkob-deploy}"
DEPLOY_ENV_FILE="${DEPLOY_ENV_FILE:-.env}"
ENABLE_OBSERVABILITY="${ENABLE_OBSERVABILITY:-1}"
VERIFY_URL="${VERIFY_URL:-http://127.0.0.1}"
JUDGE_SERVICE_NAME="${JUDGE_SERVICE_NAME:-leetkob-judge.service}"

TARGET_REF="${1:-}"
if [[ -z "$TARGET_REF" ]]; then
  if [[ ! -f "$DEPLOY_STATE_DIR/previous_commit" ]]; then
    echo "[rollback] ERROR: No previous commit recorded at ${DEPLOY_STATE_DIR}/previous_commit and no <git-ref> provided." >&2
    exit 1
  fi
  TARGET_REF="$(cat "$DEPLOY_STATE_DIR/previous_commit")"
fi

if ! git rev-parse --verify "${TARGET_REF}^{commit}" >/dev/null 2>&1; then
  echo "[rollback] ERROR: Invalid git commit/tag '${TARGET_REF}'." >&2
  exit 1
fi

RESOLVED_COMMIT="$(git rev-parse "${TARGET_REF}^{commit}")"
echo "[rollback] Rolling back to ${TARGET_REF} (${RESOLVED_COMMIT})..."
git checkout "$RESOLVED_COMMIT"

export GIT_COMMIT="$RESOLVED_COMMIT"
export GIT_SHORT_COMMIT="$(git rev-parse --short "$RESOLVED_COMMIT")"
export GIT_TAG="$(git describe --tags --exact-match "$RESOLVED_COMMIT" 2>/dev/null || echo "$GIT_SHORT_COMMIT")"
export BUILD_TIME="$(date -u +%Y-%m-%dT%H:%M:%SZ)"

COMPOSE_ARGS=(-f infra/docker-compose.yml)
if [[ "$ENABLE_OBSERVABILITY" == "1" ]] && [[ -f "infra/docker-compose.observability.yml" ]]; then
  COMPOSE_ARGS+=(-f infra/docker-compose.observability.yml)
fi
if [[ -f "$DEPLOY_ENV_FILE" ]]; then
  COMPOSE_ARGS=(--env-file "$DEPLOY_ENV_FILE" "${COMPOSE_ARGS[@]}")
fi

docker compose "${COMPOSE_ARGS[@]}" build api caddy checker
docker compose "${COMPOSE_ARGS[@]}" up -d --remove-orphans

if command -v systemctl >/dev/null 2>&1 && systemctl list-unit-files "$JUDGE_SERVICE_NAME" 2>/dev/null | grep -q "$JUDGE_SERVICE_NAME"; then
  pnpm --filter @leetkob/contracts build
  pnpm --filter @leetkob/judge build
  sudo systemctl restart "$JUDGE_SERVICE_NAME"
fi

echo "[rollback] Verifying ${VERIFY_URL}/api/v1/version == ${GIT_COMMIT}..."
for attempt in $(seq 1 30); do
  BODY="$(curl -fsSk "${VERIFY_URL}/api/v1/version" 2>/dev/null || true)"
  if echo "$BODY" | grep -q "\"commit\":\"${GIT_COMMIT}\""; then
    echo "[rollback] SUCCESS: Restored release verified -> ${BODY}"
    echo "$GIT_COMMIT" > "$DEPLOY_STATE_DIR/current_commit"
    echo "$GIT_TAG" > "$DEPLOY_STATE_DIR/current_tag"
    exit 0
  fi
  sleep 1
done

echo "[rollback] ERROR: Rollback health/version verification failed for ${GIT_COMMIT}!" >&2
exit 1
