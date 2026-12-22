#!/usr/bin/env bash
# Go back to the release deployed before the current one (sha saved by deploy.sh). Run ON the server.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."
[ -s .deploy/previous ] || { echo "no .deploy/previous: nothing to roll back to" >&2; exit 1; }
exec scripts/deploy.sh "$(cat .deploy/previous)"
