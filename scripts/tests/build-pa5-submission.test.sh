#!/usr/bin/env bash
# Local harness for scripts/build-pa5-submission.mjs: runs a copy of it in a throwaway git repo
# (the script resolves the repo from its own location) and inspects the zip it builds.
#   scripts/tests/build-pa5-submission.test.sh
# Needs only bash, git, node, zip and unzip.
set -uo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SCRIPT="$HERE/../build-pa5-submission.mjs"
T="$(mktemp -d)"
trap 'rm -rf "$T"' EXIT
pass=0 fail=0
check() { # check <name> <condition exit code>
  if [ "$2" = 0 ]; then pass=$((pass + 1)); echo "ok   $1"; else fail=$((fail + 1)); echo "FAIL $1"; fi
}

R="$T/repo"
mkdir -p "$R/scripts"
cp "$SCRIPT" "$R/scripts/"
cd "$R" || exit 1
git init -q . && git config user.email t@t && git config user.name t
echo "# ok" > PA5.md
echo "# ok" > SELF_ASSESSMENT_REPORT.md
echo "KEY=" > .env.example
printf 'ACCESS.md\n.env\nmarking.env\n*.pem\nnode_modules/\ndist/\n.venv/\nout/\n.deploy/\n' > .gitignore
git add -A && git commit -qm init && git tag pa5

# ignored/untracked junk that must never reach the zip
echo "user: grader" > ACCESS.md
echo "GEMINI_API_KEY=AIzaFAKE" > .env
echo X=1 > marking.env
echo k > dummy.pem
mkdir -p node_modules apps/api/dist .venv out .deploy
for f in node_modules/x apps/api/dist/x.js .venv/x out/x .deploy/x HANDOFF.md GOAL.md LESSONS.md DEBT.md; do echo 1 > "$f"; done

ZIP="$T/SUBMIT_PA5/23120279-23120321-23120322_87.zip"
node scripts/build-pa5-submission.mjs --total=87 > "$T/out.log" 2>&1
check "build exits 0" $?
[ -f "$ZIP" ]; check "zip named <team>_<total>.zip" $?

X="$T/x"
mkdir "$X" && unzip -q "$ZIP" -d "$X"
[ -f "$X/ACCESS.md" ]; check "ACCESS.md inside zip" $?
git -C "$X" tag -l pa5 | grep -qx pa5; check ".git present with tag pa5" $?
[ -z "$(git -C "$X" status --porcelain)" ]; check "extracted tree clean vs HEAD" $?
[ -f "$X/.env.example" ]; check ".env.example kept" $?
bad=$(cd "$X" && find . -path ./.git -prune -o \( -name '.env' -o -name 'marking.env' -o -name '*.pem' \
  -o -name node_modules -o -name dist -o -name .venv -o -name out -o -name .deploy \
  -o -name HANDOFF.md -o -name GOAL.md -o -name LESSONS.md -o -name DEBT.md \) -print)
[ -z "$bad" ]; check "no forbidden files in zip ($bad)" $?

# mistakes
rm -rf "$T/SUBMIT_PA5"
node scripts/build-pa5-submission.mjs --total=abc > /dev/null 2>&1; [ $? -ne 0 ]; check "non-numeric total fails" $?
echo "// x" >> PA5.md
node scripts/build-pa5-submission.mjs --total=87 > /dev/null 2>&1; [ $? -ne 0 ]; check "dirty tracked file fails" $?
git checkout -q PA5.md
mv ACCESS.md "$T/A.md"
node scripts/build-pa5-submission.mjs --total=87 > /dev/null 2>&1; [ $? -ne 0 ]; check "missing ACCESS.md fails" $?
mv "$T/A.md" ACCESS.md
echo "// x" >> PA5.md
node scripts/build-pa5-submission.mjs --total=87 --allow-untagged > /dev/null 2>&1; [ $? -ne 0 ]; check "dirty tree + --allow-untagged fails" $?
git checkout -q PA5.md
BASE="$(git rev-parse HEAD)"
mkdir -p load && printf 'a\n| x | [[FILL: round 1 numbers]] |\n' > load/RESULT.md
git add load/RESULT.md && git commit -qm marker && git tag -f pa5 > /dev/null
out="$(node scripts/build-pa5-submission.mjs --total=87 2>&1)"; rc=$?
[ $rc -ne 0 ] && grep -q 'load/RESULT.md:2' <<<"$out"; check "[[FILL: x]] in load/RESULT.md fails and names file:line" $?
git reset -q --hard "$BASE" && git tag -f pa5 > /dev/null
echo 'todo [[FILL]]' >> PA5.md && git commit -qam marker && git tag -f pa5 > /dev/null
out="$(node scripts/build-pa5-submission.mjs --total=87 2>&1)"; rc=$?
[ $rc -ne 0 ] && grep -q 'PA5.md:2' <<<"$out"; check "[[FILL]] in PA5.md fails and names file:line" $?
git reset -q --hard "$BASE" && git tag -f pa5 > /dev/null
echo k > secret.pem && git add -f secret.pem && git commit -qm pem && git tag -f pa5 > /dev/null
node scripts/build-pa5-submission.mjs --total=87 > /dev/null 2>&1; [ $? -ne 0 ]; check "tracked .pem fails" $?
git rm -q --cached secret.pem && mkdir -p apps/api/dist && git add -f apps/api/dist/x.js && git commit -qm dist && git tag -f pa5 > /dev/null
node scripts/build-pa5-submission.mjs --total=87 > /dev/null 2>&1; [ $? -ne 0 ]; check "tracked dist/ fails" $?

echo "$pass passed, $fail failed"
[ "$fail" = 0 ]
