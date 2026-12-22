#!/usr/bin/env bash
# Deploy a git ref on the production host. Run ON the server from /home/ubuntu/leetkob:
#   scripts/deploy.sh <ref>     ref = tag, commit sha (7-40 hex) or a branch that exists on origin (resolved as origin/<branch>)
# From a laptop use scripts/deploy-remote.sh. To go back use scripts/rollback.sh. See docs/deploy.md.
set -euo pipefail

# Everything lives in main() so that bash has read the whole script before running any of it.
# deploy-remote.sh pipes this file into `bash -s`; a command that read stdin would otherwise eat the rest of the script.
# Commands that may read stdin also get </dev/null.
main() {
  REF="${1:?usage: scripts/deploy.sh <tag|sha|branch>}"
  cd "$(git rev-parse --show-toplevel)" # not dirname $0: the script may arrive on stdin
  local ROOT="$PWD"
  local COMPOSE=(docker compose -p leetkob --env-file "$ROOT/.env" -f "$ROOT/infra/docker-compose.yml")
  now() { date -u +%Y-%m-%dT%H:%M:%SZ; }

  mkdir -p .deploy
  exec 9>.deploy/lock
  if ! flock -n 9; then
    echo "refusing to deploy: another deploy holds .deploy/lock" >&2
    return 1
  fi

  if [ -n "$(git status --porcelain --untracked-files=no)" ]; then
    echo "refusing to deploy: working tree has local changes (git status)" >&2
    return 1
  fi

  # global (not local): the EXIT trap reads them after main returns
  PREVIOUS="$(git rev-parse HEAD)"

  git fetch --tags --prune origin </dev/null

  # Resolve REF to a commit: tag, then sha, then origin/<branch>. Never a local branch (the server's can be stale).
  TARGET=""
  if TARGET="$(git rev-parse -q --verify "refs/tags/$REF^{commit}")"; then :
  elif [[ "$REF" =~ ^[0-9a-f]{7,40}$ ]] && TARGET="$(git rev-parse -q --verify "$REF^{commit}")"; then :
  elif TARGET="$(git rev-parse -q --verify "refs/remotes/origin/$REF^{commit}")"; then :
  else
    echo "refusing to deploy: '$REF' is not a tag, a known commit sha or a branch on origin" >&2
    return 1
  fi

  # One history line per attempt: UTC time, from -> to, result.
  trap 'rc=$?; echo "$(now) $PREVIOUS -> $TARGET ($REF) $([ "$rc" = 0 ] && echo ok || echo "FAILED(exit $rc)")" >> .deploy/history' EXIT

  git checkout --detach "$TARGET" </dev/null
  # Only now, and only when it moves: a failed checkout or a redeploy of the same commit keeps the rollback target.
  if [ "$PREVIOUS" != "$TARGET" ]; then echo "$PREVIOUS" > .deploy/previous; fi

  local GIT_COMMIT GIT_TAG BUILT_AT
  GIT_COMMIT="$(git rev-parse HEAD)"
  GIT_TAG="$(git describe --tags --exact-match 2>/dev/null || echo "$REF")"
  BUILT_AT="$(now)"
  export GIT_COMMIT GIT_TAG BUILT_AT
  echo "deploying $GIT_TAG ($GIT_COMMIT), previous $PREVIOUS"

  # Host judge worker (systemd leetkob-judge runs apps/judge/dist/worker.js, not a container).
  pnpm install --frozen-lockfile --filter "@leetkob/judge..." </dev/null
  pnpm --filter @leetkob/contracts build </dev/null
  if [ -d "$ROOT/packages/telemetry" ]; then
    pnpm --filter @leetkob/telemetry build </dev/null
  fi
  pnpm --filter @leetkob/judge build </dev/null
  sudo systemctl restart leetkob-judge </dev/null

  "${COMPOSE[@]}" up -d --build api checker caddy </dev/null

  # Health. Trees with the version module must report the commit just built.
  # Older trees (pre-PA5, rollback targets) have no /api/v1/version: fall back to "the API answers behind caddy".
  local DOMAIN BASE_URL
  DOMAIN="$(grep -E '^DOMAIN=' .env | head -n1 | cut -d= -f2- | tr -d '"' || true)"
  case "$DOMAIN" in ""|:*) BASE_URL="http://localhost" ;; *) BASE_URL="https://$DOMAIN" ;; esac
  local ok=0 live="" code=""
  if git ls-tree "$GIT_COMMIT" apps/api/src/modules/version/ | grep -q .; then
    for _ in $(seq 1 18); do
      live="$(curl -fsS --max-time 5 "$BASE_URL/api/v1/version" 2>/dev/null | grep -o '"commit":"[^"]*"' | cut -d'"' -f4 || true)"
      if [ "$live" = "$GIT_COMMIT" ]; then ok=1; break; fi
      sleep 5
    done
    if [ "$ok" != 1 ]; then
      echo "FAILED: $BASE_URL/api/v1/version did not report $GIT_COMMIT within 90 s (got '${live:-nothing}')." >&2
      echo "Run scripts/rollback.sh to return to $PREVIOUS." >&2
      return 1
    fi
  else
    echo "note: $GIT_COMMIT has no /api/v1/version; fallback health check: GET $BASE_URL/api/v1/labs must answer 2xx-4xx (caddy gives 5xx while the API is down)"
    for _ in $(seq 1 18); do
      code="$(curl -s -o /dev/null -w '%{http_code}' --max-time 5 "$BASE_URL/api/v1/labs" 2>/dev/null || true)"
      case "$code" in 2??|3??|4??) ok=1; break ;; esac
      sleep 5
    done
    if [ "$ok" != 1 ]; then
      echo "FAILED: $BASE_URL/api/v1/labs did not answer within 90 s (got '${code:-nothing}')." >&2
      echo "Run scripts/rollback.sh to return to $PREVIOUS." >&2
      return 1
    fi
  fi

  # Lesson L-002: production once ran with MODEL_OFF=1 and an empty key. Check, print only set/empty.
  local model_off key_state
  model_off="$("${COMPOSE[@]}" exec -T checker sh -c 'printf %s "${MODEL_OFF:-}"' </dev/null)"
  key_state="$("${COMPOSE[@]}" exec -T checker sh -c 'if [ -n "${GEMINI_API_KEY:-}" ]; then echo set; else echo empty; fi' </dev/null)"
  echo "checker: MODEL_OFF=$model_off GEMINI_API_KEY=$key_state"
  if [ "$model_off" != "0" ] || [ "$key_state" != "set" ]; then
    echo "FAILED: checker needs MODEL_OFF=0 and a non-empty GEMINI_API_KEY (fix .env, then re-run deploy). Or run scripts/rollback.sh." >&2
    return 1
  fi

  echo "OK: $GIT_TAG ($GIT_COMMIT) is live; judge restarted; checker model on."
}

main "$@"
