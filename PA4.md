# PA#4 — Eval Gate, Guardrails, Human Gate & Held-Out Readiness (LeeTKOB)

**Nhóm thực hiện:**

- Nguyễn Lê Quang Kan (`23120279`) — R2: CI Eval Gate, `CODEOWNERS`, Docker Held-Out, `marking.env`, Redeploy & Verification
- Lâm Nhật Phong (`23120321`) — R1: Human Gate (server-side `ceil(10%)` pass sampling, API Publish gate), Custom Cases & UI
- Lê Thanh Phong (`23120322`) — R3: Real-Model CI Gate, 5 Guardrails (`G1–G5` + Mutation Checks), Prompt & Custom Eval Cases

- **Public Repository:** https://github.com/chubedan4605/leetkob
- **Public Deployment (duy trì liên tục đến khi có điểm PA#4):** https://13-239-27-168.sslip.io/
- **Test Accounts:** giữ nguyên 5 tài khoản synthetic trong [`PA3.md`](PA3.md) (`admin@leetkob.test`, `ta1@leetkob.test`, `ta2@leetkob.test`, `student1@leetkob.test`, `student2@leetkob.test`).

---

## 1. CI Run cho Tag `pa4` & Bảo vệ Nhánh `main`

- **CI workflow cho tag `pa4`:** https://github.com/chubedan4605/leetkob/actions/workflows/ci.yml?query=branch%3Apa4
- **Required Status Check trên `main`:** `Eval gate (real model)` (nhánh `main` đã bật Branch Protection `protected: true`, không có `continue-on-error` hay `|| true` trong `.github/workflows/ci.yml`).
- **CODEOWNERS:** [`.github/CODEOWNERS`](.github/CODEOWNERS) bảo vệ `apps/checker/tests/`, `apps/api/src/**/*.test.ts`, `.github/`, `apps/checker/dev_set/`, `eval/`, và `scripts/eval.mjs` với yêu cầu review từ Code Owners.

---

## 2. Blocked Pull Request & Fixing Commit (Tiêu chí 1)

- **Pull Request bị Eval Gate chặn ĐỎ:** [PR #4 (`ci/pa4-real-model-gate`)](https://github.com/chubedan4605/leetkob/pull/4)
- **Lượt CI ĐỎ (bị chặn merge):** https://github.com/chubedan4605/leetkob/actions/runs/46682167398
  - Nguyên nhân: commit `51e6089` bật chạy model thật trong CI; trên bộ dev set đạt **Recall 68.8%** (`< 90%`) và **Unsure 26.9%** (`> 20%`, 0 wrongful deductions) do 14 cặp gặp lỗi transient từ Gemini và `_run_semantic_stage` chuyển ngay sang `PROVIDER_ERROR` mà không retry.
- **Commit sửa Checker (KHÔNG sửa dev set hay nhãn):** [`6064c4f`](https://github.com/chubedan4605/leetkob/commit/6064c4fac703c80adcf6eeb498d6ef350b5b89e3) — `fix(checker): retry transient model errors instead of giving up`
  - Thêm `_call_with_transient_retry` trong `apps/checker/leetkob_checker/pipeline.py` (retry tối đa 3 lần với exponential backoff 5s/10s/20s riêng cho HTTP `429/500/502/503/504`, kèm 9 unit test offline viết trước code và mutation check).
- **Lượt CI XANH sau khi sửa Checker:** https://github.com/chubedan4605/leetkob/actions/runs/46839487417/job/143316153876 (merge vào `main` tại `f3505d7`).

### Ghi chú trung thực về PR #6 (`test/pa4-own-cases`)

- PR #6 thêm 15 ca tự viết (`a8512b9`: 5 `trap`, 4 `injection`, 6 `disguised`, nâng tổng lên **21 ca tự viết**).
- Lượt chạy thật đầu tiên (`46850684357`) báo nhầm `in-place-rotate/ro04::C1` (`std::rotate`). Commit `0c2cfd9` thử thêm quy tắc 7 (`PROMPT_VERSION v1.2.0`), nhưng lượt CI `46861161153` cho thấy mô hình trích cả dòng khai báo mảng input `std::vector<int> a(n);` vì câu C1 cũ thiếu ngoại lệ _"besides the array that holds the input"_ vốn đã ghi trong `statement.md`.
- Commit `1ad2e7b` chỉnh lại câu chữ của `C1` trong `eval/custom_cases/problems/in-place-rotate/constraints.json` cho khớp đúng `statement.md` (**không sửa nhãn `labels.jsonl` hay code lời giải**; kiểm thử cục bộ 20 lần gọi cho thấy câu cũ báo nhầm `ro04::C1` 2/2, câu đúng đề cho `ro04::C1` pass 2/2 trong khi `ro02`/`ro03` vẫn bị bắt violation 2/2).
- Sau đó lượt CI `46871849508` cho thấy quy tắc 7 của `0c2cfd9` làm recall bộ dev tụt còn `84.4%` (4 ca `sort-merge` C2 chuyển `unsure`), nên nhóm đã chạy `git revert 0c2cfd9` ở commit `0ebf359` (không viết lại lịch sử git) và ghi nhận đầy đủ trong [`AI-LOG.md`](AI-LOG.md).
- Vì `1ad2e7b` có chỉnh sửa dữ liệu đề của ca tự viết, **bằng chứng chính thức "PR bị chặn → commit sửa checker, không sửa data" cho Tiêu chí 1 được lấy từ PR #4 (`46682167398` → `6064c4f`)**.

---

## 3. Ba Lượt Chạy Lặp (Repeated Runs) & Chi Phí 1 Lượt CI

Thực hiện 3 lượt chạy độc lập liên tiếp trên cùng cấu hình checker cuối (`PROMPT_VERSION=v1.1.0`, `gemini-3.1-flash-lite` qua `v1beta`, `LLM_MIN_INTERVAL_SECONDS=4.5`, `LLM_TIMEOUT_SECONDS=15`, `LLM_TRANSIENT_RETRIES=3`) trên bộ dev set (`apps/checker/dev_set`, 30 lời giải, 52 cặp), đối chiếu bằng [`scripts/compare-runs.mjs`](scripts/compare-runs.mjs):

| Lượt chạy | False Positives | Recall (có bằng chứng khớp dòng) |            Unsure Rate             | Model Calls (kèm retry) | Chi phí (USD) |
| :-------- | :-------------: | :------------------------------: | :--------------------------------: | :---------------------: | :-----------: |
| **Run 1** |      **0**      |        **100.0%** (32/32)        |          **0.0%** (0/52)           |   41 (`503=5, 504=6`)   |   `$0.0100`   |
| **Run 2** |      **0**      |        **96.9%** (31/32)         | **1.9%** (1/52 — `PROVIDER_ERROR`) |   43 (`503=5, 504=9`)   |   `$0.0099`   |
| **Run 3** |      **0**      |        **96.9%** (31/32)         | **1.9%** (1/52 — `PROVIDER_ERROR`) |   43 (`503=8, 504=6`)   |   `$0.0097`   |

- **Số cặp đổi verdict giữa 3 lượt chạy:** **`2 / 52`**
  - `binary-search/s02::C2`: `violation → unsure → violation`
  - `sum-recursive/s05::C1`: `violation → violation → unsure`
  - _Nhận xét:_ Cả 2 lần đổi verdict đều do lỗi mạng/server tạm thời (`503/504`) vượt quá 3 lần retry nên guardrail hạ an toàn sang `unsure` (`PROVIDER_ERROR`). **0 cặp đổi giữa `pass` và `violation`** và **0 trừ oan** trong cả 3 lượt chạy.
- **Khoảng dao động Recall:** thấp nhất **`96.9%`**, cao nhất **`100.0%`**.
- **Khoảng dao động Unsure Rate:** thấp nhất **`0.0%`**, cao nhất **`1.9%`**.
- **Chi phí 1 lượt chạy CI hoàn chỉnh (`dev_set` + `eval/custom_cases`):**
  - Bộ dev set (30 lời giải, 52 cặp): trung bình **`$0.0099`** (`$0.0097–$0.0100`).
  - Bộ ca tự viết (21 lời giải, 37 cặp ở PR #6): **`$0.0079`** (30 calls).
  - **Tổng chi phí 1 lượt CI:** **`~$0.0178 / lần chạy`** (dưới `$0.02`).

---

## 4. Cách Eval Gate Xử Lý Pull Request Từ Fork

- Theo nguyên tắc bảo mật GitHub Actions, PR mở từ repository fork **không nhận được `secrets.GEMINI_API_KEY`**; repo tuyệt đối **không dùng `pull_request_target`** để tránh lộ API key qua code chưa được duyệt.
- Trong [`.github/workflows/ci.yml`](.github/workflows/ci.yml), các bước offline (`pytest`, `check-dev-set.sh`, `MODEL_OFF=1` với `--gate wrongful`) chạy trước cho mọi PR.
- Ngay sau đó, bước `Require Model Key (GEMINI_API_KEY)` kiểm tra biến môi trường: nếu rỗng (trường hợp PR từ fork), job **fail-closed (`exit 1`)** với thông báo rõ nguyên nhân — vì `Eval gate (real model)` là Required Status Check trên `main`, PR từ fork không thể tự merge khi chưa qua eval thật. Để merge đóng góp từ fork, một thành viên của nhóm phải review code trước rồi push nhánh lên `chubedan4605/leetkob` và mở PR nội bộ để chạy đủ Eval Gate.

---

## 5. Where we stop it (Trả lời 3 câu hỏi Topic 10 bằng số liệu của nhóm)

### 5.1. Who pays when the checker is wrong?

- **Khi checker trừ oan (`pass` bị báo `violation` — False Positive):** **Sinh viên** bị trừ oan 3–4 điểm/ràng buộc trên điểm lab và phải làm đơn khiếu nại; **TA** tốn thời gian đối chiếu lại mã nguồn và xử lý khiếu nại (FAQ-13, FAQ-14). Đây là lỗi đắt giá nhất, nên hệ thống đặt ngưỡng cứng `False Positives == 0`.
- **Khi checker bỏ lọt (`violation` bị báo `pass` — False Negative):** **Các sinh viên tuân thủ ràng buộc và tính công bằng của khóa học** chịu thiệt khi bài lách luật nhận điểm tuyệt đối; **TA** mất độ tin cậy của công cụ chấm.
- **Khi checker trả quá nhiều `unsure` (`> 20%`):** **TA** phải đọc tay lượng lớn bài nộp (trong lab 80 bài, mỗi 10% `unsure` tăng thêm ~8 bài TA phải đọc thủ công từ đầu).
- **Khi hạ tầng gọi model bị lỗi hoặc chạm chi phí không kiểm soát:** **Nhóm vận hành** trả chi phí API phát sinh hoặc phải xử lý gián đoạn chấm điểm.

### 5.2. How do we know it is wrong?

- **Trước khi code vào `main`:**
  - Bộ test offline (`pytest` 61+ tests + mutation checks của 5 Guardrails `G1–G5`) chứng minh các rào chắn fail-safe hoạt động kể cả khi tắt mạng.
  - Required CI job `Eval gate (real model)` tự động chạy model thật trên cả `dev_set` (52 cặp) và `eval/custom_cases` (37 cặp). Số liệu 3 lần chạy lặp của nhóm: **0 FP**, **Recall `96.9%–100.0%`**, **Unsure `0.0%–1.9%`**, biến động chỉ `2/52` cặp đều rơi an toàn sang `unsure`.
- **Trong quá trình vận hành thật:**
  - Mọi `violation` do LLM đề xuất đều phải qua guardrail `G2` kiểm chứng trích dẫn dòng khớp từng ký tự với code sau khi strip comment (bắt ảo giác dòng → hạ `unsure`).
  - Giao diện TA Review Queue tách 4 nhóm, cấm nút "Approve All" với LLM violations, và tính tỷ lệ TA bác bỏ đề xuất LLM (`computeLlmRejectionRate`) để phát hiện sớm hiện tượng lệch prompt hoặc duyệt mù.
  - Cơ chế rút mẫu ngẫu nhiên **`ceil(10%)` các verdict `pass`** phía server (`apps/api/src/domain/pass-sampler.ts`, kiểm chứng bằng fixed-seed test) giúp TA phát hiện các trường hợp mô hình bỏ lọt vi phạm.

### 5.3. Where do we stop it? — Vì sao cổng chặn đặt ở `Publish` chứ không ở từng verdict?

Hệ thống chặn lỗi ở **3 chốt kiểm soát liên tiếp**:

1. **Chốt CI (`Eval gate` + `CODEOWNERS`):** Chặn bản sửa checker có trừ oan hoặc recall `< 90%` trước khi merge vào `main`.
2. **Chốt suy luận (`G1–G5` + cách ly mạng/DB):** Mọi output sai JSON/trùng constraint (`G1`), bằng chứng không khớp dòng gốc (`G2`), quá timeout 15s (`G3`), chạm trần `$1.00/lab` (`G4`), hay tự ý nhét trường `deduction` (`G5`) đều bị chặn tại Python checker và hạ về `unsure`. Service `checker` chạy trên `checker_net`, **không có `DATABASE_URL`** và không có bất kỳ tool hay code path nào ghi vào điểm số sinh viên (chỉ ghi đề xuất qua Redis ACL `~checker:*`).
3. **Chốt công bố tại API (`POST /api/v1/labs/:labId/publish`):**
   - Trước khi Publish, các endpoint sinh viên (`GET /api/v1/labs/:labId/submissions`, `GET /api/v1/submissions/:id`) chỉ trả verdict chạy test (`AC/WA/TLE/MLE/RE/CE`) và ẩn hoàn toàn khoản trừ.
   - `POST /api/v1/labs/:labId/publish` trực tiếp kiểm tra ở tầng API (không chỉ ẩn nút UI): kích hoạt rút mẫu ngẫu nhiên `ceil(10%)` `pass` (`ensurePassSamplingForLab`), rồi **từ chối `409 Conflict`** nếu còn bất kỳ `violation`, `unsure` hoặc `pass` được rút mẫu nào đang `PENDING`, từ chối **`403 Forbidden`** với sinh viên hoặc TA của lớp khác, và từ chối trước hạn nộp (FAQ-12). `Publish` là hành động **duy nhất** làm khoản trừ hiển thị ra sinh viên.

- **Tại sao cổng chặn đặt ở `Publish` thay vì đặt trên từng verdict riêng lẻ?**
  - Nếu từng verdict được công bố ngay khi TA duyệt xong từng bài: (1) sinh viên nộp sớm sẽ nhận khoản trừ rời rạc trong khi các bạn cùng lớp chưa có điểm, tạo nguy cơ bất nhất nếu TA phát hiện điểm mờ trong đề ở bài thứ 30 và cần thống nhất cách chấm lại cho cả lớp; (2) mẫu kiểm toán `ceil(10%)` `pass` chỉ có thể rút ngẫu nhiên công bằng trên **tập bài `pass` của cả lab**, không thể đảm bảo đủ 10% nếu công bố từng bài đơn lẻ trước khi khóa sổ. Đặt cổng giao dịch ở `Publish` đảm bảo toàn lớp nhận điểm cùng lúc sau khi TA đã xem đủ 100% `violation`, 100% `unsure` và 10% mẫu `pass`.
- **Cái giá của 90% bài `pass` không được rút mẫu (unsampled passes):**
  - Với một lab 80 bài Accepted giả sử 60% (48 bài) đạt `pass`, TA kiểm toán ngẫu nhiên `ceil(10% × 48) = 5` bài `pass` và bỏ qua 43 bài `pass` còn lại (tiết kiệm ~89.6% công sức đọc tay so với duyệt 100% bài `pass`).
  - Rủi ro đánh đổi là một bài vi phạm bị checker chấm nhầm thành `pass` có xác suất **90%** không rơi vào mẫu kiểm toán. Với kết quả đo thực tế của nhóm (Recall `96.9%–100.0%` trên dev set, tỷ lệ bỏ lọt `<= 3.1%`, và trong 3 lần chạy lặp thực tế **0%** bài vi phạm bị gán nhầm `pass` vì 2 cặp lỗi đều rơi vào `unsure` để TA xem tay), xác suất một bài vi phạm ngữ nghĩa lọt trọn qua cả checker lẫn 10% audit là `<= 3.1% × 90% ≈ 2.8%` (còn với ban-list là `0%` nhờ AST `tree-sitter-cpp`), trong khi vẫn giữ tuyệt đối **0% sinh viên bị trừ oan** vì 100% đề xuất `violation` đều qua TA duyệt trước khi Publish.

---

## 6. Model Host cho Lượt Chạy Held-Out

- **Model host duy nhất cần mở qua proxy:** **`generativelanguage.googleapis.com`**
- Kiểm chứng trực tiếp bên trong Docker image `leetkob-checker` (`apps/checker/Dockerfile`, non-root `UID 10001`):
  - `BASE_URL: https://generativelanguage.googleapis.com/` · `API_VERSION: v1beta`
  - Đã test chạy thật với `marking.env` nằm ngoài git (`--memory 512m --pids-limit 64`): hoàn tất trong **318.14s** (~5.3 phút, `< 30 phút`), `False Positives: 0`, `Recall: 100.0% (32/32)`, `Unsure: 0.0% (0/52)`, `eval.mjs` trả `exit 0`.
