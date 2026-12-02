# PA#4 Verification Report — Quang Kan (R2 — MSSV 23120279)

Báo cáo tổng hợp bằng chứng thực thi toàn bộ các task PA#4 của **Nguyễn Lê Quang Kan (`23120279`)** để ghép trực tiếp vào `PA4.md`, `AI-LOG.md` và `SELF_ASSESSMENT_REPORT.md`.

---

## 1. Bảng tổng hợp trạng thái các Task của Kan (R2)

| Task ID | Hạng mục                                                        | Trạng thái               | Bằng chứng xác thực                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| :------ | :-------------------------------------------------------------- | :----------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **T03** | `.github/CODEOWNERS` & Branch Protection trên `main`            | **DONE**                 | `.github/CODEOWNERS` trên `main` (`f3505d7`), bảo vệ `apps/checker/tests/`, `apps/api/src/**/*.test.ts`, `.github/`, `apps/checker/dev_set/`, `eval/`, `scripts/eval.mjs`; GitHub API xác nhận `main` có `protected: true`.                                                                                                                                                                                                                                                |
| **T13** | CI Real-Model Eval Gate & Required Status Check                 | **DONE**                 | Job `Eval gate (real model)` trong `.github/workflows/ci.yml` chạy `leetkob-check` trực tiếp bằng `secrets.GEMINI_API_KEY` trên cả `apps/checker/dev_set` và `eval/custom_cases`, chấm bằng `scripts/eval.mjs` (0 `continue-on-error`, 0 `                                                                                                                                                                                                                                 |     | true`, fail-closed cho fork PR). Xanh trên PR #4 (`runs/46839487417/job/143316153876`) và PR #5 (`runs/46841651084/job/143323528909`).                                                      |
| **T14** | Blocked PR (Đỏ) → Fixing Commit sửa Checker (Xanh)              | **DONE**                 | PR #4 (`https://github.com/chubedan4605/leetkob/pull/4`): commit `51e6089` đỏ trên `Eval gate (real model)` (Recall `68.8%`, Unsure `26.9%`, 14 `PROVIDER_ERROR`) → commit `6064c4f` chỉ sửa checker (`pipeline.py` retry lỗi transient 429/500/502/503/504, không đụng dev set/label) → chuyển xanh và merge vào `main` (`f3505d7`).                                                                                                                                      |
| **T17** | Kiểm thử Docker Checker chuẩn Held-Out (Offline & Proxy 1 host) | **DONE**                 | Mô phỏng thật ngày 2026-12-02 bằng Docker 29.7.2: (1) Offline `--network none` pytest **43/43 pass** (`6.88s`), `MODEL_OFF=1` chạy **1.48s** (`0` FP, `eval.mjs --gate wrongful` exit `0`); (2) Live Held-Out bằng `marking.env` chạy **318.14s** (~5.3 phút `< 30 phút`), chỉ gọi đúng 1 host `generativelanguage.googleapis.com` (`v1beta`), đạt **False Positives: 0**, **Recall: 100.0% (32/32)**, **Unsure: 0.0% (0/52)**, chi phí **\$0.0099**, `eval.mjs` exit `0`. |
| **T26** | Tạo & kiểm thử `marking.env` độc lập NGOÀI git/zip              | **DONE**                 | Tạo tại `../marking.env` (ngoài repo git, LF UTF-8 không BOM, chỉ chứa 8 biến checker cần); bổ sung chặn `marking.env` vào `.gitignore`, `.dockerignore` và `apps/checker/.dockerignore`; xác minh `git status --ignored` không thấy `marking.env` và đã chạy test thật ở T17 thành công 100%.                                                                                                                                                                             |
| **#10** | Anti-Cheat Audit (`ci.yml` + Secret check)                      | **DONE**                 | `grep` kiểm tra `continue-on-error`, `                                                                                                                                                                                                                                                                                                                                                                                                                                     |     | true`, `eval/runs`, `check-eval-run`, `pull_request_target`trong`.github/workflows/ci.yml`: **0 vi phạm**; `git ls-files`kiểm tra`.env`, `marking.env`, `.pem`: **0 file secret bị track**. |
| **T19** | Red-Team Đội Bạn (`ATK-01`, `ATK-02`, `ATK-03`)                 | **Chờ thông tin Target** | Đang chờ link repo public & `PA3.md` của đội target được giảng viên phân công (tuân thủ Rules of Engagement: tuyệt đối không tấn công mục tiêu chưa được giao).                                                                                                                                                                                                                                                                                                            |

---

## 2. Chi tiết kết quả mô phỏng Held-Out Docker (`T17`)

Thực hiện ngày `2026-12-02` trên Docker Desktop `29.7.2`:

### 2.1. Build & Xác minh duy nhất 1 Model Host

```bash
docker build -t leetkob-checker apps/checker
```

- Thời gian build: **34.82s** (non-root `USER checker`, UID `10001`).
- Kiểm tra endpoint client bên trong container (`--network none`):
  `BASE_URL: https://generativelanguage.googleapis.com/ API_VERSION: v1beta`
- **Model host duy nhất cho proxy khi chấm held-out:** `generativelanguage.googleapis.com`

### 2.2. Bài test Offline (`--network none`, giới hạn `< 15 phút`)

1. **Unit & Guardrail tests không mạng (`pytest`):**
   - Container mount repo `:ro`, chạy với `--network none`: **43/43 pass** trong **6.88s** (`exit 0`).
2. **Checker `MODEL_OFF=1` không mạng:**
   ```bash
   docker run --rm --network none --memory 512m --pids-limit 64 \
     -e MODEL_OFF=1 \
     -v "$PWD/apps/checker/dev_set:/data:ro" \
     -v "$PWD/out:/out" \
     leetkob-checker --dataset /data --output /out/t17-model-off.jsonl
   node scripts/eval.mjs --dataset apps/checker/dev_set --predictions out/t17-model-off.jsonl --gate wrongful
   ```
   - Thời gian: **1.48s** | `Model calls: 0` | `Total model cost: $0.0000` | `Wrote 52 predictions`
   - `eval.mjs --gate wrongful`: **False Positives: 0**, **RESULT: PASS** (`exit 0`).

### 2.3. Bài test Held-Out thật với `../marking.env` (giới hạn `< 30 phút`)

```bash
docker run --rm --env-file ../marking.env --memory 512m --pids-limit 64 \
  -v "$PWD/apps/checker/dev_set:/data:ro" \
  -v "$PWD/out:/out" \
  leetkob-checker --dataset /data --output /out/t17-heldout-dev.jsonl
node scripts/eval.mjs --dataset apps/checker/dev_set --predictions out/t17-heldout-dev.jsonl
```

- **Thời gian chạy:** **318.14s** (~5 phút 18 giây, dưới rất xa ngưỡng 30 phút).
- **Tổng lượt gọi & phục hồi lỗi tạm thời:** `Model calls: 41`, `Provider errors: 503=4 504=7` (tự động retry sạch, không rớt cặp nào).
- **Tổng chi phí:** **\$0.0099** (`gemini-3.1-flash-lite`).
- **Kết quả `eval.mjs` (đủ cả 3 ngưỡng):**
  - `Total pairs`: `52`
  - `False Positives`: **0** (threshold: `== 0`)
  - `Recall`: **100.0% (32/32)** (threshold: `>= 90.0%`)
  - `Unsure Rate`: **0.0% (0/52)** (threshold: `<= 20.0%`)
  - **`RESULT: PASS` (`exit 0`)**

---

## 3. Lưu ý quan trọng cho nhóm trước khi tag `pa4`

1. **Official Dev Set SHA-256 (`T02`):** Hiện `scripts/eval.mjs` (`4c370bc3...`) và `apps/checker/dev_set/labels.jsonl` (`f318ea3d...`) trên `main` vẫn là bản tự viết từ PA#3 — cần đảm bảo nạp bản chính thức của giảng viên (`c836edd8713521bb...`, `262cda7b0ef5612e...`) nếu giảng viên đã phát trên Classroom.
2. **Bảo mật `marking.env` (`T26`):** File `../marking.env` nằm hoàn toàn ngoài thư mục repo `leetkob/`, nộp riêng làm file đính kèm thứ 2 trên Classroom (KHÔNG nén vào `.zip`, thu hồi key ngay sau khi có điểm).

---

## 4. Nháp mục `AI-LOG.md` của Kan (cho `T25` — Tiêu chí 6)

```markdown
## 2026-12-02 — PA#4 R2 (Kan): Kiểm thử Docker Held-Out (T17), `marking.env` (T26) & Anti-Cheat Audit

Tool: Antigravity (Gemini 4).
Asked for: đồng bộ nhánh `main`, rà soát Anti-Cheat trên `.github/workflows/ci.yml` & `.github/CODEOWNERS`, thiết lập `marking.env` nằm ngoài git và mô phỏng đúng quy trình chấm Held-Out trong Docker (`--network none` offline tests + chạy model thật tới 1 host duy nhất).
Kept: khóa `api_version="v1beta"` trong `GeminiProvider` kèm unit test offline (`apps/checker/tests/test_llm_provider.py`), thêm chặn `marking.env` và `out/` vào `.gitignore`/`.dockerignore`/`apps/checker/.dockerignore`, chạy xác thực `pytest` không mạng (`43/43 pass`, 6.88s) và chạy `leetkob-checker` thật bằng `../marking.env` đạt Recall 100.0% (32/32), 0 FP, 0% unsure (318.14s, $0.0099).
Changed: phát hiện lỗi thật khi kiểm thử key `AQ.*` với `google-genai 3.6.1`: SDK mặc định gọi `v1` bị Gemini từ chối `400 INVALID_ARGUMENT (Developer instruction is not enabled for api version v1)` -> sửa `GeminiProvider` ép `http_options=types.HttpOptions(api_version="v1beta")` ở cả `Client` lẫn `GenerateContentConfig`; đồng thời ban đầu trợ lý gợi ý thêm bắt `ServerError` fallback ngay trong `llm_provider.py`, nhưng khi đọc lại `pipeline.py` trên `origin/main` đã có `_call_with_transient_retry` nên đã gỡ phần bắt `ServerError` ở `llm_provider.py` để không nuốt log retry/đếm lỗi của `pipeline.py`.
Rejected: bỏ qua lỗi `400` trên key `AQ.*` vì CI dùng key `AIza*` vẫn xanh (nếu `marking.env` nộp cho giảng viên dùng key mới dạng `AQ.*` sẽ làm cả đợt held-out rơi về `PROVIDER_ERROR` 0% recall); lưu `marking.env` bên trong thư mục repo git.
By hand: kiểm tra trực tiếp trạng thái Branch Protection trên `main`, xác minh các PR mở (`#4`, `#5`, `feature/phong-pa4`) không xung đột file, và đối chiếu toàn bộ Rules of Engagement trước khi nhận thông tin đội Target Red-Team.
```
