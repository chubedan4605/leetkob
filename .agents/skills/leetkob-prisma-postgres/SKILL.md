---
name: leetkob-prisma-postgres
description: >-
  Use when editing `apps/api/prisma/schema.prisma`, creating database migrations,
  or writing PostgreSQL queries/transactions in `apps/api`. Enforces ACID
  transactions for Publish & counted submissions, JSONB telemetry, and zero N+1.
---

# LeeTKOB PostgreSQL & Prisma Guidelines

PostgreSQL 16 is the **single source of truth** for LeeTKOB (no MongoDB). Follow these rules whenever modifying schema or persistence code.

## Core Invariants

1. **Ask Before Schema Changes (AGENTS.md Tier 2)**
   - Modifying `apps/api/prisma/schema.prisma` or creating migrations requires team/user confirmation first.
2. **ACID Transactions for Multi-Step State Changes**
   - **Submission Creation (`FAQ-02`, `D1`):** Wrap `UPDATE Submission SET isCounted = false` + `INSERT Submission (isCounted = true)` in `prisma.$transaction(...)`, backed by `@@unique([labId, studentId, idempotencyKey])`.
   - **Lab Publish (`FAQ-12`, `F5`):** Lock the `Lab` row (`SELECT ... FOR UPDATE` inside `$transaction`), verify `now > dueAt` and `pendingReviewCount === 0`, compute & upsert `Grade` rows, write `AuditLog`, and set `publishedAt`. If `publishedAt` is already set, return `200 OK` (`idempotentReplay: true`) without mutating grades.
   - **Constraint Revision (`FAQ-07`):** Always insert a `ConstraintRevision` record in the same transaction when editing a constraint after `opensAt`.
3. **JSONB for LLM Telemetry**
   - Store raw anonymized inputs, raw model responses, token counts, and costs in `CheckRun` (`Json` columns) rather than introducing a second database.
4. **Appeals Uniqueness (`FAQ-14`)**
   - Preserve `@unique` on `Appeal.findingId` so each confirmed deduction can only be appealed once.
5. **Query Hygiene**
   - Use explicit `select` / `include` to avoid N+1 queries on lab review queues (80+ submissions × constraints).
   - Never return hidden `TestCase` input/output fields to student endpoints (`FAQ-02`).

## Verification

```bash
pnpm db:generate
pnpm --filter @leetkob/api typecheck
pnpm --filter @leetkob/api test
```
