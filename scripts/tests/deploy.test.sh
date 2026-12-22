#!/usr/bin/env bash
# Local harness for scripts/deploy.sh: runs it piped through `bash -s` (as deploy-remote.sh does)
# in a throwaway git repo, with stub docker/pnpm/sudo/curl/sleep that swallow stdin like the real tools.
#   scripts/tests/deploy.test.sh                 # tests scripts/deploy.sh
#   DEPLOY_SH=/path/to/old-deploy.sh scripts/tests/deploy.test.sh   # e.g. to see the old script fail
set -uo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DEPLOY_SH="${DEPLOY_SH:-$HERE/../deploy.sh}"
T="$(mktemp -d)"
trap 'rm -rf "$T"' EXIT
pass=0 fail=0
check() { # check <name> <condition exit code>
  if [ "$2" = 0 ]; then pass=$((pass + 1)); echo "ok   $1"; else fail=$((fail + 1)); echo "FAIL $1"; fi
}

# --- stubs: every one consumes stdin, like `docker compose exec` does ---
mkdir "$T/bin"
cat > "$T/bin/docker" <<'EOF'
#!/usr/bin/env bash
cat > /dev/null
case " $* " in
  *" exec "*) case "$*" in *MODEL_OFF*) printf %s "$STUB_MODEL_OFF" ;; *) echo "$STUB_KEY" ;; esac ;;
esac
EOF
for c in pnpm sudo; do printf '#!/usr/bin/env bash\ncat > /dev/null\n' > "$T/bin/$c"; done
printf '#!/usr/bin/env bash\n:\n' > "$T/bin/sleep"
cat > "$T/bin/curl" <<'EOF'
#!/usr/bin/env bash
cat > /dev/null
case "$*" in
  *"-w"*) printf %s "${STUB_LABS_CODE:-401}" ;;
  *) printf '{"commit":"%s"}' "$(git rev-parse HEAD)" ;;
esac
EOF
chmod +x "$T"/bin/*

# --- repo: origin with tag old (no version module), tag new + origin/main (version module); local main is stale at old ---
git init -q --bare "$T/origin.git"
git clone -q "$T/origin.git" "$T/w" 2> /dev/null
cd "$T/w"
git config user.email t@t && git config user.name t
mkdir -p apps/api/src/modules/labs
echo a > apps/api/src/modules/labs/a.txt
git add . && git commit -qm old && git branch -M main && git tag old && git push -q origin main old
mkdir -p apps/api/src/modules/version
echo b > apps/api/src/modules/version/b.txt
git add . && git commit -qm new && git tag new && git push -q origin main new
OLD="$(git rev-parse old)" NEW="$(git rev-parse new)"
git reset -q --hard old # local main is now stale at old; origin/main is at new
echo 'DOMAIN=' > .env
export PATH="$T/bin:$PATH"

# run <ref> [model_off] [key]: pipe the script through bash -s, like deploy-remote.sh
run() {
  STUB_MODEL_OFF="${2:-0}" STUB_KEY="${3:-set}" bash -s "$1" < "$DEPLOY_SH" > "$T/out" 2>&1
  RC=$?
}
head_is() { [ "$(git rev-parse HEAD)" = "$1" ]; }

run new 1 set
check "MODEL_OFF=1 exits non-zero" "$([ "$RC" != 0 ]; echo $?)"
check "MODEL_OFF=1 prints refusal" "$(grep -q 'FAILED: checker needs' "$T/out"; echo $?)"

run new 0 empty
check "empty key exits non-zero" "$([ "$RC" != 0 ]; echo $?)"

run new 0 set
check "model on exits 0" "$([ "$RC" = 0 ]; echo $?)"
check "model on prints OK line" "$(grep -q '^OK: ' "$T/out"; echo $?)"
check "version check passes on new tree" "$(head_is "$NEW"; echo $?)"

# rollback target: .deploy/previous survives a redeploy of the same commit
echo "$OLD" > .deploy/previous
run new 0 set
check "same-commit redeploy keeps .deploy/previous" "$([ "$(cat .deploy/previous)" = "$OLD" ]; echo $?)"

# branch resolves to origin/main (NEW), not the stale local main (OLD)
git checkout -q --detach old
run main 0 set
check "branch resolves to origin/<branch>, not stale local" "$(head_is "$NEW"; echo $?)"
check "previous recorded when commit moves" "$([ "$(cat .deploy/previous)" = "$OLD" ]; echo $?)"

# unknown ref refused, previous and HEAD untouched
run nosuchref
check "unknown ref refused" "$([ "$RC" != 0 ] && grep -q 'not a tag' "$T/out"; echo $?)"
check "refused ref keeps previous" "$([ "$(cat .deploy/previous)" = "$OLD" ]; echo $?)"

# rollback to a pre-PA5 tree: no /api/v1/version, fallback health + model check still run
run old 0 set
check "pre-PA5 rollback exits 0" "$([ "$RC" = 0 ]; echo $?)"
check "pre-PA5 rollback uses fallback health" "$(grep -q 'fallback health check' "$T/out"; echo $?)"
run old 1 set
check "pre-PA5 rollback still checks the model" "$([ "$RC" != 0 ]; echo $?)"
STUB_LABS_CODE=502 run old 0 set
check "pre-PA5 fallback fails on 5xx" "$([ "$RC" != 0 ]; echo $?)"

# history: UTC time, from -> to, result
check "history has ok and FAILED lines" "$(grep -q ' ok$' .deploy/history && grep -q 'FAILED(exit' .deploy/history; echo $?)"

# lock
git checkout -q --detach new
flock .deploy/lock /bin/sleep 3 &
/bin/sleep 0.3
run new 0 set
check "concurrent deploy refused by lock" "$([ "$RC" != 0 ] && grep -q 'another deploy' "$T/out"; echo $?)"
wait

echo "passed $pass, failed $fail"
[ "$fail" = 0 ]
