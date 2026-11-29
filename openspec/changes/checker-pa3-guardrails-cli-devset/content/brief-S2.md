# Brief S2 — shared contract + Prisma enum (tasks 3.1–3.3)
Requirements: R-006, R-016 (proposal.md table; spec "Unsure reasons shared across services", "Checker worker on Redis lists" for jobId/costUsd).
Design: D2 gives the exact zod shapes and CHECKER_QUEUE_KEYS; D1 the consumer note (dedupe CheckRun on jobId; producers LPUSH, checker BLMOVE RIGHT LEFT, API BRPOP results).
Fixtures: `packages/contracts/fixtures/checker-job.json` (valid uuid jobId/submissionId/labId, statementMd, sourceCode, 2 constraints C1 forbidden-list "Do not call `std::sort`..." and C2 semantic, labSpentUsd 0) and `checker-result.json` (jobId, submissionId, labId, model, promptVersion, results with one HARD_RULE violation incl. evidence and one LLM unsure with unsureReason "MODEL_OFF", checkedAt ISO, costUsd 0). These fixtures are also read by Python tests later — keep camelCase.
Tests read fixtures via `fs`/`import ... with { type: "json" }` — pick what the package's tsconfig/vitest already supports (check `packages/contracts/tsconfig.json`, `package.json`).
Prisma: add `MODEL_OFF`, `PROVIDER_ERROR` to `enum UnsureReason`; then `pnpm db:generate`.
Gate commands: `pnpm typecheck && pnpm test && pnpm lint && pnpm format:check`.
