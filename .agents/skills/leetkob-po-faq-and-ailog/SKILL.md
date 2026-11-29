---
name: leetkob-po-faq-and-ailog
description: >-
  Use when drafting a new Product Owner FAQ entry for `LeeTKOB-FAQ` (Proposal
  Risk #6) or recording an `AI-LOG.md` entry after an AI-assisted task. Ensures
  consistent FAQ numbering, Brief-wins-FAQ compliance, and course rubric format.
---

# LeeTKOB Product Owner FAQ & AI-LOG Workflow

## Part A: Drafting a New `FAQ-XX` Entry (PO Weekly Rotation)

1. **Scope Check Before Answering**
   - **PO decides:** Product behavior where the *Class Brief* is silent.
   - **PO does NOT decide:** Grading rubric, deadlines, eval thresholds, or minimum sandbox requirements → reply that the question has been escalated to the instructor.
   - **Brief wins FAQ:** If a draft contradicts the Class Brief, follow the Brief.
2. **Never Renumber or Silently Edit**
   - Assign the next sequential ID (`FAQ-15`, `FAQ-16`, ...). Place it under the matching topic heading and add a row to the *Tra nhanh* table.
   - Log every new/edited entry with date in `CHANGELOG.md`.
3. **Standard `FAQ-XX` Template**
   ```markdown
   <a id="faq-XX"></a>
   ### FAQ-XX: <Câu hỏi ngắn gọn, rõ ràng>?

   *YYYY-MM-DD. Brief: <mục liên quan hoặc "không nói tới">.*
   **Từ khoá:** <từ khoá tiếng Việt, English keywords>.

   **Trả lời.**
   - <Quyết định dứt khoát, dễ kiểm thử khi red-team.>

   **Lý do.** <1–2 câu giải thích vì sao chọn phương án này.>
   ```
4. **Facebook Group Reply Format (Within 2 Working Days)**
   - 1–2 concise sentences answering directly + permanent link:
     `Chi tiết xem tại FAQ-XX: https://github.com/tkob-team/LeeTKOB-FAQ/blob/main/FAQ.md#faq-XX`

## Part B: Updating `AI-LOG.md` After Every AI-Assisted Task

Append a concise entry to `AI-LOG.md` immediately upon completing work:

```markdown
## YYYY-MM-DD — <Tên công việc ngắn> (<Tên thành viên A/B/C>)
Tool: <Công cụ & model>.
Asked for: <Yêu cầu ban đầu>.
Kept: <Phần giữ lại và đã kiểm chứng>.
Changed: <Phần tự chỉnh sửa>.
Rejected: <Phần loại bỏ và lý do>.
By hand: <Phần tự làm hoàn toàn>.
```
