# Real-model run on the published dev set — PROMPT_VERSION v1.1.0 (RED)

- Date: 2026-12-22, started 05:31 UTC (12:31 UTC+7), local machine, commit a37fece + the run files.
- Command: `leetkob-check --dataset leetkob-eval --output predictions.jsonl --call-log call-log.jsonl` (LLM_MIN_INTERVAL_SECONDS=4.5, LLM_TIMEOUT_SECONDS=15), then `node leetkob-eval/eval.mjs --data leetkob-eval --predictions predictions.jsonl --json eval-summary.json`.
- Model: gemini-3.1-flash-lite (v1beta). 39 model calls, total cost $0.0153 (checker-stderr.log, call-log.jsonl).
- Result (eval-report.txt, published eval.mjs exit 1): **2 wrongful deductions** (reverse-words/s02 C2, reverse-words/s04 C2), recall 94.6% (35/37), unsure 2.0% (2/102).
- Cause: the model treated the variable that reads each input word as "a second buffer". Fixed in the checker prompt (next commit), never in the data.
- Timed-out calls are logged with cost_usd null; the provider may still bill them, so the total is a lower bound.
