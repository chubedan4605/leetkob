# Brief — lock review decisions after Publish, refuse Publish while submissions are unfinished (PA#6 F8 / H2)

Written by C (Lê Thanh Phong) before the handoff; this commit is the base for `git diff` of the assistant's change.
Assistant: Claude Code (osf-apply subagent). Reviewer before merge: a human team member.

## Goal

Publish must stay the only action that makes a deduction visible to a student (rubric F8, FAQ-12).

1. After a lab is published, `POST /api/v1/findings/:findingId/decision` is refused by the API with
   409 RFC 9457 problem `review-locked-after-publish` (code `REVIEW_LOCKED_AFTER_PUBLISH`), and the
   finding is unchanged. Today the route never reads `lab.publishedAt`
   (`apps/api/src/modules/review/review.routes.ts:33-123`), so a direct request after Publish changes
   what the student sees without any new Publish. Published marks change only through the appeal flow.
2. `POST /api/v1/labs/:labId/publish` is refused with 409 `submissions-not-finished`
   (code `SUBMISSIONS_NOT_FINISHED`) while any submission of the lab that counts for grading is still
   queued, running, or accepted but not yet checked by the checker, so a verdict that arrives after
   Publish cannot skip the review queue. An idempotent replay on an already published lab keeps
   returning 200 as today.

## Constraints

- Files you may touch: `apps/api/src/modules/review/review.routes.ts`,
  `apps/api/src/modules/submissions/submissions.routes.ts`, the submissions repository interface,
  its in-memory and Prisma implementations (`apps/api/src/modules/submissions/*repository*.ts`),
  and the web client only if it must show the new error text.
- Tests: add new test cases in `apps/api/src/modules/review/review.test.ts` and the publish tests.
  Do not edit or delete any existing test line, fixture or expected value.
- Do not change `apps/api/prisma/schema.prisma`, migrations, `packages/contracts` or `docs/contract/`
  (AGENTS.md Mức 2). If the change seems to need one of them, stop and ask.
- No new dependency. No real model call.

## Done when

- New tests fail on this base commit and pass after the change (record RED then GREEN).
- `pnpm lint`, `pnpm typecheck`, `pnpm test` pass locally; the PR's CI jobs are green.
- Existing review, publish, appeal and grading tests pass unchanged.
