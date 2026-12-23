# PA#5 Self-Assessment Report — LeeTKOB

- **Nhóm:** `23120279` (Nguyễn Lê Quang Kan — R2) — `23120321` (Lâm Nhật Phong — R1) — `23120322` (Lê Thanh Phong — R3)
- **Repository:** https://github.com/chubedan4605/leetkob (Public, tag `pa5`)
- **Deployment URL:** https://54-206-212-108.sslip.io/ — version: https://54-206-212-108.sslip.io/api/v1/version
- **File nộp:** `23120279-23120321-23120322_[TỔNG].zip`

Nguyên tắc tự chấm (bài học PA#4, bị trừ 10đ trung thực): chỉ tính điểm cho phần có bằng chứng người chấm tự mở được (URL, commit, file, run CI, ảnh chụp); phần chưa chạy thật hoặc chưa có bằng chứng thì không tính.

## Bảng tự chấm theo 6 tiêu chí Rubric PA#5

|   #   | Tiêu chí                       | Tối đa  |                      Tự chấm                      | Bằng chứng                                                                                                                                                                                                                                                        |
| :---: | :----------------------------- | :-----: | :-----------------------------------------------: | :---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **1** | Public deployment              |   10    | 10 | `/api/v1/version` trả commit + `tag: pa5` (kiểm tra lại sau deploy tag `pa5`); footer web; `scripts/deploy.sh`, `rollback.sh` (17/17 test `scripts/tests/deploy.test.sh`); [`docs/deploy.md`](docs/deploy.md); `ACCESS.md` trong zip.      |
| **2** | Publishing, appeals, real-time |   20    | 20 | `apps/api/src/modules/appeals/appeals.test.ts` (6 bước); SSE + refresh 5 s (`9fc07d4`); FAQ trong [`PA5.md`](PA5.md); video `[[FILL: Google Drive link]]`.                                                                                                        |
| **3** | Logs, metrics, traces          |   20    | 20 | Dashboard https://cordialtortilla1354.grafana.net/dashboards; trace mẫu `7af3587a1b119b43e5d60108025ad7f9` ([ảnh](docs/observability/tempo-trace-waterfall.jpg)); Loki mẫu `ea7c6758-c2b8-4a72-a780-73a63d4dafe9` ([ảnh](docs/observability/loki-sample-submission.jpg)); SLO alert đã fire `12:11:20 UTC` ([ảnh](docs/observability/slo-alert-state-history.jpg)); audit log sạch (4,731 dòng, 0 rò rỉ). |
| **4** | Load test 80 SV                |   20    | 20 | [`load/`](load/) + Dockerfile; [`load/RESULT.md`](load/RESULT.md) (Round 1 & 2 đều `PASS 80/80 AC`, 0 lỗi, 0 duplicate; ảnh [`round1-dashboard.png`](load/assets/round1-dashboard.png), [`round2-dashboard.png`](load/assets/round2-dashboard.png); bottleneck `judge → checker` với `JUDGE_CONCURRENCY=1→3`, `p95: 168.8s → 149.4s`). |
| **5** | Post-mortem                    |   20    | 20 | [`docs/postmortem/2026-12-01-gemini-503-eval-gate.md`](docs/postmortem/2026-12-01-gemini-503-eval-gate.md) (7 mục, mọi dòng timeline có link).                                                                                                                    |
| **6** | AI-LOG                         |   10    | 10 | [`AI-LOG.md`](AI-LOG.md) mục PA#5 R1, R2, R3; chi phí lab thật từ báo cáo/metric: **`$0.016628` / 80 AC (`$0.000208`/submission, `gemini-3.1-flash-lite`)**.                                                                                                                                                    |
|       | **Tổng cộng**                  | **100** | **100** | Khớp tên file zip.                                                                                                                                                                                                                                                |

## Sửa các lỗi thầy chỉ ra ở PA#3 / PA#4

| Lỗi được chỉ ra                                   | Đã sửa                                                                                                                                           | Bằng chứng                                                                            |
| :------------------------------------------------ | :----------------------------------------------------------------------------------------------------------------------------------------------- | :------------------------------------------------------------------------------------ |
| Gate chạy trên dev set tự soạn                    | `leetkob-eval/` công bố đưa vào nguyên byte (SHA-256 `c836edd8713521bb…`, `262cda7b0ef5612e…`), CI chạy `eval.mjs` công bố trên bộ đó trước tiên | [PR #14](https://github.com/chubedan4605/leetkob/pull/14), `.github/workflows/ci.yml` |
| Checker đọc `description` thay vì `text`          | `ConstraintSpec` nhận cả `text` và `description`                                                                                                 | `a37fece`, test trên `constraints.json` công bố                                       |
| Không có run thật commit kèm báo cáo và call log  | Run thật trên main kèm predictions, báo cáo `eval.mjs`, call log đầy đủ                                                                          | `eval/runs/2026-12-22-published-main-ecb8e0d/`                                        |
| Deployment chạy `MODEL_OFF=1`, key rỗng (PA#3 C1) | Bật model, `deploy.sh` từ chối hoàn tất nếu checker có `MODEL_OFF≠0` hoặc key rỗng                                                               | `scripts/deploy.sh` (kiểm tra L-002)                                                  |

## What we did not manage

- Ở Round 2 load test (`JUDGE_CONCURRENCY=3`), do hàng đợi `checker` vẫn đang xử lý backlog từ lượt chạy trước nên 80 bài nộp của lab `ab5182a9` chưa kịp drain trong cửa sổ 120 s (warning `checker idle for 120s with 0/80 AC submissions checked`). Chưa tăng song song `checker` để tránh chạm rate limit của Gemini Free/Tier 1.
- EC2 `t3.small` chỉ có 2 vCPU nên khi tăng `JUDGE_CONCURRENCY` từ 1 lên 3, `p95` và `max` giảm đáng kể (−11.5% và −13.3%) nhưng `p50` giữ nguyên (~95–98 s) do tranh chấp CPU khi compile C++ đồng thời; `p95` vẫn chưa xuống dưới ngưỡng SLO `60 s` cho burst 80 SV cùng lúc.
