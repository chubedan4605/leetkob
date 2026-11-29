# Tài khoản Hệ thống LeeTKOB (PA#3 Test Accounts)

Danh sách tài khoản synthetic được seed tự động vào PostgreSQL bởi [apps/api/prisma/seed.ts](../apps/api/prisma/seed.ts) (nguồn định nghĩa: [apps/api/src/modules/auth/test-accounts.ts](../apps/api/src/modules/auth/test-accounts.ts)). Không chứa dữ liệu cá nhân thật.

## 1. Danh sách tài khoản

| Vai trò        | Họ tên           | Email                   | Mật khẩu            | Lớp phụ trách / tham gia | Mã SV      |
| :------------- | :--------------- | :---------------------- | :------------------ | :----------------------- | :--------- |
| **Admin**      | Demo Admin       | `admin@leetkob.test`    | `AdminPassword123!` | Toàn hệ thống            | —          |
| **TA (Lớp A)** | Demo TA Class A  | `ta1@leetkob.test`      | `TaOnePassword123!` | `CS101-A`                | —          |
| **TA (Lớp B)** | Demo TA Class B  | `ta2@leetkob.test`      | `TaTwoPassword123!` | `CS101-B`                | —          |
| **Student 1**  | Demo Student One | `student1@leetkob.test` | `StudentOne123!`    | `CS101-A`                | `DEMO0001` |
| **Student 2**  | Demo Student Two | `student2@leetkob.test` | `StudentTwo123!`    | `CS101-A`                | `DEMO0002` |

## 2. Danh sách lớp học mặc định

| Mã lớp    | Tên lớp                | Mã tham gia (Invite Code) | Class ID                               |
| :-------- | :--------------------- | :------------------------ | :------------------------------------- |
| `CS101-A` | Intro to C++ — Class A | `JOIN-CS101-A`            | `11111111-1111-4111-8111-111111111101` |
| `CS101-B` | Intro to C++ — Class B | `JOIN-CS101-B`            | `11111111-1111-4111-8111-111111111102` |

## 3. Phân quyền cô lập theo lớp (FAQ-01)

- **Admin (`admin@leetkob.test`)**: Quản trị toàn hệ thống.
- **TA Lớp A (`ta1@leetkob.test`)**: Tạo lab, xem hàng chờ duyệt ràng buộc và công bố điểm cho lớp `CS101-A`. Không thể xem lab hoặc bài nộp của lớp `CS101-B`.
- **TA Lớp B (`ta2@leetkob.test`)**: Chỉ thao tác trong lớp `CS101-B`. Mọi truy cập chéo sang lab / review queue của `CS101-A` đều trả về `403 Forbidden`.
- **Sinh viên 1 & 2 (`student1@leetkob.test`, `student2@leetkob.test`)**: Chỉ thấy lab thuộc lớp `CS101-A`, nộp bài C++17 và xem kết quả của chính mình (chỉ thấy điểm sau ràng buộc khi TA đã bấm **Publish**).

## 4. Lệnh seed lại cơ sở dữ liệu (khi chạy Docker Compose)

```bash
docker compose -f infra/docker-compose.yml exec -T api ./apps/api/node_modules/.bin/prisma db push --schema apps/api/prisma/schema.prisma --skip-generate
docker compose -f infra/docker-compose.yml exec -T api ./apps/api/node_modules/.bin/tsx apps/api/prisma/seed.ts
```

> **Lưu ý:** Script seed cố ý **không** tạo sẵn Lab nào để có thể kiểm thử luồng tạo Lab mới trực tiếp từ giao diện / API (PA#3 Criterion 1).
