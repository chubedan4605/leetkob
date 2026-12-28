# AGENTS.md — LeeTKOB Engineering & AI Assistant Rules (Feature I1)

Tài liệu quy tắc bắt buộc cho mọi thành viên (R1, R2, R3) và trợ lý AI khi làm việc trên repo **LeeTKOB**.
Mọi hành vi sản phẩm phải tuân theo _Class Brief_ trước, sau đó tới [LeeTKOB FAQ](https://github.com/tkob-team/LeeTKOB-FAQ/blob/main/FAQ.md).

---

## 1. Kiến trúc & Ranh giới bảo mật (Trust Boundaries)

- `packages/contracts`: Nguồn sự thật duy nhất (Single Source of Truth) cho DTO, Zod schemas, RFC 9457 Problem Details và payload hàng đợi.
- `apps/api` (TypeScript + Fastify + Prisma): Xác thực, RBAC theo lớp (FAQ-01), Lab/Constraint lifecycle (FAQ-06, FAQ-07), nhận bài nộp Idempotent trước hạn server (FAQ-02, FAQ-03), SSE realtime (D4), tính điểm (FAQ-04, FAQ-11), Publish transactional (FAQ-12), và Khiếu nại 7 ngày (FAQ-13, FAQ-14).
- `apps/judge` (TypeScript + `isolate 2.x`): Biên dịch `g++ -std=c++17 -O2` và chấm test trong sandbox (FAQ-05). **TUYỆT ĐỐI KHÔNG** có `DATABASE_URL`, `GEMINI_API_KEY`, quyền root, mạng hay `/var/run/docker.sock`.
- `apps/checker` (Python 3.11+ + `tree-sitter-cpp` + `google-genai`): Xóa comment/PII giữ nguyên số dòng gốc → Luật cứng (`Do not use` / `Do not call`) → Mô hình (`gemini-3.1-flash-lite`) → Guardrail đối chiếu dòng gốc → xuất JSONL cho `eval.mjs`.
- `apps/web` (React + Vite + Tailwind + TanStack Query): Giao diện Sinh viên, TA (hàng chờ duyệt theo nhóm chống duyệt mù), Admin.

---

## 2. Phân quyền 3 mức cho Trợ lý AI (3-Tier Assistant Permissions)

### Mức 1 — Được phép làm tự động (Allowed Automatically)

- Đọc mọi file mã nguồn, tài liệu contract (`docs/contract/`), schema Prisma và test.
- Viết/sửa code nghiệp vụ, unit test, contract test, component UI trong phạm vi tính năng đang làm.
- Chạy các lệnh kiểm tra cục bộ không gọi API trả phí: `pnpm lint`, `pnpm format:check`, `pnpm typecheck`, `pnpm test`, `pytest`.
- Trích dẫn mã FAQ ngay trong comment/contract theo chuẩn:
  `// Theo FAQ-02: https://github.com/tkob-team/LeeTKOB-FAQ/blob/main/FAQ.md#faq-02`

### Mức 2 — Phải hỏi người dùng trước khi thực hiện (Ask Human First)

- Thay đổi Database Schema (`apps/api/prisma/schema.prisma`) hoặc tạo migration mới.
- Sửa đổi hợp đồng API đã chốt trong `docs/contract/` hoặc `packages/contracts`.
- Sửa cờ bảo mật của `isolate` trong `apps/judge` hoặc cấu hình mạng trong `infra/docker-compose.yml`.
- Chạy lệnh gọi mô hình LLM thật tốn token/chi phí (`GEMINI_API_KEY`) trên tập dữ liệu lớn.
- Không đẩy nhiều PR chạy Eval gate (real model) cùng lúc trên key dùng chung; gom vào một PR tích hợp và giữ quota cho deploy + chấm.
- Cài thêm thư viện bên thứ ba mới ngoài danh sách đã chốt.

### Mức 3 — Cấm tuyệt đối (Strictly Forbidden)

- Commit `.env`, API key, JWT secret hoặc dữ liệu cá nhân thật của sinh viên (MSSV, họ tên thật) vào git hoặc bộ eval.
- Truyền `GEMINI_API_KEY`, `DATABASE_URL` hoặc mount `/var/run/docker.sock` vào `apps/judge` hay môi trường sandbox.
- Cho phép mô hình LLM quyết định mức điểm trừ hoặc tự biến verdict `unsure` thành khoản trừ (FAQ-09, FAQ-11).
- Thêm nút **"Duyệt tất cả" (Approve All)** cho các đề xuất `violation` do mô hình LLM sinh ra (chống duyệt mù — mục 2.5).
- Hardcode logic theo tên bài tập cụ thể trong `apps/checker` hoặc đoán/chỉnh prompt nhắm vào bộ eval giữ kín của giảng viên.
- Dùng SDK cũ đã ngưng hỗ trợ (`google-generativeai`, `@google/generative-ai`) hoặc model cũ (`gemini-1.5-*`, `gemini-2.0-*`, `gemini-2.5-*`).
- Không sửa hay xóa dòng test, fixture, nhãn eval hoặc file trong `leetkob-eval/` để làm CI xanh; chỉ được thêm test mới. Sửa test cũ cần nhãn `test-change-approved` do người duyệt gắn; CI job **Guard tests and published eval set** (`scripts/guard-tests.sh`, `scripts/published-eval.sha256`) chặn.
- Job guard (`.github/workflows/guard-tests.yml`, `pull_request_target`) chạy bản script và manifest của nhánh base, chỉ đọc PR head như dữ liệu git; job này phải là required status check của `main`. Sửa script guard, manifest hay workflow cũng cần nhãn trên.

---

## 3. Lệnh chuẩn Quality Gate (Local = CI — Feature I2)

```bash
# TypeScript workspace
pnpm lint            # ESLint
pnpm format:check    # Prettier check
pnpm typecheck       # tsc --noEmit toàn bộ packages & apps
pnpm test            # Unit + Contract + Sandbox tests
pnpm test:contract   # Chỉ chạy Contract tests (PA#2 I3)
pnpm db:generate     # Prisma Client (chạy trước typecheck/test)
pnpm build           # Build toàn bộ packages

# Sandbox sống (cần Docker — giống job "Live Docker Sandbox 9+1 Attack Suite & Idempotency")
pnpm --filter @leetkob/contracts --filter @leetkob/telemetry build
docker build -f apps/judge/sandbox-image/Dockerfile -t leetkob-sandbox:latest .
pnpm test:sandbox:live
pnpm --filter @leetkob/judge test -- idempotency
pnpm --filter @leetkob/api test -- verdict-idempotency

# Python Checker (luôn chạy qua .venv cục bộ, KHÔNG pip install global)
apps/checker/.venv/Scripts/python -m pytest apps/checker/tests   # Windows
# hoặc: apps/checker/.venv/bin/python -m pytest apps/checker/tests (Linux/CI)

# Eval Gate (PA#4 E8 — exit code != 0 chặn merge; giống job "Eval gate (real model)" trong ci.yml)
bash scripts/check-dev-set.sh leetkob-eval && bash scripts/check-dev-set.sh && bash scripts/check-dev-set.sh eval/custom_cases
# Không tốn quota (MODEL_OFF=1): 0 khấu trừ sai
mkdir -p out
MODEL_OFF=1 apps/checker/.venv/bin/leetkob-check --dataset leetkob-eval --output out/published-model-off.jsonl
node leetkob-eval/eval.mjs --data leetkob-eval --predictions out/published-model-off.jsonl --json out/published-model-off-summary.json  # exit 1 bỏ qua, exit >=2 là lỗi
node -e 'const s=require("./out/published-model-off-summary.json"); console.log("wrongful deductions:", s.wrongful); process.exit(s.wrongful===0?0:1)'
MODEL_OFF=1 apps/checker/.venv/bin/leetkob-check --dataset apps/checker/dev_set --output out/dev-model-off.jsonl
node scripts/eval.mjs --dataset apps/checker/dev_set --predictions out/dev-model-off.jsonl --gate wrongful
# Mô hình thật (cần GEMINI_API_KEY — Mức 2): bộ eval công bố dùng eval.mjs của giảng viên
apps/checker/.venv/bin/leetkob-check --dataset leetkob-eval --output out/published.jsonl --call-log out/published-calls.jsonl
node leetkob-eval/eval.mjs --data leetkob-eval --predictions out/published.jsonl --json out/published-summary.json
apps/checker/.venv/bin/leetkob-check --dataset apps/checker/dev_set --output out/dev.jsonl --call-log out/dev-calls.jsonl
node scripts/eval.mjs --dataset apps/checker/dev_set --predictions out/dev.jsonl
apps/checker/.venv/bin/leetkob-check --dataset eval/custom_cases --output out/custom.jsonl --call-log out/custom-calls.jsonl
node scripts/eval.mjs --dataset eval/custom_cases --predictions out/custom.jsonl

# Guard tests (chỉ trên PR) + toàn vẹn bộ eval công bố
GITHUB_EVENT_NAME=pull_request GITHUB_BASE_REF=main bash scripts/guard-tests.sh
bash scripts/verify-published-eval.sh leetkob-eval
```

**Cổng dịch vụ:** Caddy (web + reverse proxy `/api` → `api:3001`) `80`/`443` công khai; `api` `3001` (chỉ trong mạng Docker); Postgres `5432` (chỉ trong mạng Docker); Redis `127.0.0.1:6379` (loopback); Vite dev `5173` (proxy `/api` → `localhost:3001`). `judge` và `checker` không mở cổng.

---

## 4. Chuẩn lỗi API, Skills & Ghi nhận AI-LOG

- **Mọi lỗi HTTP** từ `apps/api` bắt buộc trả định dạng **RFC 9457 Problem Details** (`Content-Type: application/problem+json`) gồm `type`, `title`, `status`, `detail`, `instance`.
- **Workspace Skills (`.agents/skills/`):** Bộ 9 skills (5 skills đặc thù LeeTKOB cho R1/R2/R3/PO + 4 skills cộng đồng từ `obra/superpowers` và `vercel-labs/agent-skills`) được tự động nạp theo ngữ cảnh. Xem danh mục đầy đủ tại [`.agents/skills/README.md`](./.agents/skills/README.md).
- Mỗi công việc có sử dụng AI phải được thành viên thực hiện ghi ngay một mục vào `AI-LOG.md` (`Tool`, `Asked for`, `Kept`, `Changed`, `Rejected`, `By hand`).
