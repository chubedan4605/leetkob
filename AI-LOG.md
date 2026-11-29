# AI-LOG — LeeTKOB Implementation Repository

One entry per task where an assistant did part of the work.
Letters: **A** = Lê Tấn Hiệp (23120255), **B** = Tống Dương Thái Hoà (23120262), **C** = Nguyễn Phúc Hoàng (23120264).

## 2026-11-27 — Khởi tạo base monorepo, kiến trúc 2 ngôn ngữ (TS + Python) và Quality Gate

Tool: Antigravity (Gemini 4).
Asked for: đánh giá lại stack proposal dưới góc nhìn senior dev và khởi tạo toàn bộ project base (monorepo, contracts, API + Prisma + RFC 9457 contract test, Judge `isolate` wrapper + sandbox tests, Python Checker `tree-sitter-cpp` + Gemini structured output + CLI eval, React UI shell, Docker/CI).
Kept: rút gọn từ 3 ngôn ngữ + 5 kho dữ liệu xuống 2 ngôn ngữ (TypeScript, Python) + 2 kho dữ liệu (PostgreSQL có JSONB thay MongoDB, Redis thay RabbitMQ); tách biệt hoàn toàn vùng Sandbox không chứa DB/LLM secret; bộ sanitizer giữ nguyên số dòng gốc; guardrail kiểm tra bằng chứng khớp dòng gốc; CI gate chạy lint, typecheck, unit, contract test và `eval.mjs`.
Changed: nhóm sẽ rà soát lại phân công R1/R2/R3 theo monorepo mới và điền biến môi trường thật cục bộ.
Rejected: giữ nguyên Java Spring Boot + MongoDB + Garage tự host từ bản nháp đầu do tốn RAM trên VM và tăng gấp ba chi phí bảo trì CI.
By hand: kiểm tra đối chiếu các quy tắc nghiệp vụ với FAQ-01 → FAQ-14, cấu hình `.env` cục bộ và xác nhận kế hoạch sprint.

---

## 2026-11-29 — TV3: guardrail mô hình, MODEL_OFF, lệnh checker + Dockerfile, worker Redis, dev set và lần chạy eval đầu tiên

Tool: Claude Code (Claude Opus 5.5, kèm các subagent osf-critic / osf-apply).
Asked for: lập spec (OpenSpec `checker-pa3-guardrails-cli-devset`), phản biện spec, rồi cài đặt phần TV3 của PA#3 trong `apps/checker`, `packages/contracts`, `infra/docker-compose.yml`, CI.
Kept: `MODEL_OFF=1` không khởi tạo/gọi mô hình; timeout thật mỗi lần gọi + mọi lỗi provider → `unsure` (`TIMEOUT` / `PROVIDER_ERROR`); `models.generate_content` với schema chỉ chấp nhận đúng mã ràng buộc; giãn nhịp gọi (`LLM_MIN_INTERVAL_SECONDS`) cho free tier 15 RPM; lệnh `leetkob-check` + Dockerfile non-root; CI chạy `MODEL_OFF=1` và chặn khi có trừ oan; worker Redis (BLMOVE + processing + dead-letter, `checker_net` riêng, Redis có mật khẩu + ACL user `checker`, trần chi tiêu mỗi tiến trình); dev set nhóm tự viết 3 bài / 30 lời giải / 52 cặp; sửa luật cứng (`std::ranges`, `using` khớp nguyên tên, macro dạng hàm).
Changed: lần chạy thật đầu tiên lộ 2 lỗi (mô hình trả cả câu mô tả ở trường `constraint` → `INVALID_SCHEMA`; vượt 15 request/phút → `PROVIDER_ERROR`), đã sửa bằng enum mã ràng buộc trong schema và bộ giãn nhịp, nâng `PROMPT_VERSION` lên v1.1.0 rồi chạy lại.
Rejected: mock provider đoán theo từ khoá của bộ mẫu (gần với điều cấm hardcode theo bài trong AGENTS.md); để mật khẩu Redis mặc định trong compose.
By hand: chọn hướng (Redis list, MODEL_OFF enum, dev set tự viết, chặn trừ oan ngay), cấp key Gemini và đặt giới hạn chi tiêu; kiểm tra kết quả eval. Chi phí lần chạy dev set: ~0,0094 USD (gemini-3.1-flash-lite).

---

## LLM feature in our product: dữ liệu rời khỏi hệ thống (rule 6)

- **Gửi ra mô hình:** chỉ đề bài (`statement.md`), các ràng buộc ngữ nghĩa (`constraints.json`), và mã nguồn C++ của bài nộp `Accepted` **sau khi đã xóa toàn bộ comment, họ tên và MSSV** (giữ nguyên số dòng gốc bằng khoảng trắng). Không gửi bài không `Accepted`, không gửi thông tin tài khoản, test ẩn hay secret.
- **Vì sao chấp nhận được:** sinh viên được thông báo rõ ngay tại màn hình nộp bài (theo FAQ-06); mọi thông tin định danh cá nhân (PII) và comment tự do đã bị loại bỏ trước khi rời hệ thống.
- **Mô hình không quyết định kết quả cuối:** các ràng buộc danh sách cấm (`Do not use` / `Do not call`) do luật cứng `tree-sitter-cpp` quyết mà không gọi mô hình; đầu ra mô hình chỉ gồm `pass` / `violation` / `unsure` kèm bằng chứng (không có điểm số); mọi đề xuất phải qua bước kiểm tra khớp dòng gốc và do **TA duyệt trước khi Publish** (FAQ-09, FAQ-11, FAQ-12).
- **Kiểm soát rủi ro:** bọc mã nguồn trong thẻ dữ liệu chống prompt injection, ép JSON Schema kèm retry tối đa 1 lần, đối chiếu bằng chứng từng dòng với code gốc (lệch → `unsure`), giới hạn timeout mỗi lần gọi và trần chi phí cho từng lab (vượt → `unsure`).
