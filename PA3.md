# PA#3 — LeeTKOB prototype

> Các mục URL triển khai, tài khoản kiểm thử và link CI do các thành viên còn lại bổ sung.

## Dev-set eval run (checker)

- **Predictions:** [`eval/runs/2026-11-dev/predictions.jsonl`](eval/runs/2026-11-dev/predictions.jsonl) (52 dòng, một dòng cho mỗi cặp bài giải × ràng buộc)
- **Summary:** [`eval/runs/2026-11-dev/eval-summary.txt`](eval/runs/2026-11-dev/eval-summary.txt) — output của `scripts/eval.mjs` + metadata (model, `PROMPT_VERSION=v1.1.0`, chi phí)
- **Kết quả:** trừ oan **0** · recall có bằng chứng đúng **93,8%** (30/32) · unsure **3,8%** (2/52, cả hai là `TIMEOUT`)
- **Model:** `gemini-3.1-flash-lite`, tổng chi phí ~0,0094 USD
- **Lệnh tái lập:** `leetkob-check --dataset apps/checker/dev_set --output <file>` rồi `node scripts/eval.mjs --dataset apps/checker/dev_set --predictions <file>`; hoặc qua Docker: `docker build -t leetkob-checker apps/checker` rồi `docker run --rm -e GEMINI_API_KEY -v $PWD/apps/checker/dev_set:/data:ro -v $PWD/out:/out leetkob-checker --dataset /data --output /out/pred.jsonl`. Tắt mô hình: `MODEL_OFF=1`.
- **CI run:** _(link run CI xanh trên PR/main — bổ sung sau khi push)_

### Cần biết khi đọc con số này

- **Dev set do nhóm tự viết** (`apps/checker/dev_set/`, 3 bài, 30 lời giải, 52 cặp: 32 vi phạm / 20 hợp lệ), không phải dev set của giảng viên; cùng người viết prompt nên đây là số đo tự chấm, n nhỏ — một cặp sai làm recall đổi ~3 điểm.
- **CI có hai lớp chặn:** (1) chạy `leetkob-check` với `MODEL_OFF=1` — chỉ kiểm tra luật cứng + guardrail, không kiểm tra mô hình; (2) chấm lại file predictions đã commit và chặn khi có trừ oan (recall/unsure chỉ báo cáo ở PA#3), đồng thời báo đỏ nếu `PROMPT_VERSION` đổi mà chưa chạy lại.
- Mọi lời giải trong dev set đã được compile và chạy đúng test (`scripts/check-dev-set.sh`, cũng chạy trong CI).
