# Post-mortem: Eval gate (real model) đỏ trên PR #4 vì Gemini 503/504 tạm thời

- Ngày xảy ra (dấu hiệu đầu tiên): 2026-12-01 22:47:01 +07 (15:47:01 UTC)
- Người viết: Lê Thanh Phong, ngày viết 2026-12-22
- Quy ước giờ: mọi mốc ghi `+07 / UTC`. Giờ lấy từ GitHub Actions API (`started_at`, `completed_at`, `created_at`), log của job, và `git log --format=%cI`. Các commit trích dẫn đều nằm trên `main`, chưa bị viết lại.

## 1. Summary

Lần chạy đầu tiên của cổng CI mới "Eval gate (real model)" trên PR #4 báo đỏ: Recall 68,8% (22/32) và Unsure 26,9% (14/52), tuy số trừ oan vẫn là 0. Nguyên nhân là `pipeline.py::_run_semantic_stage` biến mọi lỗi gọi Gemini thành `PROVIDER_ERROR` ngay lần đầu, không thử lại, nên các lỗi tạm thời 503/504 làm 14 cặp bị chuyển thành "unsure". Sau khi thêm cơ chế thử lại và ghi log theo mã lỗi (`6064c4f`), cùng bộ dev set đạt Recall 100% và PR #4 được merge.

## 2. Impact

- Ai: chỉ pipeline CI của PR #4 (nhánh `ci/pa4-real-model-gate`). Không có triển khai nào bị ảnh hưởng, không có bài của sinh viên nào bị chấm, vì cổng chạy trên dev set của nhóm.
- Điểm sai: không. Lần chạy đỏ có False Positives = 0, tức không có khoản trừ oan nào. Lỗi chỉ làm ca "vi phạm" bị hạ xuống "unsure", tức là bỏ sót chứ không trừ nhầm.
- Bao lâu: PR #4 không merge được từ lúc cổng đỏ (22:47:01 +07 ngày 12-01) đến khi lần chạy xanh kết thúc (15:22:35 +07 ngày 12-02), khoảng 16 giờ 36 phút. Phần lớn khoảng này là chờ push bản sửa (commit sửa có giờ 22:55:16 +07, nhưng lần chạy CI đầu tiên trên commit đó bắt đầu 15:14:32 +07 hôm sau). Chi phí gọi mô hình của lần đỏ: $0,0054 + $0,0014.
- Chặn merge: `main` bật branch protection; check bắt buộc là "Eval gate (real model)" (ảnh bên dưới, nhãn "Required", trạng thái failing). Ảnh cũng cho thấy PR còn bị chặn vì thiếu một review phê duyệt, nên cổng eval là một trong hai lý do chặn, không phải lý do duy nhất.
- Rủi ro tiềm ẩn: `worker.py` gọi cùng `check_submission_constraints` (`apps/checker/leetkob_checker/worker.py:17,120,297`). Mã không thử lại này đã có từ commit `85b1d73` (2026-11-29). Nếu Gemini trả 503 lúc chấm bài thật, ràng buộc ngữ nghĩa sẽ thành `unsure`, tức tăng việc cho TA duyệt tay. Hệ thống không thể vì lỗi này mà trừ oan điểm của ai.

![PR #4 bị chặn merge: Eval gate (real model) Required, failing](assets/pr4-blocked-2026-12-02.png)

## 3. Timeline

Mỗi dòng có bằng chứng ở cột cuối. "Job eval" = https://github.com/chubedan4605/leetkob/actions/runs/46682167398/job/142766214186 (lần đỏ) và https://github.com/chubedan4605/leetkob/actions/runs/46839487417/job/143316153876 (lần xanh). Số dòng log là số dòng trong log thô của job (`gh api repos/chubedan4605/leetkob/actions/jobs/<id>/logs`).

| # | +07 | UTC | Sự kiện | Bằng chứng |
|---|-----|-----|---------|------------|
| 1 | 2026-11-29 14:57:49 | 2026-11-29 07:57:49 | Lần chạy local trên dev set, Recall 93,8%, Unsure 2/52. Lỗi tạm thời của mô hình không xảy ra trong lần chạy này. | Commit [`85b1d73`](https://github.com/chubedan4605/leetkob/commit/85b1d73), file `eval/runs/2026-11-dev/eval-summary.txt` |
| 2 | 2026-12-01 22:32:24 | 2026-12-01 15:32:24 | Commit cổng CI chạy mô hình thật. | Commit [`51e6089`](https://github.com/chubedan4605/leetkob/commit/51e6089) |
| 3 | 22:41:39 | 15:41:39 | Mở PR #4; workflow run 46682167398 được tạo lúc 22:41:45 +07 (15:41:45 UTC). | [PR #4](https://github.com/chubedan4605/leetkob/pull/4) (`created_at` 15:41:39Z), [run 46682167398](https://github.com/chubedan4605/leetkob/actions/runs/46682167398) |
| 4 | 22:42:35 | 15:42:35 | Bước 12 "Run Checker on Dev Set (Real Model)" bắt đầu. | Job eval (đỏ), bước 12 `started_at` 15:42:35Z |
| 5 | 22:46:13 | 15:46:13 | Bước 12 xong mà vẫn "success". Log ghi `Model calls: 30` và `unsure PROVIDER_ERROR: 14`. Log không nói lỗi gì, vì mã khi đó không ghi mã lỗi. | Job eval (đỏ), log dòng 537-539 (15:46:13Z); `grep "provider error"` trên log đỏ không có dòng nào |
| 6 | 22:47:01 | 15:47:01 | Dấu hiệu đầu tiên: bước 14 "Eval Gate on Dev Set" thất bại. Eval in FP 0, Recall 68,8% (22/32), Unsure 26,9% (14/52), `RESULT: FAIL — CI Eval Gate blocked merge`, exit code 1. Bước 15-16 bị bỏ qua. | Job eval (đỏ), bước 14 `failure` 15:47:01Z; log dòng 590-594 |
| 7 | 22:47:05 | 15:47:05 | Run kết thúc ở trạng thái failure. | `GET /actions/runs/46682167398`: `conclusion: failure`, `updated_at` 15:47:05Z |
| 8 | 22:55:16 | 15:55:16 | Commit bản sửa: thử lại lỗi tạm thời, ghi log theo mã lỗi, dòng tổng kết "Provider errors". | Commit [`6064c4f`](https://github.com/chubedan4605/leetkob/commit/6064c4f) |
| 9 | 2026-12-02 15:14:23 | 2026-12-02 08:14:23 | Ảnh chụp PR #4: "Merging is blocked", Eval gate (real model) Required, failing; PR vẫn chỉ có 2 commit (chưa có `6064c4f`). Giờ lấy từ thời điểm sửa file ảnh, sai số vài giây. | [`assets/pr4-blocked-2026-12-02.png`](assets/pr4-blocked-2026-12-02.png) |
| 10 | 15:14:32 | 08:14:32 | Run xanh đầu tiên trên `6064c4f` được tạo (run 46839487417). | [Run 46839487417](https://github.com/chubedan4605/leetkob/actions/runs/46839487417), `head_sha` `6064c4f`, `created_at` 08:14:32Z |
| 11 | 15:15:25 | 08:15:25 | Dòng log thử lại đầu tiên: `provider error ServerError code=503 status=UNAVAILABLE attempt=1/4 retry_in=5s`. Đây là lần đầu thấy được 503 trong log. | Job eval (xanh), log, dấu thời gian 08:15:25Z |
| 12 | 15:20:34 | 08:20:34 | Một lần gọi bỏ cuộc sau 4 lần thử: `code=504 status=DEADLINE_EXCEEDED attempt=4/4 giving up`. | Job eval (xanh), log dòng 628 |
| 13 | 15:21:50 | 08:21:50 | Tổng kết bước dev set: `Model calls: 45`, `Total model cost: $0.0097`, `unsure PROVIDER_ERROR: 1`, `unsure TIMEOUT: 1`, `Provider errors: 503=11 504=6`. | Job eval (xanh), log dòng 655-659 |
| 14 | 15:22:14 | 08:22:14 | Eval dev set: FP 0, Recall 100,0% (32/32), Unsure 3,8% (2/52), PASS. Eval own cases: FP 0, Recall 100% (4/4), Unsure 0%, PASS. | Job eval (xanh), log dòng 712-715 và 734-737 |
| 15 | 15:22:35 | 08:22:35 | Job "Eval gate (real model)" kết thúc success (giải quyết). Run cập nhật lúc 08:22:36Z. | `GET /actions/runs/46839487417/jobs`: `completed_at` 08:22:35Z, `conclusion: success` |
| 16 | 15:26:27 | 08:26:27 | PR #4 được merge (người merge `LNP0806`), merge commit `f3505d7`. | [`f3505d7`](https://github.com/chubedan4605/leetkob/commit/f3505d7), `GET /pulls/4`: `merged_at` 08:26:28Z |

## 4. Detection

- Phát hiện bằng gì: chính cổng CI đỏ trên PR #4 (check bắt buộc "Eval gate (real model)"), do tôi thấy khi xem kết quả run, không phải do alert hay người dùng báo.
- Sau bao lâu: khoảng 14 phút 37 giây kể từ commit `51e6089` (22:32:24 → 22:47:01 +07), và 5 phút 16 giây kể từ lúc run bắt đầu (22:41:45 → 22:47:01). Về mã, lỗ hổng "không thử lại" có từ `85b1d73` (2026-11-29), nên nó nằm ẩn khoảng 2 ngày cho đến khi có lần chạy mô hình thật trong CI. Lần chạy local ngày 11-29 may mắn không gặp 503.
- Điểm yếu của cách phát hiện lần đó: log đỏ không cho biết mã lỗi (mục 3 dòng 5). Tôi phải suy ra nguyên nhân sau khi có log của lần xanh. Phải thêm log theo mã lỗi mới xác nhận được 503/504.
- Alert tiêu chí 3 hôm nay có bắt được không: chưa. Dashboard, SLO và alert của tiêu chí 3 (Grafana Cloud) chưa bật tính đến 2026-12-22; metric theo kết quả gọi mô hình mới ở trạng thái đang làm (mục 7, dòng 3). Khi metric `checker_model_calls_total{outcome}` có và alert "tỷ lệ gọi mô hình lỗi hoặc unsure vượt ngưỡng trong 5 phút" bật, sự cố này sẽ bị bắt: 14/30 lần gọi lỗi là 47%, xa ngưỡng. Ngoài ra, cổng CI ở đây vẫn là lớp chặn trước khi merge, và alert chỉ bổ sung cho đường chạy production.

## 5. Root cause

Cơ chế (không phải "lỗi người"):

1. `_run_semantic_stage` ở `51e6089` (`apps/checker/leetkob_checker/pipeline.py`, khối `except Exception as exc: return _provider_error(...)`, dòng 94-95 của phiên bản đó) bắt mọi exception từ provider và trả về `PROVIDER_ERROR` ngay lần đầu. Không phân biệt lỗi tạm thời (429, 500, 502, 503, 504) với lỗi vĩnh viễn, và không thử lại.
2. `_provider_error` chỉ ghi tên lớp exception vào lý do của finding (`type(exc).__name__`), và không có log nào ghi mã HTTP. Vì vậy trong log đỏ không có dòng nào cho biết lỗi gì (chứng cứ: dòng 5 của timeline).
3. Gemini (`gemini-3.1-flash-lite`, free tier) trả 503 UNAVAILABLE và 504 DEADLINE_EXCEEDED không đều. Chứng cứ trực tiếp: ngay hôm sau, với mã đã có log, cùng bộ dev set gặp `503=11 504=6` trong 45 lần gọi (dòng 13), và các lỗi đó hết sau khi thử lại (Recall 100%). Tôi không đọc được mã lỗi trong lần đỏ, nên "lần đỏ cũng là 503/504" là suy luận từ hành vi giống hệt (14/30 `PROVIDER_ERROR`, 0 sai khác về cấu hình), không phải quan sát trực tiếp.
4. Cổng đòi Recall >= 90% và Unsure <= 20%. Mỗi lỗi tạm thời biến một ràng buộc vi phạm thành "unsure, evidence count 0", nên 10 cặp mất Recall và Unsure lên 26,9%. Các cặp bị bỏ sót: `binary-search/s08::C2`, `sort-merge/s01,s04,s05,s09,s11::C2`, `sum-recursive/s02..s05::C1`.

Nguyên nhân gốc không phải là "Gemini hỏng" hay "tôi viết sai": là thiết kế đường gọi mô hình không chịu được lỗi tạm thời của một dịch vụ bên ngoài, và không có tín hiệu quan sát (log, đếm theo mã) để thấy điều đó. Lần chạy local 2026-11-29 (Recall 93,8%, Unsure 2) không cho thấy lỗi vì không gặp 503 khi chạy.

## 6. Fix

- Commit sửa: [`6064c4f`](https://github.com/chubedan4605/leetkob/commit/6064c4f) "fix(checker): retry transient model errors instead of giving up". Thử lại lỗi 429/500/502/503/504 tối đa 3 lần với chờ 5/10/20 giây (`LLM_TRANSIENT_RETRIES`, `LLM_RETRY_BASE_SECONDS`); log mỗi lần lỗi: lớp lỗi, `code`, `status`, `attempt=i/n`, `retry_in`; dòng tổng kết CLI `Provider errors: <mã>=<số>`.
- PR: [#4](https://github.com/chubedan4605/leetkob/pull/4), merge thành [`f3505d7`](https://github.com/chubedan4605/leetkob/commit/f3505d7).
- Kiểm tra bản sửa: (a) viết test trước: 7 test trong `apps/checker/tests/test_checker.py` và 2 test trong `apps/checker/tests/test_cli.py`; trước khi code là `2 failed, 33 passed, 8 errors`, sau khi code là `43 passed`; (b) kiểm tra đột biến: đặt mặc định `LLM_TRANSIENT_RETRIES` từ 3 về 0 thì `4 failed, 39 passed`, trong đó test thử lại lỗi 429 thất bại, khôi phục lại thì `43 passed` (xem `openspec/changes/pa4-eval-guardrails-human-gate/content/apply-report-S1-fix.md`); (c) chạy lại CI với mô hình thật: [run 46839487417](https://github.com/chubedan4605/leetkob/actions/runs/46839487417) cho Recall 100% (32/32), Unsure 3,8%, FP 0, PASS (timeline dòng 11-14).

## 7. Follow-up

| # | Hành động | Owner | Trạng thái | Liên kết |
|---|-----------|-------|------------|----------|
| 1 | Thử lại lỗi tạm thời 429/500/502/503/504 và ghi log theo mã lỗi (thay đổi cách phát hiện: lần sau log nói rõ lỗi gì) | Lê Thanh Phong | DONE | [`6064c4f`](https://github.com/chubedan4605/leetkob/commit/6064c4f), merge [`f3505d7`](https://github.com/chubedan4605/leetkob/commit/f3505d7) |
| 2 | Dòng tổng kết CLI `Provider errors: <mã>=<số>` để CI/đọc log thấy ngay số lỗi theo mã (thay đổi cách phát hiện) | Lê Thanh Phong | DONE | [`6064c4f`](https://github.com/chubedan4605/leetkob/commit/6064c4f); hiện trong log run xanh: `Provider errors: 503=11 504=6` |
| 3 | Log mỗi lần gọi mô hình (response id của Gemini, token, chi phí, độ trễ, kết quả), không ghi prompt, code hay key | Lê Thanh Phong | DONE trên nhánh, chờ merge PR #14 | Commit [`a37fece`](https://github.com/chubedan4605/leetkob/commit/a37fece) trên nhánh `fix/pa5-published-devset`, [PR #14](https://github.com/chubedan4605/leetkob/pull/14) (đang mở) |
| 4 | Metric PA#5 đếm lần gọi mô hình theo kết quả (`ok`, `error`, `timeout`) và alert khi tỷ lệ lỗi hoặc unsure vượt ngưỡng (thay đổi cách phát hiện: alert, metric) | Lê Thanh Phong | Đang làm: nhánh `feat/pa5-telemetry` đã tạo, chưa có commit metric, alert chưa bật | Nhánh `feat/pa5-telemetry` (chưa có PR) |

Bước tiếp theo của dòng 4: thêm bộ đếm trong checker, đưa lên Grafana Cloud, bật alert, rồi cập nhật bảng này kèm liên kết commit/PR khi xong.
