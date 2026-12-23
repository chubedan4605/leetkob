#!/usr/bin/env bash
# Import the LeeTKOB PA5 dashboard and alert rules into Grafana Cloud.
# Usage: GRAFANA_URL=https://<stack>.grafana.net GRAFANA_TOKEN=... ./import.sh [--dry-run] [import|list-metrics]
# Needs: bash, curl, jq, python3 with PyYAML. The token is read from the environment and never printed.
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DRY=0
CMD=import
for arg in "$@"; do
  case "$arg" in
    --dry-run) DRY=1 ;;
    import | list-metrics) CMD="$arg" ;;
    *) echo "unknown argument: $arg" >&2; exit 2 ;;
  esac
done

: "${GRAFANA_URL:?set GRAFANA_URL, e.g. https://<stack>.grafana.net}"
if [ "$DRY" -eq 0 ]; then : "${GRAFANA_TOKEN:?set GRAFANA_TOKEN (service account token, Editor role)}"; fi
GRAFANA_URL="${GRAFANA_URL%/}"
FOLDER_TITLE="LeeTKOB"
FOLDER_UID="leetkob"

# api METHOD PATH [JSON_BODY] [extra curl args...]; prints the response body.
api() {
  local method="$1" path="$2" body="${3:-}"
  if [ "$DRY" -eq 1 ]; then
    echo "DRY-RUN $method $GRAFANA_URL$path" >&2
    [ -n "$body" ] && echo "$body" | head -c 600 >&2 && echo >&2
    echo '{}'
    return 0
  fi
  local args=(-sS --fail-with-body -X "$method" -H "Authorization: Bearer $GRAFANA_TOKEN" -H "Content-Type: application/json")
  if [[ "$path" == /api/v1/provisioning/* ]]; then args+=(-H "X-Disable-Provenance: true"); fi
  [ -n "$body" ] && args+=(--data "$body")
  curl "${args[@]}" "$GRAFANA_URL$path"
}

datasource_uid() { # type
  if [ "$DRY" -eq 1 ]; then echo "<$1-uid>"; return 0; fi
  local uid
  uid="$(api GET /api/datasources | jq -r --arg t "$1" '[.[] | select(.type==$t)][0].uid // empty')"
  [ -n "$uid" ] || { echo "no $1 datasource found" >&2; exit 1; }
  echo "$uid"
}

PROM_UID="$(datasource_uid prometheus)"

if [ "$CMD" = list-metrics ]; then
  if [ "$DRY" -eq 1 ]; then
    api GET "/api/datasources/proxy/uid/$PROM_UID/api/v1/label/__name__/values" >/dev/null
  else
    api GET "/api/datasources/proxy/uid/$PROM_UID/api/v1/label/__name__/values" | jq -r '.data[]' | grep -E 'leetkob|http_server' || true
  fi
  exit 0
fi

LOKI_UID="$(datasource_uid loki)"

# 1. Folder
if [ "$DRY" -eq 1 ] || ! api GET "/api/folders/$FOLDER_UID" >/dev/null 2>&1; then
  api POST /api/folders "$(jq -n --arg t "$FOLDER_TITLE" --arg u "$FOLDER_UID" '{title:$t,uid:$u}')" >/dev/null
fi

# 2. Dashboard: default both datasource variables to the discovered uids.
DASH_BODY="$(jq --arg p "$PROM_UID" --arg l "$LOKI_UID" --arg f "$FOLDER_UID" '
  .id = null
  | .templating.list |= map(
      if .name == "DS_PROMETHEUS" then .current = {text: $p, value: $p}
      elif .name == "DS_LOKI" then .current = {text: $l, value: $l}
      else . end)
  | {dashboard: ., folderUid: $f, overwrite: true}' "$HERE/dashboard-leetkob-pa5.json")"
DASH_RESP="$(api POST /api/dashboards/db "$DASH_BODY")"
DASH_PATH="$(echo "$DASH_RESP" | jq -r '.url // "/d/leetkob-pa5"')"

# 3. Alert rules: YAML -> one provisioning JSON per rule, uid placeholder substituted.
RULES_JSON="$(PROM_UID="$PROM_UID" FOLDER_UID="$FOLDER_UID" python3 - "$HERE/alert-rules.yaml" <<'PY'
import json, os, sys
import yaml

text = open(sys.argv[1]).read().replace("${DS_PROMETHEUS_UID}", os.environ["PROM_UID"])
out = []
for group in yaml.safe_load(text)["groups"]:
    for rule in group["rules"]:
        rule = dict(rule)
        rule.update(orgID=group.get("orgId", 1), folderUID=os.environ["FOLDER_UID"], ruleGroup=group["name"])
        out.append(rule)
print(json.dumps(out))
PY
)"
echo "$RULES_JSON" | jq -c '.[]' | while read -r rule; do
  uid="$(echo "$rule" | jq -r .uid)"
  if [ "$DRY" -eq 0 ] && api GET "/api/v1/provisioning/alert-rules/$uid" >/dev/null 2>&1; then
    api PUT "/api/v1/provisioning/alert-rules/$uid" "$rule" >/dev/null
  else
    api POST /api/v1/provisioning/alert-rules "$rule" >/dev/null
  fi
  echo "alert rule ok: $(echo "$rule" | jq -r .title)"
done

echo "Dashboard: $GRAFANA_URL$DASH_PATH"
