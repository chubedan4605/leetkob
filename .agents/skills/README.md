# LeeTKOB Agent Skills (`.agents/skills/`)

Bộ kỹ năng chuẩn [Agent Skills (`agentskills.io`)](https://agentskills.io) đặt tại `.agents/skills/` để tự động kích hoạt theo ngữ cảnh (progressive disclosure) trên **Antigravity**, **Claude Code**, **Cursor** và **OpenAI Codex**.

## 1. Skills đặc thù cho dự án LeeTKOB

| Skill | Đối tượng | Dùng khi |
|---|---|---|
| [`leetkob-api-contract`](./leetkob-api-contract/SKILL.md) | **R1** (Core API) | Thêm/sửa endpoint `apps/api`, cập nhật Zod DTO ở `packages/contracts`, viết tài liệu & test chuẩn RFC 9457 |
| [`leetkob-prisma-postgres`](./leetkob-prisma-postgres/SKILL.md) | **R1** (Database) | Chỉnh sửa `schema.prisma`, viết transaction cho Publish/Submit, lưu telemetry `JSONB` |
| [`leetkob-sandbox-security`](./leetkob-sandbox-security/SKILL.md) | **R2** (Judge/Infra) | Sửa cờ `isolate 2.x`, Dockerfile Judge, mạng Docker Compose và chạy bộ test tấn công sandbox (PA#4) |
| [`leetkob-checker-eval`](./leetkob-checker-eval/SKILL.md) | **R3** (LLM Checker) | Tinh chỉnh sanitizer, luật cứng `tree-sitter-cpp`, prompt Gemini, Guardrail và chạy cổng `eval.mjs` |
| [`leetkob-po-faq-and-ailog`](./leetkob-po-faq-and-ailog/SKILL.md) | **PO & Cả nhóm** | Soạn nhanh mục `FAQ-XX` mới trong ca trực PO (Rủi ro #6) và ghi nhật ký `AI-LOG.md` đúng mẫu |

## 2. Skills mã nguồn mở cộng đồng (Upstream — MIT License)

| Skill | Nguồn gốc | Dùng khi |
|---|---|---|
| [`test-driven-development`](./test-driven-development/SKILL.md) | [obra/superpowers](https://github.com/obra/superpowers) | Bắt đầu cài đặt tính năng mới hoặc sửa lỗi theo quy trình Red → Green → Refactor |
| [`systematic-debugging`](./systematic-debugging/SKILL.md) | [obra/superpowers](https://github.com/obra/superpowers) | Điều tra tận gốc lỗi CI, lỗi sandbox, lỗi concurrency và viết post-mortem PA#5 |
| [`verification-before-completion`](./verification-before-completion/SKILL.md) | [obra/superpowers](https://github.com/obra/superpowers) | Bắt buộc chạy lệnh kiểm chứng thực tế trước khi kết luận xong việc hoặc mở PR |
| [`vercel-composition-patterns`](./vercel-composition-patterns/SKILL.md) | [vercel-labs/agent-skills](https://github.com/vercel-labs/agent-skills) | Thiết kế & refactor component React 19 trong `apps/web` (tránh phình boolean props, compound components) |
