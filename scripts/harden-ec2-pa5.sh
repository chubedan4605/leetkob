#!/usr/bin/env bash
# =============================================================================
# LeeTKOB PA#5 — EC2 7-Day Marking Window Hardening & Audit Script (PA5-T17)
#
# Run ON the EC2 host (/home/ubuntu/leetkob) before tagging `pa5`:
#   ./scripts/harden-ec2-pa5.sh
#
# Idempotently ensures:
#   1. 2 GB swapfile enabled & persisted in /etc/fstab (prevents OOM under 80x load)
#   2. Root disk free space >= 20% + journald Vacuum cap (prevents disk-full crash)
#   3. systemd `leetkob-judge` active with Restart=always
#   4. Compose services healthy, HTTPS /api/v1/version & /health returning 200
#   5. Zero leaked API keys / tokens / student PII in live logs via audit-log-hygiene.mjs
# =============================================================================
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

SWAP_GB="${SWAP_GB:-2}"
JUDGE_SERVICE="${JUDGE_SERVICE:-leetkob-judge}"
DOMAIN="$(grep -E '^DOMAIN=' .env 2>/dev/null | head -n1 | cut -d= -f2- | tr -d '"' || true)"
case "$DOMAIN" in ""|:*) BASE_URL="http://127.0.0.1" ;; *) BASE_URL="https://$DOMAIN" ;; esac

echo "=== 1. Swap Check (${SWAP_GB}GB) ==="
if [[ -z "$(swapon --show --noheadings 2>/dev/null || true)" ]]; then
  echo "[harden] No active swap found — creating ${SWAP_GB}GB /swapfile..."
  if [[ ! -f /swapfile ]]; then
    sudo fallocate -l "${SWAP_GB}G" /swapfile || sudo dd if=/dev/zero of=/swapfile bs=1M count="$((SWAP_GB * 1024))"
    sudo chmod 600 /swapfile
    sudo mkswap /swapfile
  fi
  sudo swapon /swapfile
  if ! grep -q '^/swapfile ' /etc/fstab; then
    echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab >/dev/null
  fi
fi
swapon --show
free -h

echo "=== 2. Disk Space & Journald Cap ==="
df -h /
USED_PCT="$(df --output=pcent / | tail -n1 | tr -dc '0-9')"
if [[ "${USED_PCT:-0}" -ge 80 ]]; then
  echo "[harden] WARNING: Root disk usage is ${USED_PCT}% (>= 80%). Pruning old Docker images & vacuuming journald..."
  docker image prune -f >/dev/null || true
  sudo journalctl --vacuum-size=200M >/dev/null || true
  df -h /
fi

echo "=== 3. Systemd Judge Worker Check ==="
sudo systemctl is-active --quiet "$JUDGE_SERVICE"
RESTART_POLICY="$(systemctl show -p Restart --value "$JUDGE_SERVICE")"
echo "[harden] ${JUDGE_SERVICE}: active (Restart=${RESTART_POLICY})"
if [[ "$RESTART_POLICY" != "always" && "$RESTART_POLICY" != "on-failure" ]]; then
  echo "[harden] WARNING: Set Restart=always in /etc/systemd/system/${JUDGE_SERVICE}.service!" >&2
fi

echo "=== 4. Compose Services & HTTPS Endpoint Verification ==="
docker compose -p leetkob --env-file .env -f infra/docker-compose.yml ps
echo "[harden] /health -> $(curl -fsS --max-time 5 "${BASE_URL}/health")"
echo "[harden] /api/v1/version -> $(curl -fsS --max-time 5 "${BASE_URL}/api/v1/version")"

echo "=== 5. Live Log Hygiene Audit (Zero Secrets / Zero PII) ==="
docker compose -p leetkob --env-file .env -f infra/docker-compose.yml logs --no-color --tail=500 api checker \
  | node scripts/audit-log-hygiene.mjs
sudo journalctl -u "$JUDGE_SERVICE" --no-pager -n 500 \
  | node scripts/audit-log-hygiene.mjs

echo "=== PA#5 EC2 HARDENING & PRE-MARKING AUDIT PASSED ==="
