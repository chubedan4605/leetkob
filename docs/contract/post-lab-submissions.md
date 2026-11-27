# Endpoint Contract: `POST /api/v1/labs/{labId}/submissions`

- **Feature Codes:** `D1`, `D5`, `A3`, `I3` (PA#2 Contract & Contract Test)
- **FAQ References:**
  - Theo FAQ-01: https://github.com/tkob-team/LeeTKOB-FAQ/blob/main/FAQ.md#faq-01 (Phân quyền theo lớp)
  - Theo FAQ-02: https://github.com/tkob-team/LeeTKOB-FAQ/blob/main/FAQ.md#faq-02 (Nộp nhiều lần, bài cuối trước hạn là bài được tính)
  - Theo FAQ-03: https://github.com/tkob-team/LeeTKOB-FAQ/blob/main/FAQ.md#faq-03 (Khoá sau hạn theo giờ server nhận bài)
  - Theo FAQ-05: https://github.com/tkob-team/LeeTKOB-FAQ/blob/main/FAQ.md#faq-05 (Kích thước code > 64 KB bị từ chối, không tính là một lần nộp)

---

## 1. Request

- **Method & Path:** `POST /api/v1/labs/{labId}/submissions`
- **Authentication:** `Authorization: Bearer <access_token>` (Role bắt buộc: `STUDENT`)
- **Required Headers:**
  - `Content-Type: application/json`
  - `Idempotency-Key: <UUIDv4>` — chống tạo hai bài nộp khi mạng chập chờn hoặc người dùng bấm đúp (`D1`).
- **Path Parameters:**
  - `labId` (`string`, UUID): định danh lab.
- **JSON Body (`CreateSubmissionBodySchema`):**

```json
{
  "sourceCode": "#include <iostream>\nint main() { return 0; }",
  "language": "cpp17"
}
```

---

## 2. Quy tắc nghiệp vụ (Invariants)

1. **Ownership & Role (`FAQ-01`):** Chỉ sinh viên đã ghi danh vào lớp sở hữu `labId` mới được nộp bài. Sinh viên lớp khác hoặc TA/Admin gọi endpoint này nhận `403 Forbidden`.
2. **Kích thước tối đa (`FAQ-05`):** Độ dài UTF-8 byte của `sourceCode` **không vượt quá 65.536 bytes (64 KB)**. Vượt giới hạn trả `413 Content Too Large` và **không ghi bản ghi submission, không cập nhật bài được tính**.
3. **Cửa sổ thời gian theo giờ Server (`FAQ-03`):** Server lấy `receivedAt = ServerClock.now()` ngay khi nhận request:
   - Nếu `receivedAt < lab.opensAt` → `409 Conflict` (`lab-not-open`).
   - Nếu `receivedAt > lab.dueAt` → `409 Conflict` (`deadline-passed`).
4. **Idempotency (`D1`):**
   - Cùng `(studentId, labId, Idempotency-Key)` và cùng `sourceCode` → trả `200 OK` với chính bản ghi đã tạo (`idempotentReplay: true`), **không đẩy thêm job vào hàng đợi**.
   - Cùng `(studentId, labId, Idempotency-Key)` nhưng khác `sourceCode` → trả `422 Unprocessable Content` (`idempotency-key-reused-with-different-payload`).
5. **Bài được tính (`FAQ-02`):** Khi tạo bài nộp hợp lệ mới trước hạn, các bài nộp trước đó của cùng `(studentId, labId)` được hạ `isCounted = false`, và bài mới nhất nhận `isCounted = true`.

---

## 3. Success Responses

- **`201 Created`** (Lần nộp mới thành công) hoặc **`200 OK`** (Idempotent replay):
  - `Content-Type: application/json`

```json
{
  "submissionId": "8f14e45f-ceea-467f-a8f1-4e45fceea67f",
  "labId": "2c5ea4c0-4067-11e9-8bad-9b1deb4d3b7d",
  "studentId": "9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d",
  "status": "PENDING",
  "isCounted": true,
  "receivedAt": "2026-11-25T14:59:58.120Z",
  "codeByteLength": 44,
  "idempotentReplay": false
}
```

---

## 4. Error Responses (RFC 9457 `application/problem+json`)

Mọi phản hồi lỗi đều có header `Content-Type: application/problem+json` và tuân theo schema `ProblemDetailsSchema`:

| HTTP Status                | `type`                                                | Khi nào xảy ra                                                                |
| -------------------------- | ----------------------------------------------------- | ----------------------------------------------------------------------------- |
| `400 Bad Request`          | `https://leetkob.dev/problems/validation-error`       | Thiếu header `Idempotency-Key`, `labId` không phải UUID, hoặc body sai schema |
| `401 Unauthorized`         | `https://leetkob.dev/problems/unauthorized`           | Thiếu hoặc sai Bearer token                                                   |
| `403 Forbidden`            | `https://leetkob.dev/problems/forbidden-class-access` | Không phải sinh viên thuộc lớp của lab (`FAQ-01`)                             |
| `404 Not Found`            | `https://leetkob.dev/problems/lab-not-found`          | Không tồn tại `labId`                                                         |
| `409 Conflict`             | `https://leetkob.dev/problems/deadline-passed`        | `receivedAt > lab.dueAt` hoặc lab chưa mở (`FAQ-03`)                          |
| `413 Payload Too Large`    | `https://leetkob.dev/problems/source-code-too-large`  | `Buffer.byteLength(sourceCode, "utf8") > 65536` (`FAQ-05`)                    |
| `422 Unprocessable Entity` | `https://leetkob.dev/problems/idempotency-conflict`   | Dùng lại `Idempotency-Key` cũ với nội dung code khác                          |

Ví dụ payload lỗi `409 Conflict`:

```json
{
  "type": "https://leetkob.dev/problems/deadline-passed",
  "title": "Lab submission deadline has passed",
  "status": 409,
  "detail": "Server received submission at 2026-11-25T15:00:01.000Z, after deadline 2026-11-25T15:00:00.000Z.",
  "instance": "/api/v1/labs/2c5ea4c0-4067-11e9-8bad-9b1deb4d3b7d/submissions",
  "code": "DEADLINE_PASSED"
}
```
