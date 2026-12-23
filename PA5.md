# PA#5 — Final Build, Running and Observed (`pa5`)

> **Course:** CSC13114 — Advanced Web Application Development
> **Team:** `23120279` (Nguyễn Lê Quang Kan — R2) · `23120321` (Lâm Nhật Phong — R1) · `23120322` (Lê Thanh Phong — R3)
> **Public Repository:** https://github.com/chubedan4605/leetkob (tagged `pa5`)
> **Marking Window:** 2026-12-24 – 2026-12-30 22:00 (UTC+7)

---

## 1. Public Deployment & Release Version (Criterion 1)

- **Public HTTPS URL:** `https://15-134-132-92.sslip.io`
- **Version Endpoint:** `https://15-134-132-92.sslip.io/api/v1/version`, returning `{ service, commit, shortCommit, tag, builtAt }` with `Cache-Control: no-store` (contract: [`docs/contract/version.md`](./docs/contract/version.md)).
- **Web Page Footer:** Every page displays `Release: pa5 · Commit: <shortCommit>` fetched live from `/api/v1/version` (`apps/web/src/App.tsx`).
- **Marking Accounts:** Provided in `ACCESS.md` inside the submitted `.zip` archive (excluded from Git via `.gitignore`). Includes Admin, Class A TA (`ta1@leetkob.test`), Class B TA (`ta2@leetkob.test`), Student 1 (`student1@leetkob.test`), Student 2 (`student2@leetkob.test`), Load-Test TA (`ta-load@leetkob.test`) + 80 load-test students (`loadstudent01..80@leetkob.test`), and read-only Observability access.

### Deploy, Configuration Locations & Rollback

Full runbook: [`docs/deploy.md`](./docs/deploy.md).

- **One-Command Remote Deploy (from laptop):**
  ```bash
  scripts/deploy-remote.sh pa5
  ```
  _(Or directly on EC2 from `/home/ubuntu/leetkob`: `scripts/deploy.sh pa5`.)_
  `scripts/deploy.sh` acquires `.deploy/lock`, verifies clean git tree, detaches HEAD to the resolved ref, records `.deploy/previous`, exports `GIT_COMMIT`/`GIT_TAG`/`BUILT_AT`, rebuilds and restarts host `systemd` `leetkob-judge` + Docker Compose (`api`, `checker`, `caddy`), verifies `/api/v1/version` matches the deployed SHA, and asserts `MODEL_OFF=0` with a non-empty `GEMINI_API_KEY` inside `checker`.
- **Where Configuration Lives:**
  - **Production containers (`api`, `checker`, `postgres`, `redis`, `caddy`):** `/home/ubuntu/leetkob/.env` on EC2 (untracked; template in [`.env.example`](./.env.example)).
  - **Production Judge Worker (host systemd):** `/etc/leetkob-judge.env` (zero DB/LLM secrets; holds `JUDGE_REDIS_URL`, `JUDGE_CONCURRENCY`, and OTLP endpoint).
  - **CI:** GitHub Actions secrets (`GEMINI_API_KEY`) and `.github/workflows/ci.yml`.
  - **Local dev:** `.env` copied from `.env.example` (git-ignored).
- **Rollback to Previous Release:**
  ```bash
  ssh -i <key.pem> ubuntu@15.134.132.92 'cd /home/ubuntu/leetkob && scripts/rollback.sh'
  ```
  Reads `.deploy/previous` (or any SHA in `.deploy/history`), redeploys, and verifies `/api/v1/version` + checker model config.
- **7-Day Uptime Hardening:** `infra/docker-compose.yml` configures Docker `json-file` log rotation (`max-size: 10m`, `max-file: 3`) on all 5 services; [`scripts/harden-ec2-pa5.sh`](./scripts/harden-ec2-pa5.sh) verifies 2 GB swap, disk headroom, `systemd Restart=always`, HTTPS endpoints, and live log hygiene.

---

## 2. Walkthrough Recording & PO FAQ Decisions (Criterion 2)

- **Walkthrough Video (`≤ 10 min`, recorded AFTER `git tag pa5` & deploy):** `[INSERT_FIXED_GOOGLE_DRIVE_LINK_BEFORE_TAG_PA5]`
- **Appeals & Grade Override API Contract:** [`docs/contract/appeals.md`](./docs/contract/appeals.md)
- **Automated 6-Step E2E Test Suite:** [`apps/api/src/modules/appeals/appeals.test.ts`](./apps/api/src/modules/appeals/appeals.test.ts)
- **Real-Time Judge Status:** `GET /api/v1/submissions/:submissionId/events` streams Server-Sent Events (`PENDING -> RUNNING -> AC/WA/TLE/MLE/RE/CE`) over `Authorization: Bearer` fetch stream with `flush_interval -1` in Caddy — no page reload required.

### Product Owners' FAQ Entries Relied Upon

| FAQ                 | Product Rule Enforced in LeeTKOB                                                                                                                                                                                                                                                                |
| :------------------ | :---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **FAQ-01**          | Class-scoped RBAC & submission ownership: TA only accesses assigned classes; student attempting to appeal another student's submission (Step 6) receives `403 NOT_SUBMISSION_OWNER`.                                                                                                            |
| **FAQ-02**          | Student sees overall verdict + per-test status in real time without reload (hidden test input/output never exposed); only the last submission before deadline (`isCounted`) is graded.                                                                                                          |
| **FAQ-03**          | Deadlines are enforced against server `receivedAt`; submissions received before deadline remain valid while queued during an 80-student burst.                                                                                                                                                  |
| **FAQ-04**          | Non-`AC` submissions default to `0` and never invoke constraint checking; TA may still manually override `0..10` with a logged reason.                                                                                                                                                          |
| **FAQ-05**          | Sandbox compiles & executes C++17 (`g++ -std=c++17 -O2`) with all 9 isolation controls enabled (`--network=none`, non-root, read-only rootfs, no swap, 16 PIDs, 1 MiB stdout cap, 64 KB source cap).                                                                                            |
| **FAQ-06**          | Lab page displays all constraints, deductions, and the anonymization notice (comments & identity stripped before model call).                                                                                                                                                                   |
| **FAQ-08**          | Before Publish, all constraint findings & deductions are hidden from students; after Publish, only confirmed deductions appear — `unsure`, rejected proposals, and the 10% pass-sample flag are never exposed.                                                                                  |
| **FAQ-09 & FAQ-10** | TA resolves `unsure` items to `pass` or `violation` (evidence line mandatory on violation); server draws a random `ceil(10%)` pass sample before Publish.                                                                                                                                       |
| **FAQ-11**          | Score formula `max(0, 10 - sum(unique confirmed constraint deductions))` — each constraint deducts at most once per submission.                                                                                                                                                                 |
| **FAQ-12**          | Transactional, idempotent lab-wide Publish once deadline passed and review queue empty; post-Publish TA may still manually adjust individual grades with mandatory reason & immutable `AuditLog` (`who`, `when`, `why`, `oldScore -> newScore`).                                                |
| **FAQ-13**          | Appeals are only allowed **after** Publish (Step 2 early appeal refused with `409 GRADES_NOT_PUBLISHED`), within 7 days, per confirmed deduction, with a student explanation; TA Accept/Reject requires a reason visible to the student.                                                        |
| **FAQ-14**          | A student **cannot reopen** a rejected appeal (`409 APPEAL_ALREADY_EXISTS`); however, a TA who later recognizes an error can still amend the published grade via post-Publish manual grade override (`POST /api/v1/labs/:labId/submissions/:submissionId/grade-override`, per FAQ-12 & FAQ-14). |

---

## 3. Observability, SLO & Alerting (Criterion 3)

- **Observability Stack & Query Guide:** [`docs/observability.md`](./docs/observability.md)
- **Grafana Cloud URL (read-only credentials in `ACCESS.md`):** `[INSERT_GRAFANA_CLOUD_URL]`
- **Dashboard:** `[INSERT_DASHBOARD_NAME_AND_LINK]` — covers all 6 required groups:
  1. HTTP request rate & 4xx/5xx errors (`http_server_request_duration_seconds_count`)
  2. Queue depth & **age of the oldest job** (`leetkob_queue_depth`, `leetkob_queue_oldest_age_seconds`)
  3. Judge duration & verdicts (`leetkob_judge_duration_seconds`, `leetkob_judge_jobs_total`)
  4. Model calls (count, latency, errors & timeouts — `leetkob_model_calls_total`, `leetkob_model_latency_seconds`)
  5. Share of `unsure` (`leetkob_findings_total{verdict="unsure"} / leetkob_findings_total`)
  6. Model spend vs. per-lab cap (`leetkob_lab_spend_usd`, `leetkob_lab_cap_usd`, `leetkob_model_tokens_total`)
- **Log Hygiene Guarantee:** Zero API keys, Bearer tokens, prompts, or student names/IDs in logs; verified via `node scripts/audit-log-hygiene.mjs` (0 hits).
- **Service Level Objective (SLO):**
  > **95% of valid student submissions receive a final Judge verdict within 60 seconds** (monitored via `max(leetkob_queue_oldest_age_seconds{queue="judge"}) <= 60` and Judge E2E p95 `<= 60s`).
- **Alert Watching the SLO:**
  - **Alert Rule:** `SLO Breach: Judge Queue Oldest Job Age > 60s`
  - **Verified Firing Event (matching Loki logs):** `[FILL_AFTER_LOAD_TEST_ROUND_1: UTC timestamp, Alert State History Firing -> Resolved, matching Loki submissionId / log range]`

---

## 4. Load Test: 80 Concurrent Submissions (Criterion 4)

- **Container & Source:** [`load/Dockerfile`](./load/Dockerfile), [`load/run-load-test.mjs`](./load/run-load-test.mjs), [`load/README.md`](./load/README.md)
- **Exact Re-Run Command (zero host mounts, network-only):**
  ```bash
  docker build -t leetkob-load load
  docker run --rm \
    -e BASE_URL=https://15-134-132-92.sslip.io \
    -e STUDENT_PASSWORD='<MARKING_SEED_PASSWORD_FROM_ACCESS_MD>' \
    -e TA_EMAIL=ta-load@leetkob.test \
    -e TA_PASSWORD='<MARKING_SEED_PASSWORD_FROM_ACCESS_MD>' \
    leetkob-load
  ```
- **Results, Saturation Analysis & Concurrency Fix:** [`load/RESULT.md`](./load/RESULT.md) _(populated after Round 1 & Round 2 EC2 runs; all 9 sandbox security controls remain enabled throughout)_.

---

## 5. Incident Post-Mortem (Criterion 5)

- **Post-Mortem Report (7 sections, evidence-backed):** [`docs/postmortem/2026-12-01-gemini-503-eval-gate.md`](./docs/postmortem/2026-12-01-gemini-503-eval-gate.md)

---

## 6. AI-LOG & Measured Lab Cost (Criterion 6)

- **AI Assistance Log:** [`AI-LOG.md`](./AI-LOG.md)
- **Production Model:** `gemini-3.1-flash-lite` (Gemini API `v1beta`; no fallback model: transient errors 429/5xx are retried up to `LLM_TRANSIENT_RETRIES` (default 3) and a timed-out call up to `LLM_TIMEOUT_RETRIES` (default 1) with backoff; after that the finding is `unsure` for the TA)
- **Measured Cost of One Lab (from Prometheus/CheckRun metrics):** `[FILL_AFTER_LOAD_TEST_RUN: exact USD from metrics + labId]`
