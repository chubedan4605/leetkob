#!/usr/bin/env bash
# Deploy a git ref on the production host. Run ON the server from /home/ubuntu/leetkob:
#   scripts/deploy.sh <git-ref>        (tag, branch or sha)
# From a laptop use scripts/deploy-remote.sh. To go back use scripts/rollback.sh. See docs/deploy.md.
set -euo pipefail

REF="${1:?usage: scripts/deploy.sh <git-ref>}"
cd "$(git rev-parse --show-toplevel)" # not dirname $0: deploy-remote.sh pipes this script via bash -s
ROOT="$PWD"
COMPOSE=(docker compose -p leetkob --env-file "$ROOT/.env" -f "$ROOT/infra/docker-compose.yml")
now() { date -u +%Y-%m-%dT%H:%M:%SZ; }

if [ -n "$(git status --porcelain --untracked-files=no)" ]; then
  echo "refusing to deploy: working tree has local changes (git status)" >&2
  exit 1
fi

# Remember what runs now so rollback.sh can come back to it.
mkdir -p .deploy
PREVIOUS="$(git rev-parse HEAD)"
echo "$PREVIOUS" > .deploy/previous

git fetch --tags origin
git checkout --detach "$REF"

GIT_COMMIT="$(git rev-parse HEAD)"
GIT_TAG="$(git describe --tags --exact-match 2>/dev/null || echo "$REF")"
BUILT_AT="$(now)"
export GIT_COMMIT GIT_TAG BUILT_AT
echo "$(now) $PREVIOUS -> $GIT_COMMIT ($GIT_TAG)" >> .deploy/history
echo "deploying $GIT_TAG ($GIT_COMMIT), previous $PREVIOUS"

# Host judge worker (systemd leetkob-judge runs apps/judge/dist/worker.js, not a container).
pnpm install --frozen-lockfile --filter "@leetkob/judge..."
pnpm --filter @leetkob/contracts build
pnpm --filter @leetkob/judge build
sudo systemctl restart leetkob-judge

"${COMPOSE[@]}" up -d --build api checker caddy

# Health: the public version endpoint must report the commit we just built.
DOMAIN="$(grep -E '^DOMAIN=' .env | head -n1 | cut -d= -f2- | tr -d '"' || true)"
case "$DOMAIN" in ""|:*) BASE_URL="http://localhost" ;; *) BASE_URL="https://$DOMAIN" ;; esac
ok=0
for _ in $(seq 1 18); do
  live="$(curl -fsS --max-time 5 "$BASE_URL/api/v1/version" 2>/dev/null | grep -o '"commit":"[^"]*"' | cut -d'"' -f4 || true)"
  if [ "$live" = "$GIT_COMMIT" ]; then ok=1; break; fi
  sleep 5
done
if [ "$ok" != 1 ]; then
  echo "FAILED: $BASE_URL/api/v1/version did not report $GIT_COMMIT within 90 s (got '${live:-nothing}')." >&2
  echo "Run scripts/rollback.sh to return to $PREVIOUS." >&2
  exit 1
fi

# Lesson L-002: production once ran with MODEL_OFF=1 and an empty key. Check, print only set/empty.
model_off="$("${COMPOSE[@]}" exec -T checker sh -c 'printf %s "${MODEL_OFF:-}"')"
key_state="$("${COMPOSE[@]}" exec -T checker sh -c 'if [ -n "${GEMINI_API_KEY:-}" ]; then echo set; else echo empty; fi')"
echo "checker: MODEL_OFF=$model_off GEMINI_API_KEY=$key_state"
if [ "$model_off" != "0" ] || [ "$key_state" != "set" ]; then
  echo "FAILED: checker needs MODEL_OFF=0 and a non-empty GEMINI_API_KEY (fix .env, then re-run deploy). Or run scripts/rollback.sh." >&2
  exit 1
fi

echo "OK: $GIT_TAG ($GIT_COMMIT) is live; judge restarted; checker model on."
