#!/usr/bin/env bash
# Import the LeeTKOB PA5 dashboard and alert rules into Grafana Cloud.
# Usage: GRAFANA_URL=https://<stack>.grafana.net GRAFANA_TOKEN=... ./import.sh [--dry-run] [import|list-metrics]
# Optional: PROM_UID / LOKI_UID pick a datasource explicitly (otherwise chosen by name, see datasource_uid).
# Needs: bash, curl, jq, python3 with PyYAML. The token is read from the environment, handed to curl on stdin
# (so it is not in `ps` output) and never printed.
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
  local args=(-sS --fail-with-body -X "$method" -K - -H "Content-Type: application/json")
  if [[ "$path" == /api/v1/provisioning/* ]]; then args+=(-H "X-Disable-Provenance: true"); fi
  [ -n "$body" ] && args+=(--data "$body")
  # printf is a builtin, so the token never appears in any process argument list.
  printf 'header = "Authorization: Bearer %s"\n' "$GRAFANA_TOKEN" | curl "${args[@]}" "$GRAFANA_URL$path"
}

# datasource_uid TYPE NAME_REGEX OVERRIDE
# Grafana Cloud stacks have several datasources per type (usage, ml-metrics, alert-state-history, usage-insights).
# Pick the one whose name matches NAME_REGEX (grafanacloud-<stack>-prom / -logs), drop names containing
# -usage, -ml, -alert-state or -insights, and fail unless exactly one remains. OVERRIDE (PROM_UID / LOKI_UID) wins.
datasource_uid() {
  local type="$1" re="$2" override="${3:-}"
  if [ -n "$override" ]; then echo "$override"; return 0; fi
  if [ "$DRY" -eq 1 ]; then echo "<$type-uid>"; return 0; fi
  local rows count
  rows="$(api GET /api/datasources | jq -r --arg t "$type" --arg re "$re" '
    .[] | select(.type == $t and (.name | test($re)) and (.name | test("-(usage|ml|alert-state|insights)"; "i") | not))
    | "\(.uid)\t\(.name)"')"
  count="$(printf '%s' "$rows" | grep -c . || true)"
  if [ "$count" -ne 1 ]; then
    echo "expected exactly one $type datasource matching /$re/, found $count; set the uid explicitly (PROM_UID or LOKI_UID)." >&2
    [ "$count" -gt 0 ] && printf 'candidates (uid, name):\n%s\n' "$rows" >&2
    exit 1
  fi
  printf '%s' "$rows" | cut -f1
}

PROM_UID="$(datasource_uid prometheus '^grafanacloud-.+-prom$' "${PROM_UID:-}")"

if [ "$CMD" = list-metrics ]; then
  if [ "$DRY" -eq 1 ]; then
    api GET "/api/datasources/proxy/uid/$PROM_UID/api/v1/label/__name__/values" >/dev/null
  else
    api GET "/api/datasources/proxy/uid/$PROM_UID/api/v1/label/__name__/values" | jq -r '.data[]' | grep -E 'leetkob|http_server' || true
  fi
  exit 0
fi

LOKI_UID="$(datasource_uid loki '^grafanacloud-.+-logs$' "${LOKI_UID:-}")"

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

# 4. Evaluation interval: set every imported rule group to 1m (matches `interval: 1m` in alert-rules.yaml).
# Rules created through /alert-rules take the stack default interval; read each group back and write it with 60 s.
echo "$RULES_JSON" | jq -r '[.[].ruleGroup] | unique[]' | while read -r group; do
  gpath="/api/v1/provisioning/folder/$FOLDER_UID/rule-groups/$group"
  api PUT "$gpath" "$(api GET "$gpath" | jq -c '.interval = 60')" >/dev/null
  echo "rule group interval 1m ok: $group"
done

echo "Dashboard: $GRAFANA_URL$DASH_PATH"
