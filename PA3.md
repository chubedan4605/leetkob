# PA#3 — LeeTKOB Prototype

**Nhóm thực hiện:**

- Nguyễn Lê Quang Kan (`23120289`) — R2: Queue, Judge Sandbox 9 chuẩn, CI & Integration
- Lâm Nhật Phong (`23120321`) — R1: Auth/RBAC, Lab/Submission/Review Queue API & UI, Deploy Hardening, Custom Eval
- Lê Thanh Phong (`23120322`) — R3: Constraint Checker (`tree-sitter-cpp` + Gemini), Guardrails, CLI, Worker & Dev-set Eval

---

## 1. Deployment URL

- **Live URL:** `<CẦN ĐIỀN: URL deployment đang chạy online (VD: http://<ip-hoac-domain>)>`
- **Thời gian duy trì:** Chạy liên tục từ hạn nộp PA#3 cho đến khi có điểm PA#4.

---

## 2. Synthetic Test Accounts & LLM Spending Cap

Toàn bộ tài khoản được seed bởi [`apps/api/prisma/seed.ts`](apps/api/prisma/seed.ts) (định nghĩa tại [`apps/api/src/modules/auth/test-accounts.ts`](apps/api/src/modules/auth/test-accounts.ts)), **không chứa dữ liệu cá nhân thật** và **không tạo sẵn Lab** để kiểm thử tạo lab `sort-merge` trực tiếp qua UI/API.

| Vai trò        | Họ tên           | Email                   | Mật khẩu            | Lớp                        | Mã SV      |
| :------------- | :--------------- | :---------------------- | :------------------ | :------------------------- | :--------- |
| **Admin**      | Demo Admin       | `admin@leetkob.test`    | `AdminPassword123!` | Toàn hệ thống              | —          |
| **TA (Lớp A)** | Demo TA Class A  | `ta1@leetkob.test`      | `TaOnePassword123!` | `CS101-A` (`JOIN-CS101-A`) | —          |
| **TA (Lớp B)** | Demo TA Class B  | `ta2@leetkob.test`      | `TaTwoPassword123!` | `CS101-B` (`JOIN-CS101-B`) | —          |
| **Student 1**  | Demo Student One | `student1@leetkob.test` | `StudentOne123!`    | `CS101-A`                  | `DEMO0001` |
| **Student 2**  | Demo Student Two | `student2@leetkob.test` | `StudentTwo123!`    | `CS101-A`                  | `DEMO0002` |

- **LLM API Spending Cap:**
  - Giới hạn chi tiêu tài khoản Gemini API: **10.00 USD** (đặt trên billing/quota).
  - Giới hạn cứng trong ứng dụng: mỗi lab `LAB_MAX_COST_USD=1.00`, mỗi tiến trình checker worker `CHECKER_MAX_SPEND_USD=5.00` (vượt trần tự động dừng gọi model và trả `unsure`).

---

## 3. CI Run (Tag `pa3` — Bao gồm toàn bộ 9+1 Sandbox Attack Tests)

- **Workflow:** [`.github/workflows/ci.yml`](.github/workflows/ci.yml) — gồm 3 job: `ts-quality-gate`, `sandbox-9-attack-tests` (chạy 9+1 file C++ tấn công thật trong Docker sandbox không root, không mạng, không mount host/socket + kiểm tra idempotency) và `python-checker-and-eval-gate`.
- **CI Run của tag `pa3`:** `<CẦN ĐIỀN: dán link https://github.com/chubedan4605/leetkob/actions/runs/<run-id> sau khi push tag pa3>`
- **Trang theo dõi CI của tag `pa3`:** https://github.com/chubedan4605/leetkob/actions/workflows/ci.yml?query=branch%3Apa3

---

## 4. Checker CLI, Docker Build & `MODEL_OFF=1`

- **Chạy CLI cục bộ (sau khi cài `apps/checker`):**
  ```bash
  leetkob-check --dataset apps/checker/dev_set --output out/predictions.jsonl
  node scripts/eval.mjs --dataset apps/checker/dev_set --predictions out/predictions.jsonl
  ```
- **Build Docker image cho Checker:**
  ```bash
  docker build -t leetkob-checker apps/checker
  ```
- **Chạy Checker qua Docker (có gọi model):**
  ```bash
  docker run --rm -e GEMINI_API_KEY \
    -v "$PWD/apps/checker/dev_set:/data:ro" \
    -v "$PWD/out:/out" \
    leetkob-checker --dataset /data --output /out/predictions.jsonl
  ```
- **Cờ tắt model (`MODEL_OFF=1`) — chỉ chạy hard rules, không mở mạng:**
  ```bash
  docker run --rm --network none -e MODEL_OFF=1 \
    -v "$PWD/apps/checker/dev_set:/data:ro" \
    -v "$PWD/out:/out" \
    leetkob-checker --dataset /data --output /out/predictions.jsonl
  ```

---

## 5. Dev-Set Real-Model Eval Run (Đã commit)

- **Thư mục kết quả:** [`eval/runs/2026-11-dev/`](eval/runs/2026-11-dev/)
  - **Predictions:** [`eval/runs/2026-11-dev/predictions.jsonl`](eval/runs/2026-11-dev/predictions.jsonl) (52 dòng, một dòng cho mỗi cặp bài giải × ràng buộc)
  - **Eval report (`eval.mjs`) + metadata:** [`eval/runs/2026-11-dev/eval-summary.txt`](eval/runs/2026-11-dev/eval-summary.txt)
  - **Run log:** [`eval/runs/2026-11-dev/run.log`](eval/runs/2026-11-dev/run.log)
- **Kết quả:** trừ oan **0** · recall có bằng chứng đúng **93,8%** (30/32) · unsure **3,8%** (2/52, cả hai là `TIMEOUT`)
- **Model & chi phí:** `gemini-3.1-flash-lite` (`PROMPT_VERSION=v1.1.0`), tổng chi phí ~**0,0094 USD**
- **Custom eval cases (6 cases gồm trap & injection):** [`eval/custom_cases/`](eval/custom_cases/)

### Cần biết khi đọc con số này

- **Dev set do nhóm tự viết** (`apps/checker/dev_set/`, 3 bài, 30 lời giải, 52 cặp: 32 vi phạm / 20 hợp lệ), không phải dev set của giảng viên; cùng người viết prompt nên đây là số đo tự chấm, n nhỏ — một cặp sai làm recall đổi ~3 điểm.
- **CI có hai lớp chặn:** (1) chạy `leetkob-check` với `MODEL_OFF=1` — chỉ kiểm tra luật cứng + guardrail, không kiểm tra mô hình; (2) chấm lại file predictions đã commit và chặn khi có trừ oan (recall/unsure chỉ báo cáo ở PA#3), đồng thời báo đỏ nếu `PROMPT_VERSION` đổi mà chưa chạy lại.
- Mọi lời giải trong dev set đã được compile và chạy đúng test (`scripts/check-dev-set.sh`, cũng chạy trong CI).

---

## 6. Screen Recording Video (≤ 5 phút)

- **Video Link:** `<CẦN ĐIỀN: Link Google Drive / YouTube (Unlisted) quay luồng Tiêu chí 1 trên deployment thật, ≤ 5 phút>`
