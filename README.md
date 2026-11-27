# LeeTKOB — Monorepo Base

Hệ thống chấm bài C++ sau hạn nộp kết hợp **Luật cứng (`tree-sitter-cpp`) + Mô hình LLM (`gemini-3.1-flash-lite`)** soát ràng buộc đề và đề xuất trừ điểm kèm dòng code làm bằng chứng.

Tuân thủ đầy đủ _Class Brief_ và [LeeTKOB FAQ (FAQ-01 → FAQ-14)](https://github.com/tkob-team/LeeTKOB-FAQ/blob/main/FAQ.md).

---

## Cấu trúc Monorepo

```text
leetkob/
├── packages/
│   └── contracts/        # Nguồn sự thật chung: Zod DTOs, RFC 9457 Problem Details, Queue Payloads
├── apps/
│   ├── api/              # Core API (Fastify + TypeScript + Prisma + PostgreSQL + SSE Realtime)
│   ├── judge/            # Judge Worker (TypeScript + isolate 2.x sandbox — KHÔNG DB, KHÔNG LLM Key)
│   ├── checker/          # Constraint Checker (Python 3.11+ + tree-sitter-cpp + google-genai + CLI)
│   └── web/              # Giao diện Sinh viên & Hàng chờ duyệt TA chống duyệt mù (React + Vite + Tailwind)
├── docs/
│   └── contract/         # Đặc tả hợp đồng API chuẩn RFC 9457 (PA#2 Feature I3)
├── scripts/
│   └── eval.mjs          # Bộ chấm Eval Gate (0 trừ oan, Recall >= 90%, Unsure <= 20%)
├── infra/
│   ├── docker-compose.yml
│   └── caddy/Caddyfile
├── AGENTS.md             # Quy tắc 3 mức quyền trợ lý AI & ranh giới bảo mật (PA#2 Feature I1)
└── AI-LOG.md             # Nhật ký sử dụng AI của nhóm
```

---

## Phân công theo vai trò (Song song qua `@leetkob/contracts`)

- **R1 — Lớp, Điểm & Giao diện luồng chính (`apps/api`, `apps/web`):** Xác thực, RBAC theo lớp (FAQ-01), Lab/Constraint lifecycle (FAQ-06, FAQ-07), nộp bài Idempotent trước hạn server (FAQ-02, FAQ-03), Publish transactional (FAQ-12), Khiếu nại 7 ngày (FAQ-13, FAQ-14).
- **R2 — Judge, Sandbox & Hạ tầng (`apps/judge`, `infra/`, `.github/workflows/`):** Tích hợp `isolate 2.x` cgroup v2 (FAQ-05), bộ test tấn công sandbox (D3), Docker/Caddy deploy, OpenTelemetry & k6 load test 80 bài nộp đồng thời.
- **R3 — Tính năng LLM, Eval & Hàng chờ duyệt (`apps/checker`, `apps/web`):** Sanitizer giữ nguyên số dòng gốc, luật cứng `tree-sitter-cpp`, gọi `gemini-3.1-flash-lite` qua `google-genai`, Guardrail khớp dòng gốc, CLI xuất JSONL, giao diện duyệt theo nhóm chống duyệt mù.

---

## Khởi chạy nhanh (Quickstart)

### 1. Cài đặt TypeScript Workspace

```bash
pnpm install
pnpm db:generate
```

### 2. Cài đặt Python Checker (Virtualenv cục bộ)

```powershell
# Windows PowerShell
python -m venv apps/checker/.venv
apps/checker/.venv/Scripts/pip install -r apps/checker/requirements.txt
apps/checker/.venv/Scripts/pip install -e apps/checker
```

### 3. Chạy Hạ tầng Local (Postgres, Redis, MinIO)

```bash
cp .env.example .env
docker compose -f infra/docker-compose.yml up -d postgres redis minio
```

### 4. Chạy toàn bộ Quality Gate (Giống hệt CI — Feature I2)

```bash
pnpm format:check
pnpm lint
pnpm typecheck
pnpm test
apps/checker/.venv/Scripts/python -m pytest apps/checker/tests -v
```

---

## Mô hình LLM & Dự toán chi phí (Proposal Mục 7.2)

- **Mô hình mặc định:** `gemini-3.1-flash-lite` (SDK chính thức `google-genai`), dự phòng `gemini-3.5-flash-lite`.
- **Chi phí ước tính mỗi lab (80 bài Accepted × 2 ràng buộc ngữ nghĩa):** ~**0,20 USD / lab**.
- **Giới hạn chi tiêu tài khoản:** **10,00 USD**; giới hạn mỗi lab (`LAB_MAX_COST_USD`): **1,00 USD** (vượt trần tự động chuyển các cặp còn lại sang `unsure` theo FAQ-09).
