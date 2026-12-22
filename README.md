# LeeTKOB — C++17 Lab Grading & Constraint Review Platform

Hệ thống chấm bài C++17 sau hạn nộp kết hợp **Luật cứng AST (`tree-sitter-cpp`) + Mô hình LLM (`gemini-3.1-flash-lite`)** soát ràng buộc đề và đề xuất trừ điểm kèm dòng code làm bằng chứng, bắt buộc qua **Hàng chờ duyệt TA (Human Gate)** trước khi Publish.

Tuân thủ đầy đủ _Class Brief_ và [LeeTKOB FAQ (FAQ-01 → FAQ-14)](https://github.com/tkob-team/LeeTKOB-FAQ/blob/main/FAQ.md).

---

## Cấu trúc Monorepo

```text
leetkob/
├── packages/
│   └── contracts/        # Nguồn sự thật chung: Zod DTOs, RFC 9457 Problem Details, Queue Payloads
├── apps/
│   ├── api/              # Core API (Fastify + TypeScript + Prisma + PostgreSQL + Human Gate)
│   ├── judge/            # Judge Worker (TypeScript + hardened Docker C++17 sandbox — KHÔNG DB, KHÔNG LLM Key)
│   ├── checker/          # Constraint Checker (Python 3.11+ + tree-sitter-cpp + google-genai + CLI + Guardrails)
│   └── web/              # Giao diện Sinh viên & Hàng chờ duyệt TA chống duyệt mù (React + Vite + Tailwind)
├── docs/
│   └── postmortem/       # Post-mortem sự cố thật (PA#5): 2026-12-01 Gemini 503 làm đỏ Eval gate
├── eval/
│   ├── custom_cases/     # Bộ ca tự viết (trap, injection, disguised)
│   └── runs/             # Lần chạy lưu trữ từ PA#3
├── scripts/
│   ├── eval.mjs          # Bộ chấm Eval Gate (0 trừ oan, Recall >= 90%, Unsure <= 20%)
│   ├── check-dev-set.sh  # Kiểm tra mọi .cpp biên dịch & qua test, labels.jsonl khớp cặp
│   ├── compare-runs.mjs  # So sánh nhiều lần chạy lặp trên cùng commit
│   ├── deploy.sh         # Deploy một git ref trên server (kèm health check + rollback)
│   ├── deploy-remote.sh  # Deploy từ laptop qua SSH (một lệnh)
│   └── rollback.sh       # Quay về bản trước (.deploy/previous)
├── infra/
│   ├── docker-compose.yml
│   └── caddy/Caddyfile
├── docs/deploy.md        # Triển khai, cấu hình từng môi trường, rollback
├── PA3.md                # Hồ sơ bàn giao PA#3
├── PA4.md                # Hồ sơ bàn giao PA#4 (CI Eval Gate, Repeated Runs, Where we stop it, Model Host)
├── AGENTS.md             # Quy tắc 3 mức quyền trợ lý AI & ranh giới bảo mật
└── AI-LOG.md             # Nhật ký sử dụng AI của nhóm
```

---

## Phân công theo vai trò (Nhóm `23120279 - 23120321 - 23120322`)

- **R1 — Lâm Nhật Phong (`23120321`):** Auth/RBAC theo lớp (FAQ-01), Lab/Submission lifecycle (FAQ-02..07), Human Gate (server-side random `ceil(10%)` pass sampling, API Publish refusal), Review Queue UI & tài liệu bàn giao.
- **R2 — Nguyễn Lê Quang Kan (`23120279`):** Redis Queue & exactly-once Judge Worker, Docker C++17 sandbox 9+1 chuẩn, CI Quality/Eval/Attack Gate, `CODEOWNERS`, Held-Out Docker verification & `marking.env`.
- **R3 — Lê Thanh Phong (`23120322`):** Line-preserving C++ sanitizer, `tree-sitter-cpp` hard rules, Gemini structured output & 5 Guardrails (`G1–G5`), CLI `leetkob-check`, Redis checker worker & custom eval suite.

---

## Cài đặt cục bộ

### 1. TypeScript Workspace

```bash
pnpm install --frozen-lockfile
pnpm db:generate
```

### 2. Python Checker (Virtualenv cục bộ)

```bash
# Linux / macOS
python3 -m venv apps/checker/.venv
apps/checker/.venv/bin/pip install -r apps/checker/requirements.txt
apps/checker/.venv/bin/pip install -e apps/checker

# Windows PowerShell
python -m venv apps/checker/.venv
apps/checker/.venv/Scripts/pip install -r apps/checker/requirements.txt
apps/checker/.venv/Scripts/pip install -e apps/checker
```

---

## Lệnh chấm Offline Checks & Guardrail Tests (PA#4 — Không mạng, `< 15 phút`)

Sau khi đã cài đặt dependencies ở trên, toàn bộ lệnh kiểm thử sau chạy **hoàn toàn không cần mạng** (sử dụng fake provider & in-memory repositories):

```bash
# 1. TypeScript format, lint, typecheck, unit, contract, Human Gate & idempotency tests
pnpm format:check
pnpm lint
pnpm typecheck
pnpm test

# 2. Toàn bộ unit tests & 5 Guardrail tests của Checker (G1–G5, fake model, offline)
apps/checker/.venv/bin/python -m pytest apps/checker/tests -v

# 3. Kiểm tra dataset biên dịch & labels hợp lệ
bash scripts/check-dev-set.sh leetkob-eval
bash scripts/check-dev-set.sh apps/checker/dev_set
bash scripts/check-dev-set.sh eval/custom_cases

# 4. Chạy Checker chế độ tắt model (MODEL_OFF=1, 0 gọi mạng, hard rules only)
MODEL_OFF=1 apps/checker/.venv/bin/leetkob-check \
  --dataset apps/checker/dev_set \
  --output out/dev-model-off.jsonl
node scripts/eval.mjs \
  --dataset apps/checker/dev_set \
  --predictions out/dev-model-off.jsonl \
  --gate wrongful
```

---

## Lệnh chấm Held-Out Run trong Docker (PA#4 — `< 30 phút`)

### Model Host duy nhất cho Proxy Allowlist

```text
generativelanguage.googleapis.com
```

Container `leetkob-checker` chỉ gửi request HTTPS (`v1beta`) tới đúng duy nhất host **`generativelanguage.googleapis.com`** và không mở bất kỳ kết nối mạng nào khác.

### Biến môi trường trong `marking.env` (nộp riêng ngoài git/zip)

- **Bắt buộc:** `GEMINI_API_KEY=<key-for-held-out-run>`
- **Tùy chọn (mặc định đã đặt sẵn trong code):**
  - `LLM_MODEL=gemini-3.1-flash-lite`
  - `LLM_TIMEOUT_SECONDS=15`
  - `LLM_MIN_INTERVAL_SECONDS=4.5`
  - `LLM_TRANSIENT_RETRIES=3`
  - `LLM_RETRY_BASE_SECONDS=5`
  - `LLM_TIMEOUT_RETRIES=1` (số lần thử lại khi một lệnh gọi mô hình quá `LLM_TIMEOUT_SECONDS`; `0` = tắt)
  - `LAB_MAX_COST_USD=1.00`

### Bộ dev set đã công bố (`leetkob-eval/`) và `eval.mjs` gốc

Bộ dev set của môn nằm nguyên vẹn ở `leetkob-eval/` (không sửa byte nào); checker đọc đúng định dạng đã công bố (`constraints.json` dùng trường `text`; vẫn nhận `description` của bộ team). CI gate chính chạy trên bộ này với `eval.mjs` đã công bố:

```bash
MODEL_OFF=1 apps/checker/.venv/bin/leetkob-check --dataset leetkob-eval --output out/published-model-off.jsonl
node leetkob-eval/eval.mjs --data leetkob-eval --predictions out/published-model-off.jsonl --json out/published-summary.json
```

Mã thoát của `eval.mjs`: `0` đạt, `1` rớt ngưỡng, `2` đầu vào không hợp lệ.

### Nhật ký từng lần gọi mô hình (`--call-log`)

`leetkob-check --call-log <file.jsonl>` (hoặc biến môi trường `CHECKER_CALL_LOG`) ghi mỗi dòng JSON cho **mỗi lần thử** gọi provider, kể cả retry: `ts` (UTC), `solution`, `constraints`, `model`, `request_id`, `input_tokens`, `output_tokens`, `cost_usd`, `latency_ms`, `outcome` (`ok` | `invalid_schema` | `timeout` | `provider_error`) và với `provider_error` thêm `http_code`/`http_status`. File không chứa prompt, mã nguồn, nội dung lỗi hay key. CI truyền `--call-log` cho mọi lần chạy mô hình thật và tải file lên artifact.

### Build & Run Checker Image

```bash
# 1. Build non-root checker image (UID 10001)
docker build -t leetkob-checker apps/checker

# 2. Chạy chế độ offline (MODEL_OFF=1, --network none)
docker run --rm --network none --memory 512m --pids-limit 64 \
  -e MODEL_OFF=1 \
  -v "$PWD/apps/checker/dev_set:/data:ro" \
  -v "$PWD/out:/out" \
  leetkob-checker --dataset /data --output /out/predictions-offline.jsonl

# 3. Chạy Held-Out với mô hình thật dùng marking.env (nằm ngoài repo)
docker run --rm --env-file /path/to/marking.env --memory 512m --pids-limit 64 \
  -v "/path/to/held_out_dataset:/data:ro" \
  -v "/path/to/out:/out" \
  leetkob-checker --dataset /data --output /out/predictions.jsonl

# 4. Chấm kết quả với eval.mjs
node scripts/eval.mjs \
  --dataset /path/to/held_out_dataset \
  --predictions /path/to/out/predictions.jsonl
```

---

## Khởi chạy toàn bộ stack Local / Production (Docker Compose)

```bash
cp .env.example .env
# Điền GEMINI_API_KEY, POSTGRES_PASSWORD, REDIS_PASSWORD, REDIS_CHECKER_PASSWORD vào .env
docker compose -f infra/docker-compose.yml --env-file .env up -d --build
```

---

## Mô hình LLM & Dự toán chi phí (Proposal Mục 7.2)

- **Mô hình mặc định:** `gemini-3.1-flash-lite` (SDK `google-genai`, endpoint `v1beta` tại `generativelanguage.googleapis.com`).
- **Đơn giá tham chiếu:** `$0.25 / 1M input tokens`, `$1.50 / 1M output tokens`.
- **Chi phí thực đo trên dev-set (30 bài nộp Accepted, 52 cặp ràng buộc):** ~**$0.0094–$0.0100 / lần chạy** (~**$0.00033 / bài nộp**).
- **Dự toán cho 1 lab 80 bài Accepted (× 2 ràng buộc ngữ nghĩa, 1 lần gọi gộp/bài):**
  `80 bài × (2.500 input tokens × $0.25/1M + 400 output tokens × $1.50/1M) ≈ $0.098 / lab` (biên an toàn có retry ≤ **$0.20 / lab**).
- **Giới hạn chi tiêu cứng:** mỗi lab `LAB_MAX_COST_USD=1.00`, toàn tiến trình worker `CHECKER_MAX_SPEND_USD=5.00` (vượt trần tự động chuyển toàn bộ cặp còn lại sang `unsure` kèm mã `COST_BUDGET_EXCEEDED` hiển thị rõ cho TA theo FAQ-09).
