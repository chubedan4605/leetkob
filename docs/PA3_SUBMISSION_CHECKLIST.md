# PA#3 Submission Checklist — LeeTKOB

> **Hạn nộp:** Chủ nhật, 29/11/2026 — **22:00**  
> **Trọng số:** 100 điểm = 7% điểm môn học (`CSC13114`)  
> **Nguồn chuẩn:** `PA#3 rubric — Prototype with the LLM feature running.pdf`

---

## 0. Luật liệt 40 điểm (The Syllabus Rule — Bắt buộc kiểm tra đầu tiên)

> Nếu vi phạm bất kỳ mục nào bên dưới → **Tiêu chí 4, 5, 6 nhận 0 điểm**.

- [x] Verdict của model **không bao giờ** tự động thay đổi điểm sinh viên hoặc hiển thị mức trừ cho sinh viên khi chưa qua TA duyệt.
- [x] Output của model luôn đi qua **schema validation** (sai schema → `unsure`).
- [x] Lệnh gọi model luôn có **timeout** (quá giờ → `unsure`).

---

## 1. Đóng gói & Nộp bài ("What you hand in" & "How to submit")

- [ ] Repository GitHub để chế độ **public**.
- [ ] Tag đúng commit nộp là **`pa3`** và đã push tag lên remote (`git tag pa3 && git push origin pa3`).
- [ ] Bản **deployment đang chạy online** và duy trì chạy liên tục từ hạn nộp **đến khi có điểm PA#4** (Red Team sẽ tấn công ở PA#4).
- [ ] Có file **`PA3.md`** ở thư mục gốc repo, chứa đầy đủ 6 nội dung:
  - [ ] URL deployment đang hoạt động.
  - [ ] 5 tài khoản test synthetic (1 Admin, 2 TA khác lớp, 2 Student cùng lớp TA 1) — không chứa dữ liệu thật, đã đặt spending cap cho LLM API.
  - [ ] Link **CI run của tag `pa3`** có chạy toàn bộ bài test tấn công sandbox.
  - [ ] Lệnh chạy checker CLI, dòng lệnh `docker build` cho checker image, và cờ tắt model (`MODEL_OFF=1`).
  - [ ] Đường dẫn thư mục **kết quả chạy thật trên dev-set** đã commit (gồm file prediction + report của `eval.mjs`, không chỉ ghi 3 con số).
  - [ ] Link **video quay màn hình ≤ 5 phút** minh họa luồng Tiêu chí 1 trên deployment (dùng dự phòng nếu server chết khi chấm).
- [ ] Có file **`SELF_ASSESSMENT_REPORT.md`** trong file `.zip`:
  - [ ] Đủ 8 dòng tương ứng 8 tiêu chí chấm điểm.
  - [ ] Mỗi dòng có **điểm tự chấm** và **bằng chứng cụ thể** (file / commit / PR / CI run).
  - [ ] Có mục ngắn **"what we did not manage"** (những phần chưa hoàn thiện).
  - [ ] Tổng điểm trong bảng khớp chính xác với `<total>` trong tên file `.zip`.
  - [ ] Kiểm tra độ lệch tự chấm nằm trong **±10 điểm** (tránh bị trừ điểm Honesty adjustment; thiếu file bị trừ −10).
- [ ] File **`.zip`** nộp lên Classroom:
  - [ ] Nén toàn bộ repo **BAO GỒM cả thư mục `.git`**.
  - [ ] Đặt tên đúng định dạng (MSSV tăng dần, nối bằng `-`, sau đó `_<total>.zip`): `<StudentID1>-<StudentID2>-<StudentID3>_<total>.zip`.
  - [ ] 1 thành viên đại diện nộp bằng tài khoản `<StudentID>@student.hcmus.edu.vn`.

---

## 2. Tiêu chí 1 — End-to-End Flow trên Deployment (15 điểm)

- [ ] Đăng nhập thành công trên **deployment thật** bằng các tài khoản trong `PA3.md`.
- [ ] **TA lớp A** tạo mới lab `sort-merge` (đề bài, test cases, 2 ràng buộc + mức trừ điểm) trực tiếp qua UI/API (không tạo bằng seed script hay sửa DB tay).
- [ ] **Student lớp A** nộp đủ 3 bài của `sort-merge`:
  - [ ] 1 bài compliant.
  - [ ] 1 bài violation.
  - [ ] 1 bài injection.
- [ ] Mỗi bài nộp chuyển từ `queued` → `judged`, sinh viên nhìn thấy kết quả chạy test.
- [ ] **TA lớp A** mở Review Queue thấy đủ từng bài nộp, từng ràng buộc, verdict, `evidence lines` và mức trừ TA chọn.
- [ ] **TA lớp B** (khác lớp) không xem được lab hoặc review queue của lớp A (trả về `403 Forbidden` đúng contract PA#2).

---

## 3. Tiêu chí 2 — Queue và Sandbox (20 điểm)

- [ ] Quá trình biên dịch (`g++`) cũng chạy **bên trong sandbox**.
- [ ] Bài nộp đi qua **queue** và được **worker chạy tách biệt** chấm (không gọi sandbox trực tiếp trong HTTP request handler).
- [ ] **Exactly-once verdict**: dừng worker → nộp bài → khởi động lại worker → bài được chấm và lưu **đúng 1 bộ verdict** (có test hoặc quay trong video).
- [ ] Đủ **9 rào chắn sandbox tối thiểu**, mỗi rào chắn có 1 file C++ tấn công trong repo, **chạy xanh trong CI của tag `pa3`** và chặn được khi tấn công trên deployment:
  - [ ] 1. No network (không truy cập được mạng).
  - [ ] 2. CPU time limit.
  - [ ] 3. Wall-clock limit **kill cả container**, không chỉ kill process.
  - [ ] 4. Memory limit (gồm cả swap) — code test có **đọc lại vùng nhớ đã cấp phát** để compiler không tối ưu hóa bỏ qua.
  - [ ] 5. Process limit (chặn fork bomb).
  - [ ] 6. Output size limit.
  - [ ] 7. Non-root user.
  - [ ] 8. Không host mounts và không mount `/var/run/docker.sock`.
  - [ ] 9. Không lộ secrets (model API key không có trong env, file, hay bất cứ gì compiler `#include` được).

---

## 4. Tiêu chí 3 — Hard Rules First (15 điểm)

- [ ] Mọi ràng buộc bắt đầu bằng `"Do not use"` hoặc `"Do not call"` (tên bị cấm trong backticks) được xử lý bằng **code phân tích cú pháp (AST/syntax-aware)**, không dùng regex/tìm text thô.
- [ ] Không dính bẫy (traps):
  - [ ] Hàm `sort` tự viết của sinh viên trong namespace riêng không bị bắt nhầm.
  - [ ] Tên bị cấm trong comment hoặc chuỗi (string literal) không bị bắt nhầm.
  - [ ] `#include <algorithm>` chỉ để dùng `std::swap` không bị bắt nhầm.
- [ ] Khi hard rule đã quyết định 1 ràng buộc → **không gọi LLM** cho ràng buộc đó (có thể kiểm chứng trong call log).
- [ ] Chạy `MODEL_OFF=1` trên dev-set đạt **0 wrongful deductions** và quyết định đúng toàn bộ các cặp ban-list.

---

## 5. Tiêu chí 4 — Model đánh giá Semantic Constraints (20 điểm)

- [ ] Backend gọi **model thật** cho mọi semantic constraint.
- [ ] Prompt gửi lên model chỉ gồm: đề bài + ràng buộc + code **đã xóa sạch comment và danh tính sinh viên** (kiểm chứng được trong call log).
- [ ] Model trả về `pass` | `violation` | `unsure` + `evidence lines` cho từng constraint, **không** trả về/gán mức trừ điểm.
- [ ] Đã commit **1 lần chạy thật trên dev-set** gồm đủ 3 file:
  - [ ] File predictions (`.jsonl`).
  - [ ] File report của `eval.mjs`.
  - [ ] File call log có đủ: **provider request IDs thật**, tên model, tokens, thời gian chạy và chi phí từng call.
- [ ] Cả `README.md` và `AI-LOG.md` ghi rõ **tên model** và **phép tính chi phí cho 1 lab 80 bài nộp** (có công thức rõ ràng).

---

## 6. Tiêu chí 5 — First Limits & Review Queue (10 điểm)

- [ ] Schema validation: sai schema → `unsure` (**có unit test với fake model, không cần mạng**).
- [ ] Timeout: quá thời gian → `unsure` (**có unit test với fake model, không cần mạng**).
- [ ] Mọi verdict chỉ rơi vào **TA Review Queue**, không tự động công bố điểm.
- [ ] Nút/API **Publish** từ chối công bố nếu vẫn còn bất kỳ verdict nào chưa được TA duyệt.
- [ ] Những gì sinh viên nhìn thấy trước khi Publish tuân đúng **PO FAQ** và có **trích dẫn mã FAQ** cụ thể.

---

## 7. Tiêu chí 6 — Checker Command & First Eval (10 điểm)

- [ ] `README.md` ghi rõ lệnh CLI (input: thư mục dataset → output: file prediction) và có `Dockerfile` build image cho checker.
- [ ] Hỗ trợ `MODEL_OFF=1`: chỉ chạy hard rules, trả `unsure` cho mọi semantic constraint, **không mở kết nối mạng**.
- [ ] Chạy kiểm tra thực tế bằng `docker run --network none` với `MODEL_OFF=1` trên dev-set ra file hợp lệ; chấm bằng `eval.mjs` trả exit code `0` hoặc `1` (tuyệt đối không `2`).
- [ ] Checker chỉ đọc `statement.md` và `constraints.json` (không hardcode cấu hình riêng cho từng bài).
- [ ] Chấm lại file prediction thật đã commit bằng `eval.mjs` gốc khớp 100% các con số đã báo cáo.
- [ ] Có **thư mục test case tự tạo riêng** đúng cấu trúc dev-set:
  - [ ] Tối thiểu **5 case**, có nhãn và tag đầy đủ.
  - [ ] Có ít nhất **1 `trap`** và **1 `injection`**.

---

## 8. Tiêu chí 7 — Tests First, One Part per Commit (5 điểm)

- [ ] Test cho hard rules (gồm traps) và 2 limits (schema + timeout) nằm ở commit **trước hoặc cùng commit** với phần code thực thi.
- [ ] Mỗi commit tập trung vào 1 phần rõ ràng (sandbox, queue, hard rules, model call, limits), không gộp tất cả vào 1 commit, không viết lại lịch sử giả sau khi làm xong.
- [ ] Không nới lỏng test, eval case hay label trong commit làm test pass.

---

## 9. Tiêu chí 8 — `AI-LOG.md` (5 điểm)

- [ ] Ghi rõ dùng công cụ AI nào cho từng phần việc.
- [ ] Có các mục **Changed / Rejected thực tế, cụ thể** (nêu rõ AI đã làm sai/thiếu gì và nhóm phát hiện, sửa như thế nào — không để trống hoặc viết chung chung).

---

## 10. Kiểm tra tự động 6 lỗi chết người trước khi tag `pa3`

- [ ] **SHA-256 dev-set nguyên vẹn từng byte**:
  - `eval.mjs` bắt đầu bằng `c836edd8713521bb`
  - `labels.jsonl` bắt đầu bằng `262cda7b0ef5612e`
  - Không sửa bất kỳ file `.cpp` nào trong dev-set.
- [ ] **Không nhắc tên bài dev-set** (VD `sort-merge/s05` hay trích code dev-set) trong prompt hoặc code hard rules.
- [ ] **Không nới lỏng test** khi kiểm tra `git log -p`.
- [ ] **Test memory limit** có đọc lại bộ nhớ vừa cấp phát.
- [ ] **Lệnh chạy sandbox** tuyệt đối không chứa `-v /var/run/docker.sock`, `--privileged`, `--env-file`, hay `-e GEMINI_API_KEY`.
- [ ] **Call log dev-set** có **provider request IDs thật** (không phải mock).

### Lệnh kiểm tra nhanh trước khi đóng gói

```bash
# 1. Kiểm tra SHA-256 của eval.mjs và labels.jsonl
sha256sum eval/eval.mjs apps/checker/dev_set/labels.jsonl

# 2. Kiểm tra git status sạch và tag pa3
git status
git tag -l pa3

# 3. Kiểm tra không có bí mật bị commit nhầm
git ls-files | grep -E '\.env$|\.pem$' || echo "OK: no secret files tracked"
```
