#!/usr/bin/env bash
# One-command deploy from a laptop: scripts/deploy-remote.sh <git-ref>
# The ref must already be pushed to origin and contain scripts/deploy.sh. See docs/deploy.md.
set -euo pipefail

REF="${1:?usage: scripts/deploy-remote.sh <git-ref>}"
if ! [[ "$REF" =~ ^[A-Za-z0-9][A-Za-z0-9._/-]*$ ]] || [[ "$REF" == *..* ]]; then
  echo "unsafe git ref: $REF" >&2
  exit 1
fi

KEY="${LEETKOB_SSH_KEY:-$HOME/.ssh/leetkob-ec2.pem}"
HOST="${LEETKOB_HOST:-13.239.27.168}"
# Run the deploy script of the ref being deployed, fetched from the server's clone.
ssh -i "$KEY" "ubuntu@$HOST" "cd ~/leetkob && git fetch --tags origin && (git show '$REF:scripts/deploy.sh' || git show 'origin/$REF:scripts/deploy.sh') | bash -s '$REF'"
