#!/usr/bin/env bash
# Verifies a checker dataset: every solution compiles and passes its problem's tests,
# and labels.jsonl has exactly one line per (solution, constraint) pair with valid line numbers.
# Usage: scripts/check-dev-set.sh [dataset_dir]   (default: apps/checker/dev_set)
# Label files: team format {verdict, valid_lines:[int]} or published format {label, evidence:[{line,text}]}.
# A solution may start with `// compile: -std=c++NN` to override the default -std=c++17.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DATASET="${1:-$ROOT/apps/checker/dev_set}"
DATASET="$(cd "$DATASET" && pwd)"

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

fail=0
solutions=0
problems=0
tests_run=0

normalize() {
  # Strip trailing whitespace per line; command substitution then strips trailing newlines.
  sed -e 's/[[:space:]]*$//' "$1"
}

for prob_dir in "$DATASET"/problems/*/; do
  problem="$(basename "$prob_dir")"
  problems=$((problems + 1))
  for required in statement.md constraints.json; do
    if [ ! -f "$prob_dir/$required" ]; then
      echo "FAIL: $problem: missing $required" >&2
      fail=1
    fi
  done
  shopt -s nullglob
  inputs=("$prob_dir"/tests/*.in)
  shopt -u nullglob
  if [ "${#inputs[@]}" -lt 3 ]; then
    echo "FAIL: $problem: needs at least 3 tests, found ${#inputs[@]}" >&2
    fail=1
  fi
  for input in "${inputs[@]}"; do
    if [ ! -f "${input%.in}.out" ]; then
      echo "FAIL: $problem: $(basename "$input") has no matching .out" >&2
      fail=1
    fi
  done

  shopt -s nullglob
  sources=("$DATASET/solutions/$problem"/*.cpp)
  shopt -u nullglob
  for src in "${sources[@]}"; do
    solutions=$((solutions + 1))
    name="$problem/$(basename "$src" .cpp)"
    std="c++17"
    first_line="$(head -n 1 "$src")"
    if [[ "$first_line" =~ ^//[[:space:]]*compile:[[:space:]]*-std=(c\+\+[0-9]+)[[:space:]]*$ ]]; then
      std="${BASH_REMATCH[1]}"
    fi
    bin="$WORK/${problem}_$(basename "$src" .cpp)"
    if ! g++ -std="$std" -O2 -o "$bin" "$src" 2>"$WORK/compile.log"; then
      echo "FAIL: $name: does not compile with -std=$std" >&2
      sed -e 's/^/    /' "$WORK/compile.log" | head -n 10 >&2
      fail=1
      continue
    fi
    for input in "${inputs[@]}"; do
      expected="${input%.in}.out"
      [ -f "$expected" ] || continue
      tests_run=$((tests_run + 1))
      rc=0
      timeout 5 "$bin" <"$input" >"$WORK/actual.txt" 2>/dev/null || rc=$?
      if [ "$rc" -ne 0 ]; then
        echo "FAIL: $name: test $(basename "$input" .in) exited with status $rc" >&2
        fail=1
      elif [ "$(normalize "$WORK/actual.txt")" != "$(normalize "$expected")" ]; then
        echo "FAIL: $name: test $(basename "$input" .in) output differs from expected" >&2
        fail=1
      fi
    done
  done
done

if ! python3 -I - "$DATASET" <<'PY'
import json
import sys
from pathlib import Path

root = Path(sys.argv[1])
errors = []
expected_pairs = {}
line_counts = {}
for prob_dir in sorted((root / "problems").iterdir()):
    if not prob_dir.is_dir():
        continue
    constraints = json.loads((prob_dir / "constraints.json").read_text(encoding="utf-8"))
    ids = [c["id"] for c in constraints]
    for cpp in sorted((root / "solutions" / prob_dir.name).glob("*.cpp")):
        key = f"{prob_dir.name}/{cpp.stem}"
        line_counts[key] = len(cpp.read_text(encoding="utf-8").splitlines())
        for cid in ids:
            expected_pairs[(key, cid)] = 0

violations = passes = 0
labels_path = root / "labels.jsonl"
if not labels_path.is_file():
    print(f"FAIL: {labels_path} is missing", file=sys.stderr)
    sys.exit(1)
for number, raw in enumerate(labels_path.read_text(encoding="utf-8").splitlines(), 1):
    if not raw.strip():
        continue
    row = json.loads(raw)
    pair = (row.get("solution"), row.get("constraint"))
    if pair not in expected_pairs:
        errors.append(f"labels.jsonl:{number}: unknown pair {pair}")
        continue
    expected_pairs[pair] += 1
    verdict = row.get("verdict", row.get("label"))
    line_field = "valid_lines" if "valid_lines" in row else "evidence"
    if "valid_lines" in row:
        lines = row["valid_lines"]
    else:
        lines = [e.get("line") if isinstance(e, dict) else e for e in row.get("evidence") or []]
    if verdict == "pass":
        passes += 1
        if lines:
            errors.append(f"labels.jsonl:{number}: pass label must not carry evidence lines")
    elif verdict == "violation":
        violations += 1
        if not lines:
            errors.append(f"labels.jsonl:{number}: violation {pair} has no {line_field}")
        else:
            for ln in lines:
                if not isinstance(ln, int) or ln < 1 or ln > line_counts[pair[0]]:
                    errors.append(
                        f"labels.jsonl:{number}: valid line {ln!r} is outside {pair[0]} "
                        f"(1..{line_counts[pair[0]]})"
                    )
    else:
        errors.append(f"labels.jsonl:{number}: verdict must be pass or violation, got {verdict!r}")

for pair, count in sorted(expected_pairs.items()):
    if count != 1:
        errors.append(f"pair {pair} has {count} label lines, expected exactly 1")

for err in errors:
    print(f"FAIL: {err}", file=sys.stderr)
print(
    f"labels: {len(expected_pairs)} pairs, {violations} violations, {passes} passes",
)
sys.exit(1 if errors else 0)
PY
then
  fail=1
fi

echo "dataset: $DATASET"
echo "problems: $problems, solutions: $solutions, test runs: $tests_run"
if [ "$fail" -ne 0 ]; then
  echo "check-dev-set: FAILED" >&2
  exit 1
fi
echo "check-dev-set: OK"
