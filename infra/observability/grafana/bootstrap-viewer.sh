#!/usr/bin/env bash
# =============================================================================
# Idempotently ensures the read-only Grafana Viewer account for PA#5 marking
# (PA5-T12 / Criterion 3). Credentials are passed via env — NEVER hardcoded.
#
# Usage:
#   GRAFANA_ADMIN_PASSWORD=... GRAFANA_VIEWER_PASSWORD=... ./infra/observability/grafana/bootstrap-viewer.sh
# =============================================================================
set -euo pipefail

GRAFANA_URL="${GRAFANA_URL:-http://127.0.0.1:3000/grafana}"
ADMIN_USER="${GRAFANA_ADMIN_USER:-admin}"
ADMIN_PASS="${GRAFANA_ADMIN_PASSWORD:-}"
VIEWER_USER="${GRAFANA_VIEWER_USER:-marker-viewer}"
VIEWER_EMAIL="${GRAFANA_VIEWER_EMAIL:-marker-viewer@leetkob.test}"
VIEWER_PASS="${GRAFANA_VIEWER_PASSWORD:-}"

if [[ -z "$ADMIN_PASS" || -z "$VIEWER_PASS" ]]; then
  echo "[grafana-bootstrap] ERROR: Set GRAFANA_ADMIN_PASSWORD and GRAFANA_VIEWER_PASSWORD." >&2
  exit 1
fi

# Wait up to 30s for Grafana API health
for _ in $(seq 1 30); do
  if curl -fsS "${GRAFANA_URL}/api/health" >/dev/null 2>&1; then
    break
  fi
  sleep 1
done

EXISTING_ID="$(curl -fsS -u "${ADMIN_USER}:${ADMIN_PASS}" \
  "${GRAFANA_URL}/api/users/lookup?loginOrEmail=${VIEWER_USER}" 2>/dev/null \
  | sed -n 's/.*"id":\([0-9]*\).*/\1/p' || true)"

if [[ -z "$EXISTING_ID" ]]; then
  echo "[grafana-bootstrap] Creating read-only Viewer user '${VIEWER_USER}'..."
  CREATED_RESP="$(curl -fsS -X POST -u "${ADMIN_USER}:${ADMIN_PASS}" \
    -H "Content-Type: application/json" \
    -d "{\"name\":\"PA5 Marking Viewer\",\"email\":\"${VIEWER_EMAIL}\",\"login\":\"${VIEWER_USER}\",\"password\":\"${VIEWER_PASS}\",\"OrgId\":1}" \
    "${GRAFANA_URL}/api/admin/users")"
  EXISTING_ID="$(echo "$CREATED_RESP" | sed -n 's/.*"id":\([0-9]*\).*/\1/p')"
else
  echo "[grafana-bootstrap] Updating password & confirming Viewer role for '${VIEWER_USER}' (id=${EXISTING_ID})..."
  curl -fsS -X PUT -u "${ADMIN_USER}:${ADMIN_PASS}" \
    -H "Content-Type: application/json" \
    -d "{\"password\":\"${VIEWER_PASS}\"}" \
    "${GRAFANA_URL}/api/admin/users/${EXISTING_ID}/password" >/dev/null
fi

# Enforce strict read-only Viewer role in Org 1
curl -fsS -X PATCH -u "${ADMIN_USER}:${ADMIN_PASS}" \
  -H "Content-Type: application/json" \
  -d '{"role":"Viewer"}' \
  "${GRAFANA_URL}/api/org/users/${EXISTING_ID}" >/dev/null

# Verify read-only login succeeds immediately
curl -fsS -u "${VIEWER_USER}:${VIEWER_PASS}" "${GRAFANA_URL}/api/user" >/dev/null
echo "[grafana-bootstrap] Verified read-only Grafana Viewer login for '${VIEWER_USER}'."
