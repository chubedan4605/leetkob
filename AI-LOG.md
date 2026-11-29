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

## 2026-11-29 — Xây dựng bộ Agent Skills cho repo (`.agents/skills/`)
Tool: Antigravity (Gemini 4).
Asked for: dựng bộ skills phù hợp cho repo LeeTKOB, kết hợp được các skills uy tín từ repo mã nguồn mở trên mạng.
Kept: chuẩn thư mục `.agents/skills/<name>/SKILL.md` (`agentskills.io`); kéo 4 skills MIT từ `obra/superpowers` (`test-driven-development`, `systematic-debugging`, `verification-before-completion`) và `vercel-labs/agent-skills` (`vercel-composition-patterns`); viết 5 skills đặc thù cho R1 (`leetkob-api-contract`, `leetkob-prisma-postgres`), R2 (`leetkob-sandbox-security`), R3 (`leetkob-checker-eval`) và PO (`leetkob-po-faq-and-ailog`).
Changed: đổi tên thư mục `composition-patterns` thành `vercel-composition-patterns` để khớp chính xác trường `name` trong YAML frontmatter; liên kết danh mục vào `AGENTS.md`.
Rejected: cài hàng loạt skills SSR/Next.js không liên quan từ các bộ kỹ năng chung để tránh phình context và nhiễu trigger.
By hand: kiểm tra cấu trúc frontmatter toàn bộ 9 skills và đối chiếu với các mốc PA#2–PA#5.

---

## LLM feature in our product: dữ liệu rời khỏi hệ thống (rule 6)

- **Gửi ra mô hình:** chỉ đề bài (`statement.md`), các ràng buộc ngữ nghĩa (`constraints.json`), và mã nguồn C++ của bài nộp `Accepted` **sau khi đã xóa toàn bộ comment, họ tên và MSSV** (giữ nguyên số dòng gốc bằng khoảng trắng). Không gửi bài không `Accepted`, không gửi thông tin tài khoản, test ẩn hay secret.
- **Vì sao chấp nhận được:** sinh viên được thông báo rõ ngay tại màn hình nộp bài (theo FAQ-06); mọi thông tin định danh cá nhân (PII) và comment tự do đã bị loại bỏ trước khi rời hệ thống.
- **Mô hình không quyết định kết quả cuối:** các ràng buộc danh sách cấm (`Do not use` / `Do not call`) do luật cứng `tree-sitter-cpp` quyết mà không gọi mô hình; đầu ra mô hình chỉ gồm `pass` / `violation` / `unsure` kèm bằng chứng (không có điểm số); mọi đề xuất phải qua bước kiểm tra khớp dòng gốc và do **TA duyệt trước khi Publish** (FAQ-09, FAQ-11, FAQ-12).
- **Kiểm soát rủi ro:** bọc mã nguồn trong thẻ dữ liệu chống prompt injection, ép JSON Schema kèm retry tối đa 1 lần, đối chiếu bằng chứng từng dòng với code gốc (lệch → `unsure`), giới hạn timeout mỗi lần gọi và trần chi phí cho từng lab (vượt → `unsure`).
