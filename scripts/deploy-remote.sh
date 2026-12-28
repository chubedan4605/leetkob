#!/usr/bin/env bash
# One-command deploy from a laptop: scripts/deploy-remote.sh <tag|sha|branch>
# The ref must already be pushed to origin and contain scripts/deploy.sh. See docs/deploy.md.
set -euo pipefail

REF="${1:?usage: scripts/deploy-remote.sh <tag|sha|branch>}"
if ! [[ "$REF" =~ ^[A-Za-z0-9][A-Za-z0-9._/-]*$ ]] || [[ "$REF" == *..* ]]; then
  echo "unsafe git ref: $REF" >&2
  exit 1
fi

KEY="${LEETKOB_SSH_KEY:-$HOME/.ssh/leetkob-ec2.pem}"
HOST="${LEETKOB_HOST:-54.206.212.108}"
# Run the deploy script of the commit being deployed, read from the server's clone.
# Same resolution as deploy.sh: tag, then sha, then origin/<branch>; never a (possibly stale) local branch.
# REF is validated above, so quoting it in single quotes is safe. POSIX sh only: no [[ ]].
REMOTE="cd ~/leetkob && git fetch --tags --prune origin </dev/null && \
sha=\$(git rev-parse -q --verify 'refs/tags/$REF^{commit}' \
  || { printf %s '$REF' | grep -Eq '^[0-9a-f]{7,40}\$' && git rev-parse -q --verify '$REF^{commit}'; } \
  || git rev-parse -q --verify 'refs/remotes/origin/$REF^{commit}') \
  || { echo \"'$REF' is not a tag, a known commit sha or a branch on origin\" >&2; exit 1; }; \
git show \"\$sha:scripts/deploy.sh\" | bash -s '$REF'"
ssh -i "$KEY" "ubuntu@$HOST" "$REMOTE"
