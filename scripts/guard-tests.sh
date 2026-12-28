#!/usr/bin/env bash
# Guard tests and eval data on pull requests: an existing protected file may only gain lines.
# A deleted or modified line, a deleted file or a renamed file fails the check, unless a human
# code owner added the label `test-change-approved` to the pull request.
#
# Env (set by CI): GITHUB_EVENT_NAME, GITHUB_BASE_REF, PR_LABELS (JSON array of label names).
# Local run: GITHUB_EVENT_NAME=pull_request GITHUB_BASE_REF=main bash scripts/guard-tests.sh
set -euo pipefail

APPROVAL_LABEL="test-change-approved"

if [ "${GITHUB_EVENT_NAME:-}" != "pull_request" ] || [ -z "${GITHUB_BASE_REF:-}" ]; then
  echo "guard-tests: not a pull request event, nothing to compare."
  exit 0
fi

# Exact label match inside the JSON array, e.g. ["docs","test-change-approved"].
if [[ "${PR_LABELS:-[]}" == *"\"${APPROVAL_LABEL}\""* ]]; then
  echo "::notice::guard-tests: label '${APPROVAL_LABEL}' is set on this pull request; changes to protected tests and eval data are allowed by a code owner's approval."
  exit 0
fi

base=$(git merge-base "origin/${GITHUB_BASE_REF}" HEAD)

is_protected() {
  case "$1" in
    *.test.ts | *.spec.ts) return 0 ;;
    apps/checker/tests/*) return 0 ;;
    apps/judge/attacks/*) return 0 ;;
    eval/custom_cases/labels.jsonl | eval/custom_cases/*/labels.jsonl) return 0 ;;
    apps/checker/dev_set/labels.jsonl) return 0 ;;
    scripts/eval.mjs) return 0 ;;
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
done < <(git diff -M --name-status "$base" HEAD)

# Modified files with removed or changed lines (numstat deletions > 0). "-" marks a binary diff.
while IFS=$'\t' read -r added deleted path; do
  [ -n "$path" ] || continue
  is_protected "$path" || continue
  # Only files that existed at the merge base; new files may be written freely.
  git cat-file -e "${base}:${path}" 2>/dev/null || continue
  [ -e "$path" ] || continue # deletions are reported above
  if [ "$deleted" = "-" ] || [ "$deleted" -gt 0 ]; then
    echo "::error file=${path}::protected file has deleted or modified lines (+${added} -${deleted})"
    echo "  M ${path} (+${added} -${deleted})"
    violations=$((violations + 1))
  fi
done < <(git diff --no-renames --numstat "$base" HEAD)

if [ "$violations" -gt 0 ]; then
  echo "guard-tests: ${violations} protected file(s) weakened since $(git rev-parse --short "$base")."
  echo "Only new tests or new lines may be added. A change to an existing test, fixture, eval label or"
  echo "file in leetkob-eval/ needs the label '${APPROVAL_LABEL}', added by a code owner after review."
  exit 1
fi

echo "guard-tests: OK, protected files only gained lines since $(git rev-parse --short "$base")."
