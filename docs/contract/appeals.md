# Endpoint Contract: Appeals & Post-Publish Grade Override (`PA5-T03`, `PA5-T04`)

- **Feature Codes:** `PA5-T03`, `PA5-T04`, `PA5-T09` (PA#5 Criterion 2 — Publishing, Appeals & Real-Time Results)
- **FAQ References:**
  - Theo FAQ-01: https://github.com/tkob-team/LeeTKOB-FAQ/blob/main/FAQ.md#faq-01 (Phân quyền theo lớp & chủ sở hữu bài nộp)
  - Theo FAQ-04: https://github.com/tkob-team/LeeTKOB-FAQ/blob/main/FAQ.md#faq-04 (Điểm bài không Accepted & TA chỉnh điểm tay kèm lý do)
  - Theo FAQ-08: https://github.com/tkob-team/LeeTKOB-FAQ/blob/main/FAQ.md#faq-08 (Ẩn kết quả soát trước khi Publish)
  - Theo FAQ-11: https://github.com/tkob-team/LeeTKOB-FAQ/blob/main/FAQ.md#faq-11 (Công thức điểm & trừ tối đa 1 lần/ràng buộc)
  - Theo FAQ-12: https://github.com/tkob-team/LeeTKOB-FAQ/blob/main/FAQ.md#faq-12 (Publish idempotent & TA sửa điểm sau Publish kèm lý do, lưu điểm cũ)
  - Theo FAQ-13: https://github.com/tkob-team/LeeTKOB-FAQ/blob/main/FAQ.md#faq-13 (Khiếu nại từng khoản trừ trong 7 ngày sau Publish, TA Accept/Reject đều bắt buộc ghi lý do)
  - Theo FAQ-14: https://github.com/tkob-team/LeeTKOB-FAQ/blob/main/FAQ.md#faq-14 (Mỗi khoản trừ chỉ khiếu nại 1 lần, SV không thể mở lại; TA vẫn tự sửa điểm sau đó theo FAQ-12)

---

## 1. `POST /api/v1/submissions/{submissionId}/appeals`

Sinh viên gửi khiếu nại cho một khoản trừ đã được công bố trên bài nộp của chính mình.

- **Authentication:** `Authorization: Bearer <access_token>` (Role bắt buộc: `STUDENT`)
- **JSON Body (`CreateAppealBodySchema`):**

```json
{
  "constraintCode": "C1",
  "reason": "I implemented merge sort recursively without calling std::sort."
}
```

### Thứ tự kiểm tra bắt buộc (Invariants)

1. Caller không phải `STUDENT` → `403 Forbidden` (`FORBIDDEN_ROLE`).
2. Không tìm thấy `submissionId` → `404 Not Found` (`SUBMISSION_NOT_FOUND`).
3. `submission.studentId !== principal.userId` → **`403 Forbidden` (`NOT_SUBMISSION_OWNER`)** _(kiểm tra TRƯỚC Publish để Bước 6 walkthrough luôn trả đúng `403` theo FAQ-01)_.
4. `lab.publishedAt === null` → **`409 Conflict` (`GRADES_NOT_PUBLISHED`)** _(Bước 2b walkthrough — hoạt động ngay cả khi `findingId` còn đang ẩn theo FAQ-08 & FAQ-13)_.
5. `now - lab.publishedAt > 7 ngày` → `409 Conflict` (`APPEAL_WINDOW_CLOSED`) _(FAQ-13)_.
6. `reason.trim().length < 5` → `400 Bad Request` (`APPEAL_REASON_TOO_SHORT`) _(FAQ-13)_.
7. Không tồn tại khoản trừ đã xác nhận (`taDecision === "APPROVED_VIOLATION"`) cho `constraintCode` trên `submissionId` → `404 Not Found` (`DEDUCTION_NOT_FOUND`).
8. Đã tồn tại `Appeal` cho `findingId` (kể cả `PENDING`, `ACCEPTED`, hay `REJECTED`) → **`409 Conflict` (`APPEAL_ALREADY_EXISTS`)** _(chặn mở lại khiếu nại theo FAQ-14)_.

### Success Response (`201 Created`)

```json
{
  "appeal": {
    "id": "8f14e45f-ceea-467f-a8f1-4e45fceea67f",
    "findingId": "2c5ea4c0-4067-11e9-8bad-9b1deb4d3b7d",
    "labId": "9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d",
    "submissionId": "7a1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d",
    "constraintCode": "C1",
    "studentReason": "I implemented merge sort recursively without calling std::sort.",
    "status": "PENDING",
    "taResponse": null,
    "resolvedById": null,
    "resolvedByName": null,
    "createdAt": "2026-12-22T10:00:00.000Z",
    "resolvedAt": null
  }
}
```

---

## 2. `GET /api/v1/labs/{labId}/appeals`

TA phụ trách lớp (hoặc Admin) xem danh sách khiếu nại của lab.

- **Authentication:** `Authorization: Bearer <access_token>` (Role: `TA` thuộc lớp của lab hoặc `ADMIN`)
- **Success Response (`200 OK`):** `{ labId, total, pendingCount, appeals: [...] }`

---

## 3. `POST /api/v1/appeals/{appealId}/resolve`

TA phụ trách lớp chấp nhận (`ACCEPTED`) hoặc bác (`REJECTED`) khiếu nại kèm lý do bắt buộc.

- **Authentication:** `Authorization: Bearer <access_token>` (Role: `TA` thuộc lớp của lab hoặc `ADMIN`)
- **JSON Body (`ResolveAppealBodySchema`):**

```json
{
  "decision": "ACCEPTED",
  "reason": "Verified custom merge sort in lines 10-42; removing deduction."
}
```

### Quy tắc nghiệp vụ

1. Bắt buộc `reason.trim().length >= 5` → `400 Bad Request` (`RESOLVE_REASON_REQUIRED`) _(FAQ-13)_.
2. Nếu appeal đã được giải quyết (`status !== "PENDING"`) → `409 Conflict` (`APPEAL_ALREADY_RESOLVED`).
3. Trong **1 transaction**:
   - Cập nhật `Appeal.status`, `taResponse`, `resolvedById`, `resolvedAt`.
   - Nếu `ACCEPTED`: gỡ khoản trừ (`Finding.taDecision = "REJECTED"`), tính lại `Grade.finalScore` theo FAQ-11 và cập nhật bảng `Grade`.
   - Ghi `AuditLog` (`APPEAL_ACCEPTED` hoặc `APPEAL_REJECTED`) lưu rõ **ai quyết (`actorId`)**, **lúc nào (`createdAt`)**, **vì sao (`reason`)**, và **`oldScore -> newScore`**.

### Success Response (`200 OK`)

```json
{
  "appeal": { "...": "..." },
  "grade": {
    "submissionId": "7a1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d",
    "finalScore": 7,
    "isManualOverride": false,
    "overrideReason": null,
    "updatedAt": "2026-12-22T10:05:00.000Z"
  },
  "oldScore": 3,
  "newScore": 7
}
```

---

## 4. `POST /api/v1/labs/{labId}/submissions/{submissionId}/grade-override`

TA phụ trách lớp tự đính chính điểm sau khi Publish (kể cả sau khi đã bác khiếu nại — FAQ-12 & FAQ-14 ý 2).

- **Authentication:** `Authorization: Bearer <access_token>` (Role: `TA` thuộc lớp của lab hoặc `ADMIN`)
- **JSON Body (`ManualGradeOverrideBodySchema`):**

```json
{
  "finalScore": 8.5,
  "reason": "Re-reviewed code after class check; restoring 1.5 points per FAQ-12."
}
```

### Quy tắc nghiệp vụ

1. Lab phải đã Publish (`lab.publishedAt !== null`) → `409 Conflict` (`GRADES_NOT_PUBLISHED`).
2. `0 <= finalScore <= 10` và `reason.trim().length >= 5` → `400 Bad Request` (`INVALID_MANUAL_SCORE`).
3. Trong **1 transaction**: cập nhật `Grade` (`finalScore`, `isManualOverride = true`, `overrideReason`) và ghi `AuditLog` (`GRADE_MANUAL_OVERRIDE`) giữ nguyên điểm cũ (`beforeJson.finalScore`) và điểm mới (`afterJson.finalScore`).

---

## 5. Bảng mã lỗi RFC 9457 (`application/problem+json`)

| HTTP Status        | `code`                    | `type`                                                     | Khi nào xảy ra                                                          |
| :----------------- | :------------------------ | :--------------------------------------------------------- | :---------------------------------------------------------------------- |
| `400 Bad Request`  | `APPEAL_REASON_TOO_SHORT` | `https://leetkob.dev/problems/appeal-reason-required`      | Lý do khiếu nại của SV `< 5` ký tự (`FAQ-13`)                           |
| `400 Bad Request`  | `RESOLVE_REASON_REQUIRED` | `https://leetkob.dev/problems/resolve-reason-required`     | Lý do xử lý của TA `< 5` ký tự (`FAQ-13`)                               |
| `400 Bad Request`  | `INVALID_MANUAL_SCORE`    | `https://leetkob.dev/problems/invalid-manual-score`        | Điểm chỉnh tay ngoài `[0..10]` hoặc thiếu lý do (`FAQ-04`, `FAQ-12`)    |
| `401 Unauthorized` | `UNAUTHORIZED`            | `https://leetkob.dev/problems/unauthorized`                | Thiếu hoặc sai Bearer token                                             |
| `403 Forbidden`    | `FORBIDDEN_ROLE`          | `https://leetkob.dev/problems/forbidden-class-access`      | Sai vai trò gọi endpoint (`FAQ-01`)                                     |
| `403 Forbidden`    | `NOT_CLASS_TA`            | `https://leetkob.dev/problems/forbidden-class-access`      | TA của lớp khác thao tác trên lab/appeal (`FAQ-01`)                     |
| `403 Forbidden`    | `NOT_SUBMISSION_OWNER`    | `https://leetkob.dev/problems/forbidden-submission-access` | SV gửi khiếu nại vào bài nộp của SV khác (**Bước 6**, `FAQ-01`)         |
| `404 Not Found`    | `SUBMISSION_NOT_FOUND`    | `https://leetkob.dev/problems/submission-not-found`        | Không tồn tại `submissionId`                                            |
| `404 Not Found`    | `LAB_NOT_FOUND`           | `https://leetkob.dev/problems/lab-not-found`               | Không tồn tại `labId`                                                   |
| `404 Not Found`    | `DEDUCTION_NOT_FOUND`     | `https://leetkob.dev/problems/deduction-not-found`         | Không có khoản trừ đã xác nhận cho `constraintCode` trên bài nộp        |
| `404 Not Found`    | `APPEAL_NOT_FOUND`        | `https://leetkob.dev/problems/appeal-not-found`            | Không tồn tại `appealId`                                                |
| `409 Conflict`     | `GRADES_NOT_PUBLISHED`    | `https://leetkob.dev/problems/grades-not-published`        | Khiếu nại hoặc chỉnh điểm trước khi lab Publish (**Bước 2b**, `FAQ-13`) |
| `409 Conflict`     | `APPEAL_WINDOW_CLOSED`    | `https://leetkob.dev/problems/appeal-window-closed`        | Quá cửa sổ 7 ngày sau Publish (`FAQ-13`)                                |
| `409 Conflict`     | `APPEAL_ALREADY_EXISTS`   | `https://leetkob.dev/problems/appeal-already-submitted`    | SV gửi lại / mở lại khiếu nại cho khoản trừ đã khiếu nại (`FAQ-14`)     |
| `409 Conflict`     | `APPEAL_ALREADY_RESOLVED` | `https://leetkob.dev/problems/appeal-already-resolved`     | TA cố xử lý lại appeal đã chốt kết quả                                  |
