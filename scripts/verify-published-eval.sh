#!/usr/bin/env bash
# Verify that a copy of the lecturer's published eval set is byte-for-byte the published one:
# every file's sha256 matches the manifest, and the file list matches it exactly (no extra or
# missing file). Both lists are sorted with LC_ALL=C so the result does not depend on the locale.
#
# Usage: bash scripts/verify-published-eval.sh [eval-dir] [manifest]
#   eval-dir  default: leetkob-eval
#   manifest  default: scripts/published-eval.sha256 beside this script
set -euo pipefail

dir="${1:-leetkob-eval}"
manifest="${2:-$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/published-eval.sha256}"
manifest="$(cd "$(dirname "$manifest")" && pwd)/$(basename "$manifest")"

cd "$dir"
sha256sum -c --quiet "$manifest"
# sha256sum -c ignores extra files: the file list must match the manifest too.
if ! diff <(find . -type f ! -name '*.sha256' | LC_ALL=C sort) <(cut -c67- "$manifest" | LC_ALL=C sort); then
  echo "::error::published eval set: file list differs from the manifest (< on disk, > in manifest)"
  exit 1
fi
echo "verify-published-eval: OK, $(wc -l <"$manifest") files match the manifest."
