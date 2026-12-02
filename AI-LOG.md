# AI-LOG — LeeTKOB Implementation Repository

One entry per task where an assistant did part of the work.
Letters: **A** = Nguyễn Lê Quang Kan (23120279), **B** = Lâm Nhật Phong (23120321), **C** = Lê Thanh Phong (23120322).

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

## 2026-11-29 — Hoàn thiện toàn bộ phần việc PA#3 của Kan: Queue, Idempotency, Docker Sandbox 9 chuẩn, CI & Integration (Kan)

Tool: Antigravity (Gemini 4).
Asked for: triển khai lần lượt và commit tách bạch các task T05 (Queue & Worker), T06 (Idempotency tắt/bật worker), T07 (Docker Sandbox 9 chuẩn + compile cô lập), T12 (9+1 Attack Submissions C++), T13 (CI GitHub Actions trên push/PR/tag pa3) và T17 (nối Accepted -> Checker -> Review Queue) trên nhánh `feature/kan-task`.
Kept: tách riêng API đẩy job sang Redis Queue (`LMOVE` / `BRPOPLPUSH` sang hàng chờ `processing` có thu hồi khi sập) và Judge Worker chạy tiến trình riêng không chứa DB/LLM key; lưu verdict đúng 1 lần theo `submissionId`; bộ 9+1 bài tấn công C++ thực tế (kèm `volatile` chống compiler optimize bỏ cấp phát 1 GiB RAM ở bài OOM); nối luồng `Accepted` gọi Python `tree-sitter-cpp` (`MODEL_OFF=1`) đổ vào TA Review Queue và khóa Publish trước khi duyệt.
Changed: phát hiện lỗi kỹ thuật của bản thiết kế đầu dùng `docker cp` vào container có `--tmpfs /tmp` (Docker tmpfs khi start sẽ che mất file copy ở overlay layer) -> đổi sang truyền mã nguồn và POSIX `tar` qua `stdin` của `docker run -i` không cần mount host `-v`; bỏ cờ `--rm` trên container chạy bài để kịp kiểm tra `docker inspect --format={{.State.OOMKilled}}` phân biệt chính xác `MLE` với `TLE` rồi dọn trong khối `finally`; bổ sung `.gitattributes` + `sed -i 's/\r$//'` tránh lỗi CRLF trên Linux CI cho script `.sh`.
Rejected: chạy `g++` trên host ngoài sandbox; truyền trực tiếp `GEMINI_API_KEY` hay kết nối DB vào tiến trình `apps/judge` (vi phạm ranh giới bảo mật Chuẩn 9); chạy Prettier format đè lên thư mục `.agents/skills/` bên thứ ba (thêm `.prettierignore`).
By hand: rà soát đủ 9+1 tiêu chí trên tab `Sandbox_9_Chuan` và Rubric Tiêu chí 2 (20đ), kiểm tra lịch sử commit tách bạch từng task trên nhánh `feature/kan-task`.

## 2026-11-29 — Hoàn thiện phần việc PA#3 của Phong: Auth/RBAC, TA Lab Creation, Redis Checker Bridge, Review Queue, Custom Eval & Hardened Compose

Tool: Antigravity (Gemini 4).
Asked for: lập kế hoạch và triển khai tách bạch từng commit cho các task T02 (JWT Auth + Class RBAC + Seed 5 test accounts), T03 (API & UI TA tạo Lab + Test Cases + Constraints), T04 + cầu nối Redis Checker (Prisma repository, đẩy `checker:jobs` khi Judge `AC`, đọc `checker:results` ghi `CheckRun` + `Finding`, ẩn verdict trước Publish cho SV), T10 (API quyết định TA theo FAQ-09 + UI Review Queue 4 nhóm + bảng tổng hợp + chặn Publish), T11 (6 custom eval cases gồm trap & injection), và T18 (Dockerfiles + hardening `infra/docker-compose.yml` theo yêu cầu TV3).
Kept: Auth dùng `node:crypto` thuần (`scryptSync` + JWT `HS256`, 0 dependency mới); seed chỉ tạo 2 lớp và 5 tài khoản giả định không tạo sẵn lab `sort-merge`; thêm cột `inputText`/`outputText` vào `TestCase` để loại bỏ phụ thuộc MinIO ở PA#3; tách biệt `checker_net` (có Internet cho Gemini) với `judge_queue_net` (`internal: true`, không Internet); bật `--requirepass` và đóng cổng `6379` Redis ra ngoài host; viết `HardCostCapTracker` giới hạn trần chi phí cứng cả theo lab lẫn toàn worker Python bằng RESP client thuần (0 thư viện mới); bộ 6 custom cases tách riêng ở `eval/custom_cases/` đạt 0 false positive khi chạy `MODEL_OFF=1`.
Changed: phát hiện ban đầu `apps/web/src/lib/api.ts` lỗi TS2339 với `import.meta.env` do thiếu `vite-env.d.ts` -> bổ sung `apps/web/src/vite-env.d.ts`; phát hiện bản gốc `AI-LOG.md` ghi nhầm tên 3 bạn Product Owners thay vì 3 thành viên nhóm -> cập nhật đúng MSSV & họ tên nhóm; phát hiện `apps/checker/requirements.txt` không có gói `redis` -> đổi sang cài client RESP2 tối giản bằng `socket` chuẩn của Python thay vì tự ý thêm thư viện vi phạm Mức 2 `AGENTS.md`; chuẩn hóa bộ đọc `checker:results` chấp nhận cả `camelCase` lẫn `snake_case` và cho cấu hình tên queue qua biến môi trường để khớp linh hoạt với worker của TV3.
Rejected: seed sẵn lab `sort-merge` trong `prisma/seed.ts` (vi phạm Tiêu chí 1 khiến mất điểm xuống khung 8–12đ); thêm nút "Duyệt tất cả" cho nhóm LLM violations (vi phạm quy tắc chống duyệt mù trong `AGENTS.md`); mở cổng `6379:6379` Redis ra ngoài host hoặc trả trường `findings`/`deduction` trong API sinh viên trước khi Publish (vi phạm Syllabus Rule 40đ và dễ bị tấn công ở PA#4).
By hand: đối chiếu toàn bộ luồng với Rubric PA#3 Tiêu chí 1, 5, 6, 7, 8, xác nhận các thay đổi Mức 2 (`schema.prisma`, `packages/contracts`, `infra/docker-compose.yml`) và thống nhất tích hợp với TV2/TV3.

---

## 2026-11-29 — TV3: guardrail mô hình, MODEL_OFF, lệnh checker + Dockerfile, worker Redis, dev set và lần chạy eval đầu tiên

Tool: Claude Code (Claude Opus 5.5, kèm các subagent osf-critic / osf-apply).
Asked for: lập spec (OpenSpec `checker-pa3-guardrails-cli-devset`), phản biện spec, rồi cài đặt phần TV3 của PA#3 trong `apps/checker`, `packages/contracts`, `infra/docker-compose.yml`, CI.
Kept: `MODEL_OFF=1` không khởi tạo/gọi mô hình; timeout thật mỗi lần gọi + mọi lỗi provider → `unsure` (`TIMEOUT` / `PROVIDER_ERROR`); `models.generate_content` với schema chỉ chấp nhận đúng mã ràng buộc; giãn nhịp gọi (`LLM_MIN_INTERVAL_SECONDS`) cho free tier 15 RPM; lệnh `leetkob-check` + Dockerfile non-root; CI chạy `MODEL_OFF=1` và chặn khi có trừ oan; worker Redis (BLMOVE + processing + dead-letter, `checker_net` riêng, Redis có mật khẩu + ACL user `checker`, trần chi tiêu mỗi tiến trình); dev set nhóm tự viết 3 bài / 30 lời giải / 52 cặp; sửa luật cứng (`std::ranges`, `using` khớp nguyên tên, macro dạng hàm).
Changed: lần chạy thật đầu tiên lộ 2 lỗi (mô hình trả cả câu mô tả ở trường `constraint` → `INVALID_SCHEMA`; vượt 15 request/phút → `PROVIDER_ERROR`), đã sửa bằng enum mã ràng buộc trong schema và bộ giãn nhịp, nâng `PROMPT_VERSION` lên v1.1.0 rồi chạy lại.
Rejected: mock provider đoán theo từ khoá của bộ mẫu (gần với điều cấm hardcode theo bài trong AGENTS.md); để mật khẩu Redis mặc định trong compose.
By hand: chọn hướng (Redis list, MODEL_OFF enum, dev set tự viết, chặn trừ oan ngay), cấp key Gemini và đặt giới hạn chi tiêu; kiểm tra kết quả eval. Chi phí lần chạy dev set: ~0,0094 USD (gemini-3.1-flash-lite).

---

## 2026-12-02 — PA#4: mô hình chấm từng ràng buộc độc lập (sửa trừ oan ở bộ ca tự viết)

Tool: Claude Code (Claude Opus 5.5).
Asked for: đọc artifact CI `eval-gate-46850684357` (bộ ca tự viết đỏ: 1 false positive ở `in-place-rotate/ro04::C1`) và sửa checker để cổng eval xanh lại.
Kept: prompt liệt kê các ràng buộc đã được luật cứng kiểm (`## Already Checked by Deterministic Rules`, lấy tự động từ `constraints.json`, không theo tên bài) và quy tắc 7 trong `SYSTEM_INSTRUCTION`: chấm mỗi ràng buộc theo đúng nội dung của nó, một lời gọi bị ràng buộc khác cấm chỉ là bằng chứng khi chính nó phạm yêu cầu đang chấm; nâng `PROMPT_VERSION` lên v1.2.0; 5 test offline (`test_prompt_constraint_independence.py`) viết trước code.
Changed: đề xuất ban đầu là guardrail tất định "vi phạm mà bằng chứng chỉ là dòng luật cứng của ràng buộc khác bắt → `unsure`"; đối chiếu với nhãn cho thấy nó hạ cả vi phạm thật (dev: `binary-search` C2 s02/s04, `sort-merge` C2 s01/s04/s05/s13; tự viết: `custom-sort/c04`, `count-inversions/ci02`, `ci05`), recall dev sẽ rơi khoảng 96,9% → 78% → bỏ.
Rejected: sửa nhãn `ro04::C1` (nhãn đúng: `std::rotate` xoay tại chỗ, bộ nhớ phụ O(1)); luật riêng cho `std::rotate` hoặc theo tên bài (cấm trong AGENTS.md).
By hand: duyệt hướng sửa; kết quả mô hình thật chỉ xác nhận được qua cổng eval trên CI (key nằm trong GitHub Secrets).

---

## 2026-12-02 — PA#4: sửa câu C1 của ca tự viết `in-place-rotate` cho khớp đề

Tool: Claude Code (Claude Opus 5.5).
Asked for: tìm vì sao CI 46861161153 (sau commit `0c2cfd9`) vẫn báo nhầm `in-place-rotate/ro04::C1`, rồi sửa.
Kept: câu C1 trong `constraints.json` viết lại đúng như yêu cầu trong `statement.md`: "Rotate in place using O(1) extra memory: no auxiliary array or container besides the array that holds the input." Nhãn và lời giải giữ nguyên.
Changed: lần chạy thật thứ hai cho thấy mô hình dẫn cả dòng `std::vector<int> a(n);` (mảng chứa input) làm bằng chứng. Câu C1 cũ thiếu vế "besides the array that holds the input" mà đề có, nên đọc theo chữ thì mảng input cũng là "container". Chạy thử cục bộ chỉ bài này (mô hình thật, 20 lần gọi, ~0,008 USD, `PROMPT_VERSION` v1.2.0, mỗi cách 2 lần): câu cũ → `ro04::C1` báo nhầm 2/2 (lý do mô hình: "uses std::vector as an auxiliary container"); câu theo đề → `ro04::C1` pass 2/2, `ro02`/`ro03` vẫn violation 2/2, `ro01`/`ro05` pass 2/2. Đây là sửa dữ liệu ca sau khi thấy đỏ: lý do là câu ràng buộc mâu thuẫn với đề của chính bài đó, không phải để làm dễ cho checker.
Rejected: đổi nhãn `ro04::C1`; nới quy tắc trong prompt thêm lần nữa (`0c2cfd9` một mình không sửa được ca này, giữ lại vì không làm tụt bộ dev).
By hand: duyệt việc sửa câu ràng buộc; tự đặt key chạy thử vào `marking.env` ngoài git.

---

## 2026-12-02 — PA#4: revert commit `0c2cfd9` (quy tắc 7 làm tụt recall bộ dev trên PR #6)

Tool: Antigravity (Gemini 4).
Asked for: kiểm tra lượt CI đỏ `46871849508` của PR #6 (`test/pa4-own-cases`), revert commit `0c2cfd9` mà không viết lại lịch sử git, và chạy lại toàn bộ kiểm thử.
Kept: `git revert 0c2cfd9` đưa prompt về `PROMPT_VERSION` v1.1.0 (bỏ quy tắc 7 và mục `Already Checked by Deterministic Rules`) trong khi vẫn giữ nguyên toàn bộ 15 ca tự viết (`a8512b9`) và bản sửa câu C1 khớp đề (`1ad2e7b`); lịch sử git giữ nguyên trạng, không rebase/squash.
Changed: lượt CI `46871849508` cho thấy quy tắc 7 của `0c2cfd9` không sửa được `ro04` (thực chất do câu C1 thiếu ngoại lệ mảng input và đã được sửa ở `1ad2e7b`) mà ngược lại làm recall bộ dev tụt xuống 84,4% (< 90%) vì 4 ca `sort-merge` C2 chuyển sang `unsure`.
Rejected: giữ quy tắc 7 rồi thêm điều kiện chắp vá cho `sort-merge` trong prompt (vi phạm quy tắc cấm tune theo dev set); sửa hoặc rebase lịch sử git để giấu commit `0c2cfd9`.
By hand: xác nhận nguyên nhân từ log CI `46871849508` và đối chiếu trước khi push lên PR #6.

---
## LLM feature in our product: dữ liệu rời khỏi hệ thống (rule 6)

- **Gửi ra mô hình:** chỉ đề bài (`statement.md`), các ràng buộc ngữ nghĩa (`constraints.json`), và mã nguồn C++ của bài nộp `Accepted` **sau khi đã xóa toàn bộ comment, họ tên và MSSV** (giữ nguyên số dòng gốc bằng khoảng trắng). Không gửi bài không `Accepted`, không gửi thông tin tài khoản, test ẩn hay secret.
- **Vì sao chấp nhận được:** sinh viên được thông báo rõ ngay tại màn hình nộp bài (theo FAQ-06); mọi thông tin định danh cá nhân (PII) và comment tự do đã bị loại bỏ trước khi rời hệ thống.
- **Mô hình không quyết định kết quả cuối:** các ràng buộc danh sách cấm (`Do not use` / `Do not call`) do luật cứng `tree-sitter-cpp` quyết mà không gọi mô hình; đầu ra mô hình chỉ gồm `pass` / `violation` / `unsure` kèm bằng chứng (không có điểm số); mọi đề xuất phải qua bước kiểm tra khớp dòng gốc và do **TA duyệt trước khi Publish** (FAQ-09, FAQ-11, FAQ-12).
- **Kiểm soát rủi ro:** bọc mã nguồn trong thẻ dữ liệu chống prompt injection, ép JSON Schema kèm retry tối đa 1 lần, đối chiếu bằng chứng từng dòng với code gốc (lệch → `unsure`), giới hạn timeout mỗi lần gọi và trần chi phí cho từng lab (vượt → `unsure`).
