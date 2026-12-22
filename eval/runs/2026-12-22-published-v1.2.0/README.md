# Real-model run on the published dev set — PROMPT_VERSION v1.2.0 (PASS)

- Date: 2026-12-22 (first call 2026-12-22T05:35Z), local machine, checker at commit 3ffedb5.
- Command: `leetkob-check --dataset leetkob-eval --output predictions.jsonl --call-log call-log.jsonl` (LLM_MIN_INTERVAL_SECONDS=4.5, LLM_TIMEOUT_SECONDS=15), then `node leetkob-eval/eval.mjs --data leetkob-eval --predictions predictions.jsonl --json eval-summary.json`.
- Model: gemini-3.1-flash-lite (v1beta). 39 model calls, total cost $0.0164 (checker-stderr.log; one line per call with the Gemini response id in call-log.jsonl).
- Result (eval-report.txt, published eval.mjs exit 0, **PASS**): 0 wrongful deductions, recall 100.0% (37/37), unsure 1.0% (1/102, a model timeout).
- Previous run with v1.1.0 (red, 2 wrongful): ../2026-12-22-published-v1.1.0/.
- Timed-out calls are logged with cost_usd null; the provider may still bill them, so the total is a lower bound.
- Prompt rules 7–8 (v1.2.0) were written after the v1.1.0 wrongful deductions on this same published set, so this PASS is dev-set evidence, not held-out evidence.
