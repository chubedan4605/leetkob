---
name: leetkob-api-contract
description: >-
  Use when designing, adding, or modifying HTTP API endpoints in `apps/api` or
  shared schemas in `packages/contracts`. Enforces contract-first Zod schemas,
  RFC 9457 Problem Details errors, FAQ-01..14 invariants, and Vitest contract tests.
---

# LeeTKOB API & Contract-First Development

Follow this exact procedure whenever adding or changing an endpoint in `apps/api` (Role R1).

## Mandatory Workflow

1. **Check FAQ & Brief Rules First**
   - Verify business invariants against `FAQ-01` → `FAQ-14` (ownership, 64 KB cap, server-time deadline, idempotency, publish lock, 7-day appeal window).
   - Cite the exact FAQ anchor in both the contract markdown and route handler comments:
     `// Theo FAQ-03: https://github.com/tkob-team/LeeTKOB-FAQ/blob/main/FAQ.md#faq-03`

2. **Update Shared Contracts (`packages/contracts`)**
   - Define request, response, and error Zod schemas in `packages/contracts/src/index.ts`.
   - Never duplicate DTO interfaces inside `apps/api` or `apps/web`; import directly from `@leetkob/contracts`.

3. **Write / Update Endpoint Contract Doc (`docs/contract/`)**
   - Create or update `docs/contract/<method>-<resource>.md` following [post-lab-submissions.md](../../../docs/contract/post-lab-submissions.md).
   - Explicitly list: Auth role, required headers (including `Idempotency-Key` on mutating endpoints), invariants, success JSON, and every RFC 9457 error table row.

4. **Implement Fastify Route with RFC 9457 Errors**
   - Parse `params`, `headers`, and `body` with Zod schemas.
   - Throw `ProblemError` from `apps/api/src/common/problem-error.ts` for all domain errors so `Content-Type: application/problem+json` is guaranteed.
   - Keep routes pure and testable by injecting `{ repo, clock, queue }` via `buildApp()`.

5. **Write Contract Tests Before Closing**
   - Add Vitest tests using `app.inject()` covering:
     - Happy path + schema validation via `*.parse(res.json())`.
     - Cross-class / wrong-role ownership rejection (`403` RFC 9457).
     - Idempotency replay (`200`) and conflicting payload (`422`), where applicable.
     - Boundary conditions (deadline +1s, >64 KB payload, non-empty review queue).

## Verification

```bash
pnpm test:contract
pnpm typecheck
pnpm lint
```
