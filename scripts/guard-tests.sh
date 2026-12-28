#!/usr/bin/env bash
# Guard tests and eval data on pull requests: an existing protected file may only gain lines.
# A deleted or modified line, a deleted file or a renamed file fails the check, unless a human
# code owner added the label `test-change-approved` to the pull request.
#
# The authoritative run is .github/workflows/guard-tests.yml (pull_request_target): it runs the
# BASE branch's copy of this script and manifest, and reads the PR head only as git data
# (never executed, installed or sourced), so a PR cannot weaken the guard that judges it.
# This script and its workflow must be a required status check on main.
#
# Known limits (not solved here):
# - Pure additions still pass: adding `.skip`, `return;` or an early exit to a test only adds lines.
# - Anyone with triage rights can add the label unless branch protection or rulesets restrict it.
# - A change to guard-tests.yml or this script only takes effect after it is merged to main,
#   because pull_request_target always runs the base branch's copy.
#
# Env:
#   GITHUB_EVENT_NAME  pull_request or pull_request_target; anything else exits 0.
#   GITHUB_BASE_REF    base branch name (default base ref: origin/$GITHUB_BASE_REF).
#   GUARD_BASE         commit-ish of the base branch tip (overrides origin/$GITHUB_BASE_REF).
#   GUARD_HEAD         commit-ish of the PR head (default HEAD). Read with git only.
#   PR_LABELS          JSON array of label names, e.g. ["docs","test-change-approved"].
# Local run: GITHUB_EVENT_NAME=pull_request GITHUB_BASE_REF=main bash scripts/guard-tests.sh
set -euo pipefail

APPROVAL_LABEL="test-change-approved"

case "${GITHUB_EVENT_NAME:-}" in
  pull_request | pull_request_target) ;;
  *)
    echo "guard-tests: not a pull request event, nothing to compare."
    exit 0
    ;;
esac

# Exact match of one array element (jq), so a label such as `x"test-change-approved` does not count.
if jq -e --arg l "$APPROVAL_LABEL" 'type == "array" and index($l) != null' <<<"${PR_LABELS:-[]}" >/dev/null; then
  echo "::notice::guard-tests: label '${APPROVAL_LABEL}' is set on this pull request; changes to protected tests and eval data are allowed by a code owner's approval."
  exit 0
fi

base_tip="${GUARD_BASE:-}"
if [ -z "$base_tip" ]; then
  [ -n "${GITHUB_BASE_REF:-}" ] || { echo "::error::guard-tests: set GUARD_BASE or GITHUB_BASE_REF"; exit 2; }
  base_tip="origin/${GITHUB_BASE_REF}"
fi
head=$(git rev-parse --verify "${GUARD_HEAD:-HEAD}^{commit}")
base=$(git merge-base "$base_tip" "$head")

is_protected() {
  case "$1" in
    *.test.ts | *.spec.ts | *.test.mjs) return 0 ;;
    apps/checker/tests/*) return 0 ;;
    apps/judge/attacks/*) return 0 ;;
    apps/judge/src/attacks-runner.ts) return 0 ;; # expected verdicts of the live sandbox suite
    apps/checker/dev_set/*) return 0 ;;           # labels, tests (*.in/*.out), solutions
    eval/custom_cases/*) return 0 ;;              # labels, tests (*.in/*.out), solutions
    scripts/eval.mjs) return 0 ;;
    scripts/guard-tests.sh | scripts/verify-published-eval.sh | scripts/published-eval.sha256) return 0 ;;
    .github/workflows/*) return 0 ;;
    leetkob-eval/*) return 0 ;;
  esac
  return 1
}

violations=0

# Deleted (D) or renamed (R) files: the old path no longer exists as it was.
while IFS=$'\t' read -r status path _; do
  case "$status" in
    D | R*)
      if is_protected "$path"; then
        echo "::error file=${path}::protected file deleted or renamed (status ${status})"
        echo "  ${status} ${path}"
        violations=$((violations + 1))
      fi
      ;;
  esac
done < <(git diff -M --name-status "$base" "$head")

# Modified files with removed or changed lines (numstat deletions > 0). "-" marks a binary diff.
while IFS=$'\t' read -r added deleted path; do
  [ -n "$path" ] || continue
  is_protected "$path" || continue
  # Only files that existed at the merge base; new files may be written freely.
  git cat-file -e "${base}:${path}" 2>/dev/null || continue
  git cat-file -e "${head}:${path}" 2>/dev/null || continue # deletions are reported above
  if [ "$deleted" = "-" ] || [ "$deleted" -gt 0 ]; then
    echo "::error file=${path}::protected file has deleted or modified lines (+${added} -${deleted})"
    echo "  M ${path} (+${added} -${deleted})"
    violations=$((violations + 1))
  fi
done < <(git diff --no-renames --numstat "$base" "$head")

if [ "$violations" -gt 0 ]; then
  echo "guard-tests: ${violations} protected file(s) weakened since $(git rev-parse --short "$base")."
  echo "Only new tests or new lines may be added. A change to an existing test, fixture, eval label,"
  echo "guard script, workflow or file in leetkob-eval/ needs the label '${APPROVAL_LABEL}', added by a"
  echo "code owner after review."
  exit 1
fi

echo "guard-tests: OK, protected files only gained lines since $(git rev-parse --short "$base")."
