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

## 2026-12-01 / 2026-12-02 — PA#4 R3 (Thanh Phong): Real-Model CI Eval Gate (PR #4), 5 Guardrails G1–G5 (PR #5) & thí nghiệm PR #6

Tool: Claude Code (Claude Opus 5.5).
Asked for: chuyển CI sang chạy model thật trong job (`Eval gate (real model)`), thêm `CODEOWNERS`, và cài đặt 5 guardrails G1–G5 tách mỗi guardrail thành 1 commit riêng (test-first + mutation check).
Kept: job `eval-gate` trong `.github/workflows/ci.yml` sinh predictions bằng `secrets.GEMINI_API_KEY` (0 `continue-on-error`, 0 `|| true`, fail-closed cho PR từ fork); retry lỗi transient `429/500/502/503/504` ở commit `6064c4f` sửa PR #4 từ đỏ (Recall 68,8%, 14 `PROVIDER_ERROR`) sang xanh; 5 commit riêng cho G1–G5 (`4dab267`, `6eabb8f`, `cbd25bf`, `afb0daf`, `1aebad4`) kèm bằng chứng mutation check trong `openspec/changes/pa4-eval-guardrails-human-gate/content/apply-report-S2..S6.md`.
Changed: phát hiện lỗi thật ở G4 (`checker-redis-bridge.ts` gửi `labSpentCostUsd` trong khi worker đọc `labSpentUsd`, khiến per-lab cost cap luôn thấy spend = 0) → sửa khớp trường và bổ sung bộ đếm per-lab trong worker (`afb0daf`); phát hiện G1 dict last-wins bỏ qua duplicate constraint id (`4dab267`) và G2 so khớp evidence với dòng gốc còn comment (`6eabb8f`).
Rejected: đề xuất guardrail "line-overlap" khi phân tích PR #6 (hạ recall bộ dev từ ~97% xuống ~78%); giữ quy tắc 7 (`0c2cfd9`, `PROMPT_VERSION v1.2.0`) vì lượt CI `46871849508` cho thấy quy tắc 7 làm tụt recall dev xuống 84,4% (4 ca `sort-merge` C2 chuyển `unsure`) → đã `git revert 0c2cfd9` ở `0ebf359` không sửa lịch sử, và thay vì merge PR #6 bị vướng ca `in-place-rotate/ro04::C1`, nhóm chọn bộ 10 ca tự viết sạch `c01–c10` (`154bf0e`, đạt 0 FP, 100% recall, không sửa dữ liệu).
By hand: kiểm duyệt mutation check cho từng guardrail, đối chiếu artifact CI `46682167398` và `46871849508`.

---

## 2026-12-02 — PA#4 R1 (Nhật Phong): Human Gate (Random `ceil(10%)` Pass Sampling, API Publish Refusal) & 10 Custom Cases

Tool: Antigravity (Gemini 4).
Asked for: nâng cấp cơ chế lấy mẫu `pass` từ tung đồng xu từng mục sang server-side random `ceil(10%)` (Fisher–Yates + fixed-seed test), chặn `POST /api/v1/labs/:labId/publish` trực tiếp tại API cho 3 kịch bản (TA còn queued/sampled pass, Student, TA lớp khác), chỉ lộ khoản trừ sau khi Publish, và bổ sung 4 ca tự viết (`c07–c10`) phủ đủ `trap`, `injection`, `disguised`.
Kept: `apps/api/src/domain/pass-sampler.ts` + `pass-sampler.test.ts` (fixed seed chứng minh chọn ngẫu nhiên không lấy phần tử đầu), `ensurePassSamplingForLab` trong `submissions.routes.ts` và `prisma-submissions.repository.ts`, 3 test API trực tiếp trong `review.test.ts` ([PR #8](https://github.com/chubedan4605/leetkob/pull/8)), và 4 ca `c07–c10` (`154bf0e`) nâng `eval/custom_cases/` lên đủ 10 ca (20 cặp, biên dịch & chạy đúng 40/40 test C++17).
Changed: loại bỏ bước lấy mẫu Bernoulli `Math.random() < 0.1` khi ingest trong `checker-redis-bridge.ts` để tránh mẫu lệch khỏi đúng `ceil(10%)` của cả lab; đưa kiểm tra `pendingCount > 0` lên sau `ensurePassSamplingForLab` ngay tại route Publish.
Rejected: chỉ ẩn nút Publish ở UI mà không chặn trực tiếp tại HTTP endpoint; lấy các bài `pass` đầu tiên thay vì rút ngẫu nhiên bằng Fisher–Yates.
By hand: chạy toàn bộ 28 API tests và kiểm thử trực tiếp bằng HTTP request trên server public.

---

## 2026-12-02 — PA#4 R2 (Quang Kan): Held-Out Docker (`v1beta`), `marking.env` (T26), Repeated Runs & EC2 Redeploy

Tool: Antigravity (Gemini 4).
Asked for: rà soát Anti-Cheat trên CI & `CODEOWNERS`, tạo `marking.env` ngoài git, mô phỏng môi trường chấm Held-Out trong Docker (`--network none` offline tests + gọi model thật tới đúng 1 host), chạy lặp 3 lần đo độ ổn định/chi phí CI, hoàn thiện tài liệu bàn giao và redeploy EC2.
Kept: khóa `api_version="v1beta"` trong `GeminiProvider` kèm unit test offline `test_llm_provider.py` ([PR #7](https://github.com/chubedan4605/leetkob/pull/7), `c1533d8`), chặn `marking.env` và `out/` trong `.gitignore`/`.dockerignore`/`apps/checker/.dockerignore`, viết `scripts/compare-runs.mjs` đo 3 lượt lặp (Recall `96.9%–100.0%`, Unsure `0.0%–1.9%`, 0 FP, `2/52` đổi do 503/504), chạy offline `pytest` trong container `--network none` (`6.88s`), và chạy Docker held-out thật (`318.14s`, 100% recall, 0 FP).
Changed: phát hiện lỗi thật khi test `marking.env` dùng key `AQ.*` với `google-genai 3.6.1`: SDK mặc định gọi `v1` bị trả `400 INVALID_ARGUMENT (Developer instruction is not enabled for api version v1)` → ép `api_version="v1beta"` ở cả `Client` lẫn `GenerateContentConfig`; đồng thời ban đầu trợ lý gợi ý thêm fallback `ServerError` ngay trong `llm_provider.py`, nhưng đối chiếu với `pipeline.py` đã có `_call_with_transient_retry` nên bỏ phần nuốt lỗi ở `llm_provider.py` để giữ nguyên log/đếm lỗi retry.
Rejected: bỏ qua lỗi `400` trên key `AQ.*` chỉ vì CI dùng key `AIza*` vẫn xanh (nếu `marking.env` nộp cho GV là key `AQ.*` sẽ khiến held-out tụt về 0% recall); lưu `marking.env` bên trong repo git; tự ý chọn bừa đội khác để Red-Team khi chưa có phân công của giảng viên.
By hand: kiểm tra Branch Protection trên `main`, kiểm thử độc lập 10 ca `c01–c10` qua `g++ -std=c++17` trong sandbox + model thật (`100%` recall, `0` FP), và trực tiếp redeploy + test Publish trên EC2.

---

## 2026-12-22 — PA#5 R1 (Nhật Phong): Shared Contracts, Transactional Publish, Appeals & Grade Override, Real-Time SSE, Seed 80 SV & Web UI (`PA5-T01` → `PA5-T09`)

Tool: Antigravity (Gemini 4).
Asked for: lên kế hoạch và triển khai toàn bộ phần việc R1 cho PA#5 trên nhánh `feat/pa5-r1-core`: khóa `ACCESS.md` trong `.gitignore`, mở rộng `@leetkob/contracts`, Publish transactional lưu bảng `Grade` + `AuditLog` kèm API đóng hạn sớm `POST /labs/:labId/close`, bộ API Appeals + Manual Grade Override (`docs/contract/appeals.md`), nâng cấp SSE realtime, seed idempotent 80 SV (`CS101-LOAD`), giao diện SV/TA/Footer version và bộ test tự động hóa đủ 6 bước Walkthrough Tiêu chí 2.
Kept: khóa `.gitignore` cho `ACCESS.md`; thêm trường optional `traceparent`/`enqueuedAt` tương thích ngược PA#4 cùng `VersionResponseSchema` & Appeals schemas; Publish transactional tính & upsert bảng `Grade` (tái sử dụng `calculateFinalScore` theo FAQ-04/FAQ-11) và ghi `AuditLog` idempotent; đặt thứ tự kiểm tra `403 NOT_SUBMISSION_OWNER` trước `409 GRADES_NOT_PUBLISHED` tại `POST /submissions/:id/appeals` để Bước 6 và Bước 2b trả đúng mã lỗi RFC 9457 ngay cả khi `findingId` còn ẩn; khóa mở lại khiếu nại (`409 APPEAL_ALREADY_EXISTS`, FAQ-14) và cập nhật `Grade.finalScore` + `AuditLog` (`who/when/why/oldScore->newScore`) khi TA Accept hoặc Override; UI SV/TA đầy đủ + Footer gọi `/api/v1/version`; bộ test `appeals.test.ts` chạy khép kín 6 bước Walkthrough (65/65 tests xanh toàn workspace).
Changed: (1) phát hiện lỗi biên trong `closeLabEarly`: nếu đặt `dueAt = now` thì gọi `POST /publish` ngay sau `POST /close` dưới clock đóng băng vẫn bị `now <= lab.dueAt` (`409 DEADLINE_NOT_PASSED`) → đổi sang `dueAt = closedAt - 1s` để vừa khóa nộp bài mới vừa mở Publish ngay; (2) phát hiện bản production Docker chạy `node apps/api/dist/seed.js` biên dịch từ `apps/api/src/seed.ts` chứ không chạy `prisma/seed.ts` → đồng bộ seed 80 SV (`CS101-LOAD`, đọc `MARKING_SEED_PASSWORD`) vào cả hai file để không bị thiếu tài khoản khi deploy EC2; (3) khi dùng `reply.hijack()` cho SSE stream trong Fastify, header CORS bị bỏ qua nếu không chép thủ công → sao chép `reply.getHeaders()` sang `reply.raw.writeHead` và dùng `fetch()` stream kèm `Authorization: Bearer` trên client; (4) chuẩn hóa định dạng Prettier LF trên toàn bộ 20 file sửa/mới để khớp CI Ubuntu.
Rejected: dùng `EventSource` với JWT trên query URL (`?token=...`) cho SSE vì sẽ làm lộ Bearer token vào access log Caddy/API (dính bẫy khóa trần 4/20đ Tiêu chí 3); thêm nút "Duyệt tất cả" cho đề xuất vi phạm LLM trên `TaReviewQueuePanel`; tính điểm sau Publish chỉ bằng cách cộng lại từ `Finding` mà bỏ qua bảng `Grade` (sẽ làm sai điểm sau khi TA `grade-override`).
By hand: đối chiếu toàn bộ 6 bước Walkthrough và 13 mã PO FAQ (`FAQ-01..06`, `FAQ-08..14`) với `docs/LeeTKOB - PA#5 Task Plan & Rubric Tracker.xlsx`, xác nhận cổng Mức 2 (`packages/contracts`, `.gitignore`), và kiểm tra tách nhánh sạch từ `main` trước khi push.

---

## 2026-12-22 / 2026-12-23 — PA#5 R3 + phần R2 (Thanh Phong): dev set công bố, version/deploy/rollback, telemetry, load test, post-mortem

Tool: Claude Code (Claude Opus 5.5), chạy nhiều subagent (lập kế hoạch, cài đặt, verify độc lập) trong các git worktree riêng.
Asked for: sửa đúng các lỗi PA#3/PA#4 thầy chỉ ra (đưa `leetkob-eval/` công bố vào nguyên byte, checker đọc trường `text`, gate CI chạy `eval.mjs` công bố, commit 1 run model thật kèm call log), rồi làm phần R2 + R3 của PA#5: `GET /api/v1/version`, `scripts/deploy.sh` / `rollback.sh` / `deploy-remote.sh`, log JSON + trace OTLP xuyên Redis + metric cho api/judge/checker, che secret trong log, container load test 80 SV, post-mortem sự cố Gemini 503 ở PR #4.
Kept: [PR #14](https://github.com/chubedan4605/leetkob/pull/14) (dev set công bố, `AliasChoices("description","text")`, call log, run thật `eval/runs/2026-12-22-published-v1.2.0`); [PR #21](https://github.com/chubedan4605/leetkob/pull/21) gộp #15 version/deploy, #16 post-mortem, #17 phạm vi member, #18 telemetry, #19 load test, #20 MLE + concurrency CI; [PR #25](https://github.com/chubedan4605/leetkob/pull/25) (che `msg` của Error, trang SV/TA tự cập nhật, run CI trên main `eval/runs/2026-12-22-published-main-ecb8e0d`). Server production được bật model (`MODEL_OFF=0`, key có) và đổi key khi quota cạn (2026-12-23).
Changed: (1) run thật v1.1.0 trên dev set công bố có 2 kết luận sai (`reverse-words` s02/s04 C2) → thêm luật prompt tổng quát 7–8 (`3ffedb5`, `v1.2.0`), không sửa dữ liệu hay nhãn; (2) review Copilot chỉ ra miễn trừ member áp dụng toàn cục → gắn miễn trừ với kiểu sở hữu (`006d7af`, `21b27c8`); (3) verify độc lập bắt `deploy.sh` đọc stdin qua pipe làm nuốt bước kiểm tra model → bọc `main()` + `</dev/null` (`77e9b5c`); (4) verify bắt `ImportError` của `LoggingHandler` OpenTelemetry Python làm checker crash khi bật OTLP → `safe_init_telemetry` + ghim phiên bản (`75c27f4`); (5) verify trên main bắt pino chép `err.message` vào `msg` không qua che, để lọt key giả và MSSV giả (sẽ khóa Tiêu chí 3 ở 4đ) và trái với `docs/observability.md` → che ở hook logger dùng chung + test dùng Error thật (`931234e`); (6) trang SV ngừng cập nhật khi mọi bài đã có verdict nên Publish/kết quả khiếu nại phải reload → refresh 5 s, dừng khi tab ẩn (`9fc07d4`); (7) gọi model bị timeout chuyển thẳng `unsure` → thử lại 1 lần (`a032361`).
Rejected: sửa `eval.mjs`/đường dẫn tuyệt đối trong file công bố theo gợi ý Copilot (file phải giữ nguyên byte); tự dựng Loki/Tempo/Prometheus trên EC2 1,9 GB RAM (chọn Grafana Cloud free); PR #22 làm lại version/telemetry/load test song song với main (đóng, không merge, vì tạo bản thứ hai và tên metric khác).
Mistakes of the assistant, caught: một commit cuốn theo một `git rm` đã stage từ trước (từ đó luôn xem `git diff --cached --stat` trước khi commit); chạy nhiều PR CI model thật song song làm cạn quota ngày của key dùng chung (115× `429 RESOURCE_EXHAUSTED`, recall rơi 56,8% ở run `51002341376`) → chỉ gộp 1 PR tích hợp, chạy lại sau khi quota reset; test zero-leak ban đầu chỉ log chuỗi, không log Error object, nên bỏ sót lỗ (5). Test telemetry của P2 viết sau code, không theo test-first.
By hand: Master cấp quyền SSH/EC2, key Gemini (GitHub Secret + server), merge PR; đối chiếu SHA-256 `eval.mjs` `c836edd8713521bb…` và `labels.jsonl` `262cda7b0ef5612e…`; kiểm tra hash key trong container (không in key) và 1 lần gọi model 200 OK sau mỗi lần đổi.
Measured lab cost (từ metric `leetkob_model_cost` / `leetkob_lab_spend_usd` trên Grafana): `[[FILL: USD + labId + khoảng thời gian]]`.

---

## 2026-12-23 — Cập nhật Elastic IP cố định cho EC2 Production (`54.206.212.108`) (B — Nhật Phong)

Tool: Antigravity (Gemini Carbon).
Asked for: pull code `main` mới nhất, kiểm tra tình trạng URL deploy sau khi gắn AWS Elastic IP `54.206.212.108`, và cập nhật đồng bộ cấu hình `DOMAIN`/`CORS_ORIGIN` trên EC2 cùng tài liệu/script deploy trong repo.
Kept: cài đặt quyền truy cập khóa SSH cục bộ `~/.ssh/leetkob-ec2.pem` chỉ cho chủ sở hữu; đổi `DOMAIN=54-206-212-108.sslip.io` và `CORS_ORIGIN=https://54-206-212-108.sslip.io` trong `/home/ubuntu/leetkob/.env` trên EC2 (không in bất kỳ secret nào ra stdout); cập nhật đồng bộ IP/URL mới tại `PA5.md`, `SELF_ASSESSMENT_REPORT.md`, `docs/deploy.md`, `load/RESULT.md` và `scripts/deploy-remote.sh`.
Changed: phát hiện Caddy từ chối bắt tay TLS cho `54-206-212-108.sslip.io` do `.env` trên EC2 còn giữ `DOMAIN` cũ và tiến trình `leetkob-judge.service` đang ở trạng thái `inactive` từ `07:08 UTC` → reload `api` + `caddy` để cấp chứng chỉ Let's Encrypt mới và khởi động lại `leetkob-judge`.
Rejected: đọc hoặc in toàn bộ nội dung `.env` trên EC2 (chỉ lọc đúng 2 khóa `DOMAIN` và `CORS_ORIGIN` để bảo vệ secret theo Mức 3 `AGENTS.md`); sửa ngược các hồ sơ lịch sử `PA3.md` / `PA4.md`.
By hand: cấp phát và gắn Elastic IP `54.206.212.108` trên AWS Console cho EC2 instance, cung cấp khóa SSH `.pem` và xác nhận truy cập HTTPS thực tế.

---

## LLM feature in our product: dữ liệu rời khỏi hệ thống (rule 6)

- **Gửi ra mô hình:** chỉ đề bài (`statement.md`), các ràng buộc ngữ nghĩa (`constraints.json`), và mã nguồn C++ của bài nộp `Accepted` **sau khi đã xóa toàn bộ comment, họ tên và MSSV** (giữ nguyên số dòng gốc bằng khoảng trắng). Không gửi bài không `Accepted`, không gửi thông tin tài khoản, test ẩn hay secret.
- **Vì sao chấp nhận được:** sinh viên được thông báo rõ ngay tại màn hình nộp bài (theo FAQ-06); mọi thông tin định danh cá nhân (PII) và comment tự do đã bị loại bỏ trước khi rời hệ thống.
- **Mô hình không quyết định kết quả cuối:** các ràng buộc danh sách cấm (`Do not use` / `Do not call`) do luật cứng `tree-sitter-cpp` quyết mà không gọi mô hình; đầu ra mô hình chỉ gồm `pass` / `violation` / `unsure` kèm bằng chứng (không có điểm số); mọi đề xuất phải qua bước kiểm tra khớp dòng gốc và do **TA duyệt trước khi Publish** (FAQ-09, FAQ-11, FAQ-12).
- **Kiểm soát rủi ro:** bọc mã nguồn trong thẻ dữ liệu chống prompt injection, ép JSON Schema kèm retry tối đa 1 lần, đối chiếu bằng chứng từng dòng với code gốc (lệch → `unsure`), giới hạn timeout mỗi lần gọi và trần chi phí cho từng lab (vượt → `unsure`).
