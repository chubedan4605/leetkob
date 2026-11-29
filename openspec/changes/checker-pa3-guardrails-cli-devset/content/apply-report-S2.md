# Apply report S2 (tasks 3.1, 3.2, 3.3)

Outcome: 3/3 tasks done and ticked. `pnpm typecheck`, `pnpm test`, `pnpm lint`, `pnpm format:check` all green from repo root (contracts: 7 tests, 3 pre-existing + 4 new).

## Restatement
Slice S2 delivers the shared checker contract and the Prisma enum: `UnsureReasonSchema` and Prisma `UnsureReason` gain `MODEL_OFF` and `PROVIDER_ERROR`; `CheckerResultPayloadSchema` gains required `jobId` + `costUsd`; a new `CheckerJobPayloadSchema` (+ type) and `CHECKER_QUEUE_KEYS` are added, with two fixture JSONs the Python side will later parse. It must not touch the Python schemas, the API/web consumers, Docker/Redis config or any other task group.

## What changed
- `packages/contracts/src/index.ts`: two unsure reasons; `CHECKER_QUEUE_KEYS` with LPUSH / BLMOVE RIGHT LEFT / BRPOP + "dedupe CheckRun on jobId" doc comment; `CheckerJobPayloadSchema`/`CheckerJobPayload`; `jobId` and `costUsd` on `CheckerResultPayloadSchema`.
- `packages/contracts/fixtures/checker-job.json`, `checker-result.json` (new, camelCase; job has C1 forbidden-list + C2 semantic, labSpentUsd 0; result has a HARD_RULE violation with evidence and an LLM unsure `MODEL_OFF`, costUsd 0).
- `apps/api/prisma/schema.prisma`: `MODEL_OFF`, `PROVIDER_ERROR` in `enum UnsureReason`. `pnpm db:generate` ran successfully (client output is gitignored).
- `packages/contracts/src/index.test.ts` (test file, declared): 4 NEW tests added, no existing test touched. Fixtures read with `node:fs` + `import.meta.url` because `rootDir: ./src` prevents importing `../fixtures` JSON.

## RED (failing before the implementation)
`× parses the checker job fixture and rejects empty constraints`, `× parses the checker result fixture and accepts the new unsure reasons`, `× requires jobId and costUsd on the checker result`, `× exposes the checker queue keys`. All four were red before any change to `index.ts`. (The first draft of the jobId/costUsd test passed vacuously because it reused the MODEL_OFF item; fixed to use the HARD_RULE-only result with a positive control, then re-ran RED.)

## Spec trace
| R | file | symbol | kind | call | premise |
|---|---|---|---|---|---|
| R-006 | packages/contracts/src/index.ts | UnsureReasonSchema | export | none (repo not indexed); grep of UnsureReason users: `apps/web/src/queue-logic.ts` (type only, typecheck green), `apps/checker/leetkob_checker/schemas.py` (Python mirror, later slice) | holds |
| R-016 | packages/contracts/src/index.ts | CheckerResultPayloadSchema | export | none; grep found no other TS consumer | holds |
| R-016 | packages/contracts/src/index.ts | CheckerJobPayloadSchema, CHECKER_QUEUE_KEYS | new | none | holds |
| R-006 | apps/api/prisma/schema.prisma | enum UnsureReason | internal | none; grep | holds |

## Discoveries
- `apps/checker/leetkob_checker/schemas.py` has `UnsureReasonLiteral` that must gain the two values (belongs to the Python-side slice) and pydantic result models need `jobId`/`costUsd`.
- `~/.claude/bin/test-lock` does not exist on this machine; tests ran directly via `pnpm`/`vitest`.
- `check-comment-ids.sh --self-test` is not supported by the installed script (it treats the flag as a directory); the plain run printed `check-comment-ids: clean` for `/home/le-thanh-phong/leetkob-team`.
- Prisma enum change has no migration (repo has no `prisma/migrations/`), per design D3.

## Deviations
- I wrote the new test block into `index.test.ts` via a Python heredoc in Bash (first draft), instead of Edit. Content is plain test code; later edits used Edit. No hook was routed around on purpose.
- No `impact`/`context` run (repo not indexed); grep used instead.

## Not verified
- The Prisma enum has not been applied to any database (no `db:migrate`, no DB connection).
- Fixtures are not yet parsed from the Python side; camelCase parity with the pydantic models is untested until that slice.
- `check-comment-ids.sh --self-test` could not run; the plain gate was clean.
- No consumers beyond `apps/web/src/queue-logic.ts` were checked for exhaustive switches on `UnsureReason` (typecheck passes, but runtime copy/labels for the new reasons in web are unreviewed).

## GitNexus calls
0 calls — repo not indexed; grep/Read used
