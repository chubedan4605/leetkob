---
name: leetkob-checker-eval
description: >-
  Use when modifying `apps/checker` (sanitizer, `tree-sitter-cpp` hard rules,
  Gemini prompts, guardrails, or CLI) or running `scripts/eval.mjs`. Enforces
  0 false positives, Recall >= 90%, Unsure <= 20%, and zero problem hardcoding.
---

# LeeTKOB Constraint Checker & Eval Gate Workflow

Follow this procedure for all changes to `apps/checker` (Role R3, Features `E1`–`E8`).

## Architectural Invariants

1. **No Per-Problem Hardcoding**
   - Checker may ONLY read `statement.md`, `constraints.json`, and student `.cpp` files. Never branch on problem names or filenames (hidden eval set uses unseen problems).
2. **Line-Preserving Sanitization (`FAQ-06`)**
   - Strip all `//` and `/* ... */` comments and PII (names, student IDs) by replacing characters with spaces while keeping `\n` intact so 1-based line numbers match original student code 1:1.
3. **Deterministic Hard Rules First (`tree-sitter-cpp`)**
   - Constraints starting with `"Do not use"` or `"Do not call"` with backticked symbols MUST be resolved by `hard_rules.py` without calling the LLM.
   - Distinguish library calls (`std::sort`, `using namespace std`, aliases, `#define` macros) from student-defined functions (`void sort(...)`) to protect `0 trừ oan`.
4. **Gemini SDK & Structured Outputs (`google-genai`)**
   - Use official `google-genai` `client.interactions.create(...)` with `store=False` and JSON Schema `response_format` (default model: `gemini-3.1-flash-lite`).
   - Wrap code in `<student_code>...</student_code>` untrusted data fences.
   - **Never** let the model output a numeric score or deduction (`FAQ-11`).
5. **Guardrails (`FAQ-09`)**
   - Schema invalid → retry max 1 time, else `unsure` (`INVALID_SCHEMA`).
   - Evidence line out of range or text mismatch vs original line → `unsure` (`EVIDENCE_LINE_MISMATCH`).
   - Timeout → `unsure` (`TIMEOUT`); Lab cost >= budget → `unsure` (`COST_BUDGET_EXCEEDED`).

## Python Environment & Verification (NEVER `pip install` globally)

Always run via the local virtualenv `apps/checker/.venv`:

```powershell
# 1. Offline unit tests (zero LLM API cost)
apps\checker\.venv\Scripts\python.exe -m pytest apps/checker/tests -v

# 2. Generate JSONL predictions & enforce CI Eval Gate (0 FP, Recall >= 90%, Unsure <= 20%)
apps\checker\.venv\Scripts\python.exe -m leetkob_checker.cli `
  --dataset apps/checker/sample_dataset `
  --output apps/checker/sample_dataset/cli_out.tmp.jsonl `
  --provider mock
node scripts/eval.mjs `
  --dataset apps/checker/sample_dataset `
  --predictions apps/checker/sample_dataset/cli_out.tmp.jsonl
Remove-Item apps/checker/sample_dataset/cli_out.tmp.jsonl
```
