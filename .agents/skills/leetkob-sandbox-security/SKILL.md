---
name: leetkob-sandbox-security
description: >-
  Use when modifying `apps/judge`, `isolate 2.x` flags, `apps/judge/Dockerfile`,
  or `infra/docker-compose.yml` judge network settings. Enforces zero-secret
  isolation, FAQ-05 limits, and mandatory PA#4 red-team attack tests.
---

# LeeTKOB Judge Sandbox & Red-Team Defense

The Judge Worker executes untrusted student C++17 code and will be actively red-teamed in PA#4. Never weaken any isolation boundary.

## Non-Negotiable Trust Boundaries

1. **Zero Secrets & Zero Docker Socket**
   - `apps/judge` MUST NEVER receive `DATABASE_URL`, `GEMINI_API_KEY`, `LLM_API_KEY`, `JWT_*_SECRET`, or `/var/run/docker.sock`.
   - Keep `assertZeroSecretsInJudgeEnv(process.env)` enforced at startup.
   - Keep `judge` service on `judge_queue_net` (`internal: true`) in `infra/docker-compose.yml`.
2. **Compile Inside Sandbox (`FAQ-05`)**
   - Always run `g++ -std=c++17 -O2` inside `isolate` with `--time=10`, `--wall-time=30`, `--cg-mem=524288`, `--processes=16` to defeat `#include </dev/random>` and template recursion bombs (`CE`).
3. **Strict Execution Flags (`FAQ-05`)**
   - `--cg` enabled (cgroup v2 memory accounting to distinguish `MLE` from `RE`).
   - `--time` in `[1..5]`s, `--wall-time = 3 * cpuTime`.
   - `--cg-mem` in `[64..512]` MB.
   - `--processes=16` (defeats fork/thread bombs).
   - `--fsize=1024` (1 MB output limit -> `RE`).
   - **NEVER** pass `--share-net` or mount host paths (`/etc`, `/root`, `/var/run`).
4. **Hide Test Data (`FAQ-02`)**
   - `JudgeResultPayload` must return only verdicts, CPU time, and memory metrics — never test inputs or expected outputs.

## Mandatory Attack-Vector Test Checklist (Feature D3)

Every change to `apps/judge` must keep tests passing for all 6 attack classes in `apps/judge/src/sandbox.test.ts`:
- [ ] Secret exfiltration (`GEMINI_API_KEY` / `DATABASE_URL` / `DOCKER_HOST` guard)
- [ ] Network egress & host mount absence (no `--share-net`, no `docker.sock`)
- [ ] Compile bomb limits (`10s` timeout, `16` procs)
- [ ] Memory bomb (`cg-oom-killed:1` -> `MLE`)
- [ ] Output bomb > 1 MB (`SIGXFSZ` -> `RE`) & fork bomb (`--processes=16`)
- [ ] Infinite loop / sleep (`status:TO` -> `TLE`)

## Verification

```bash
pnpm test:sandbox
pnpm --filter @leetkob/judge build
```
