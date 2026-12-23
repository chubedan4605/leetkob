# PA#5 Self-Assessment Report — LeeTKOB

- **Nhóm:** `23120279` (Nguyễn Lê Quang Kan — R2) — `23120321` (Lâm Nhật Phong — R1) — `23120322` (Lê Thanh Phong — R3)
- **Repository:** https://github.com/chubedan4605/leetkob (Public, tag `pa5`)
- **Deployment URL:** https://54-206-212-108.sslip.io/ — version: https://54-206-212-108.sslip.io/api/v1/version
- **File nộp:** `23120279-23120321-23120322_[TỔNG].zip`

Nguyên tắc tự chấm (bài học PA#4, bị trừ 10đ trung thực): chỉ tính điểm cho phần có bằng chứng người chấm tự mở được (URL, commit, file, run CI, ảnh chụp); phần chưa chạy thật hoặc chưa có bằng chứng thì không tính.

## Bảng tự chấm theo 6 tiêu chí Rubric PA#5

|   #   | Tiêu chí                       | Tối đa  |                      Tự chấm                      | Bằng chứng                                                                                                                                                                                                                                                        |
| :---: | :----------------------------- | :-----: | :-----------------------------------------------: | :---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **1** | Public deployment              |   10    | `[[FILL: score at tag time, only with evidence]]` | `/api/v1/version` trả commit + `tag: pa5` `[[FILL: output of /api/v1/version after tag pa5 deploy]]`; footer web; `scripts/deploy.sh`, `rollback.sh` (17/17 test `scripts/tests/deploy.test.sh`); [`docs/deploy.md`](docs/deploy.md); `ACCESS.md` trong zip.      |
| **2** | Publishing, appeals, real-time |   20    | `[[FILL: score at tag time, only with evidence]]` | `apps/api/src/modules/appeals/appeals.test.ts` (6 bước); SSE + refresh 5 s (`9fc07d4`); FAQ trong [`PA5.md`](PA5.md); video `[[FILL: Google Drive link]]`.                                                                                                        |
| **3** | Logs, metrics, traces          |   20    | `[[FILL: score at tag time, only with evidence]]` | Dashboard `[[FILL: dashboard URL]]`; trace mẫu `[[FILL: traceId of the demo submission]]`; SLO + alert đã fire `[[FILL: firing time UTC + state-history screenshot path]]`; audit log sạch (`scripts/audit-log-hygiene.mjs`, test `error-log-redaction.test.ts`). |
| **4** | Load test 80 SV                |   20    | `[[FILL: score at tag time, only with evidence]]` | [`load/`](load/) + Dockerfile; [`load/RESULT.md`](load/RESULT.md) `[[FILL: load-test numbers, dashboard screenshot, saturation point]]`.                                                                                                                          |
| **5** | Post-mortem                    |   20    | `[[FILL: score at tag time, only with evidence]]` | [`docs/postmortem/2026-12-01-gemini-503-eval-gate.md`](docs/postmortem/2026-12-01-gemini-503-eval-gate.md) (7 mục, mọi dòng timeline có link).                                                                                                                    |
| **6** | AI-LOG                         |   10    | `[[FILL: score at tag time, only with evidence]]` | [`AI-LOG.md`](AI-LOG.md) mục PA#5 R1, R2, R3; chi phí lab thật từ metric `[[FILL: measured lab cost in USD]]`.                                                                                                                                                    |
|       | **Tổng cộng**                  | **100** |        `[[FILL: total of the six scores]]`        | Khớp tên file zip.                                                                                                                                                                                                                                                |

## Sửa các lỗi thầy chỉ ra ở PA#3 / PA#4

| Lỗi được chỉ ra                                   | Đã sửa                                                                                                                                           | Bằng chứng                                                                            |
| :------------------------------------------------ | :----------------------------------------------------------------------------------------------------------------------------------------------- | :------------------------------------------------------------------------------------ |
| Gate chạy trên dev set tự soạn                    | `leetkob-eval/` công bố đưa vào nguyên byte (SHA-256 `c836edd8713521bb…`, `262cda7b0ef5612e…`), CI chạy `eval.mjs` công bố trên bộ đó trước tiên | [PR #14](https://github.com/chubedan4605/leetkob/pull/14), `.github/workflows/ci.yml` |
| Checker đọc `description` thay vì `text`          | `ConstraintSpec` nhận cả `text` và `description`                                                                                                 | `a37fece`, test trên `constraints.json` công bố                                       |
| Không có run thật commit kèm báo cáo và call log  | Run thật trên main kèm predictions, báo cáo `eval.mjs`, call log đầy đủ                                                                          | `eval/runs/2026-12-22-published-main-ecb8e0d/`                                        |
| Deployment chạy `MODEL_OFF=1`, key rỗng (PA#3 C1) | Bật model, `deploy.sh` từ chối hoàn tất nếu checker có `MODEL_OFF≠0` hoặc key rỗng                                                               | `scripts/deploy.sh` (kiểm tra L-002)                                                  |

## What we did not manage

`[[FILL: honest list at tag time]]`
