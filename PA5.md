# PA#5 — Final Build, Running and Observed (`pa5`)

> **Course:** CSC13114 — Advanced Web Application Development
> **Team:** `23120279` (Nguyễn Lê Quang Kan — R2) · `23120321` (Lâm Nhật Phong — R1) · `23120322` (Lê Thanh Phong — R3)
> **Public Repository:** https://github.com/chubedan4605/leetkob (tagged `pa5`)
> **Marking Window:** 2026-12-24 – 2026-12-30 22:00 (UTC+7)

---

## 1. Public Deployment & Release Version (Criterion 1)

- **Public HTTPS URL:** `https://54-206-212-108.sslip.io`
- **Version Endpoint:** `https://54-206-212-108.sslip.io/api/v1/version`, returning `{ service, commit, shortCommit, tag, builtAt }` with `Cache-Control: no-store` (contract: [`docs/contract/version.md`](./docs/contract/version.md)).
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
  ssh -i <key.pem> ubuntu@54.206.212.108 'cd /home/ubuntu/leetkob && scripts/rollback.sh'
  ```
  Reads `.deploy/previous` (or any SHA in `.deploy/history`), redeploys, and verifies `/api/v1/version` + checker model config.
- **7-Day Uptime Hardening:** `infra/docker-compose.yml` configures Docker `json-file` log rotation (`max-size: 10m`, `max-file: 3`) on all 5 services; [`scripts/harden-ec2-pa5.sh`](./scripts/harden-ec2-pa5.sh) checks that some swap is active (when none is, it creates and persists a 2 GB `/swapfile`), warns at root disk usage of 80% or more (and prunes Docker images and vacuums journald), checks that `leetkob-judge` is active and warns when its `Restart` policy is neither `always` nor `on-failure`, prints Compose status, requests `/health` and `/api/v1/version`, and audits live logs for secrets and PII.

---

## 2. Walkthrough Recording & PO FAQ Decisions (Criterion 2)

- **Walkthrough Video (`≤ 10 min`, recorded AFTER `git tag pa5` & deploy):** `[[FILL: fixed Google Drive link of the walkthrough video, recorded after git tag pa5 and deploy]]`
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
- **Grafana Cloud URL:** https://cordialtortilla1354.grafana.net (read-only viewer credentials in `ACCESS.md`). `api`, `judge` and `checker` send logs, metrics and traces over OTLP (Loki, Mimir, Tempo).
- **Dashboard:** "LeeTKOB PA5 — Production", imported from [`infra/observability/grafana-cloud/dashboard-leetkob-pa5.json`](./infra/observability/grafana-cloud/dashboard-leetkob-pa5.json) with [`import.sh`](./infra/observability/grafana-cloud/import.sh); deep link https://cordialtortilla1354.grafana.net/dashboards (screenshots: [`load/assets/round1-dashboard.png`](./load/assets/round1-dashboard.png), [`load/assets/round2-dashboard.png`](./load/assets/round2-dashboard.png)). The six required groups (rows 1-6 of the dashboard; row 7 is the per-submission log panel):
  1. HTTP request rate & 4xx/5xx errors (`http_server_request_duration_seconds_count`)
  2. Queue depth & **age of the oldest job** (`leetkob_queue_depth`, `leetkob_queue_oldest_age_seconds`)
  3. Judge duration & verdicts (`leetkob_judge_duration_seconds_bucket`, `leetkob_judge_jobs_total`)
  4. Model calls (count, latency, error + timeout share — `leetkob_model_calls_total`, `leetkob_model_latency_seconds_bucket`)
  5. Share of `unsure` (`leetkob_findings_total{verdict="unsure"}` over `leetkob_findings_total`)
  6. Model spend vs. per-lab cap (`leetkob_lab_spend_usd`, `leetkob_lab_cap_usd` and cumulative `leetkob_model_cost_USD_total`, each queried by the regex the dashboard uses because the unit suffix may be exported as `_USD`; exact names from `import.sh list-metrics`)
- **Find One Submission (logs and trace):**
  1. Loki (Explore): `{service_name=~"leetkob-.+"} | json | submissionId="<id>"` returns lines from `api`, `judge` and `checker` (also the dashboard row 7 textbox).
  2. Copy the `traceId` of any line and open it in Tempo. The trace holds: `POST /api/v1/labs/:labId/submissions` (HTTP server span) > `judge.enqueue` > `judge.job` (children `judge.compile`, `judge.test` per test case, `judge.result_enqueue`) > `verdict.store` > `checker.enqueue` > `checker.job` (children `checker.sanitize`, `checker.hard_rules`, `checker.llm_call` per model attempt) > `findings.store`. The `traceparent` travels in the queue payloads, so the three services share one trace id.
  3. Example: submission `ea7c6758-c2b8-4a72-a780-73a63d4dafe9` (Loki screenshot: [`docs/observability/loki-sample-submission.jpg`](./docs/observability/loki-sample-submission.jpg), 9 lines across `api`/`judge`/`checker`, `model=gemini-3.1-flash-lite`, `costUsd=0.0004175`), trace `7af3587a1b119b43e5d60108025ad7f9` (Tempo screenshot: [`docs/observability/tempo-trace-waterfall.jpg`](./docs/observability/tempo-trace-waterfall.jpg), 3 services, 15/15 spans including `checker.llm_call` 503 retry).
- **Log Hygiene:** no API keys, Bearer tokens, prompts, source code or student ids/emails in logs. Evidence: redaction tests [`apps/api/src/modules/observability/error-log-redaction.test.ts`](./apps/api/src/modules/observability/error-log-redaction.test.ts) and [`packages/telemetry/src/audit-log-hygiene.test.ts`](./packages/telemetry/src/audit-log-hygiene.test.ts); scanner [`scripts/audit-log-hygiene.mjs`](./scripts/audit-log-hygiene.mjs) (prints counts only, exit 1 on any hit). Audit result on the production logs after the load test: **4,731 lines scanned across `leetkob-api-1` (2,000), `leetkob-checker-1` (731), and `leetkob-judge` journald (2,000) — `RESULT: clean` (0 hits across all 9 categories)**.
- **Service Level Objective (SLO):**

  > 95% of submissions get a judge verdict within 60 seconds of being queued, measured as the age of the oldest job in the judge queue (`leetkob_queue_oldest_age_seconds{queue="judge"}`). The alert "SLO: judge oldest job age > 60s" fires when that age stays above 60 s for 1 minute.

  The alert guards the oldest waiting job; it is not a direct 95th percentile. The dashboard panel "Judge duration p50 / p95" covers the duration side.

- **Alert Rules** ([`alert-rules.yaml`](./infra/observability/grafana-cloud/alert-rules.yaml), imported by `import.sh`): `SLO: judge oldest job age > 60s` (watches the SLO), `Model errors high`, `Judge p95 > 60s`, `Unsure share high` (unsure findings above 30% of all findings over 30 min, at least 10 findings).
- **Fired Alert Evidence:** `SLO: judge oldest job age > 60s` fired on `2026-12-23` after stopping `leetkob-judge` and submitting 2 jobs: `Normal → Pending` (`12:10:20 UTC`, `102,769 ms`) → `Alerting (Firing)` (`12:11:20 UTC`, `162,771 ms`) → `Normal` (`12:27:20 UTC`, `0 ms`). Screenshot: [`docs/observability/slo-alert-state-history.jpg`](./docs/observability/slo-alert-state-history.jpg). Matching submission: `ea7c6758-c2b8-4a72-a780-73a63d4dafe9` (`queueWaitMs=793058`). Procedure to reproduce: [`infra/observability/grafana-cloud/README.md`](./infra/observability/grafana-cloud/README.md), section "Make the SLO alert fire on purpose".

---

## 4. Load Test: 80 Concurrent Submissions (Criterion 4)

- **Container & Source:** [`load/Dockerfile`](./load/Dockerfile), [`load/run-load-test.mjs`](./load/run-load-test.mjs), [`load/README.md`](./load/README.md)
- **Exact Re-Run Command (zero host mounts, network-only):**
  ```bash
  docker build -t leetkob-load load
  docker run --rm \
    -e BASE_URL=https://54-206-212-108.sslip.io \
    -e STUDENT_PASSWORD='<MARKING_SEED_PASSWORD_FROM_ACCESS_MD>' \
    -e TA_EMAIL=ta-load@leetkob.test \
    -e TA_PASSWORD='<MARKING_SEED_PASSWORD_FROM_ACCESS_MD>' \
    leetkob-load
  ```
- **Results, Saturation Analysis & Concurrency Change:** [`load/RESULT.md`](./load/RESULT.md) (two rounds on the production instance; all sandbox security controls stay enabled in both).

---

## 5. Incident Post-Mortem (Criterion 5)

- **Post-Mortem Report (7 sections, evidence-backed):** [`docs/postmortem/2026-12-01-gemini-503-eval-gate.md`](./docs/postmortem/2026-12-01-gemini-503-eval-gate.md)

---

## 6. AI-LOG & Measured Lab Cost (Criterion 6)

- **AI Assistance Log:** [`AI-LOG.md`](./AI-LOG.md)
- **Production Model:** `gemini-3.1-flash-lite` (Gemini API `v1beta`; no fallback model: transient errors 429/5xx are retried up to `LLM_TRANSIENT_RETRIES` (default 3) and a timed-out call up to `LLM_TIMEOUT_RETRIES` (default 1) with backoff; after that the finding is `unsure` for the TA)
- **Measured Cost of One Lab (from Load Test report & Prometheus metrics):** **`$0.016628` USD** for 80 AC submissions (`$0.000208`/submission, `gemini-3.1-flash-lite`, `0` provider errors, lab `041c5eb8-918e-4d6e-bf25-7774a691a996`, [`load/runs/round1.json`](./load/runs/round1.json)).
