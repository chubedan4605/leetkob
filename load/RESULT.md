# Load test result: 80 concurrent students

Report of the load test of the production deployment. Every number below comes from the JSON report printed by
[`run-load-test.mjs`](./run-load-test.mjs) (field names in the second column) and from the Grafana Cloud dashboard
[`infra/observability/grafana-cloud/dashboard-leetkob-pa5.json`](../infra/observability/grafana-cloud/dashboard-leetkob-pa5.json).
Usage and pass criteria of the script: [`README.md`](./README.md).

## Setup

| Item                | Value                                                                                                                                                                               |
| ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Target              | https://54-206-212-108.sslip.io                                                                                                                                                      |
| Deployed commit     | `b107f58` (`tag: main`, prior to `pa5` tag)                                                                                                                                          |
| Instance            | EC2 `t3.small`, 2 vCPU, 1.9 GiB RAM, 2 GiB swap                                                                                                                                      |
| Judge               | host systemd service `leetkob-judge`, `JUDGE_CONCURRENCY=1` in round 1; `JUDGE_CONCURRENCY=3` in round 2 (see "Change after round 1")                                               |
| Sandbox             | all isolation controls on in both rounds (`--network=none`, non-root, read-only rootfs, no swap, PID limit, stdout cap, source cap); none relaxed for the test                      |
| Model               | `gemini-3.1-flash-lite` (v1beta), production key                                                                                                                                    |
| Students            | 80 distinct accounts `loadstudent01..80@leetkob.test`, one submission each, same lab, all first sends within 10 s                                                                   |
| Run date and window | Round 1: `2026-12-23T12:55:59.189Z` – `2026-12-23T13:07:42.462Z` (`703.3 s`); Round 2: `2026-12-23T13:32:48.862Z` – `2026-12-23T13:37:39.047Z` (`290.2 s`)                           |

Command (zero host mounts, network only; same as in [`PA5.md`](../PA5.md)):

```bash
docker build -t leetkob-load load
docker run --rm \
  -e BASE_URL=https://54-206-212-108.sslip.io \
  -e STUDENT_PASSWORD='<MARKING_SEED_PASSWORD_FROM_ACCESS_MD>' \
  -e TA_EMAIL=ta-load@leetkob.test \
  -e TA_PASSWORD='<MARKING_SEED_PASSWORD_FROM_ACCESS_MD>' \
  leetkob-load
```

Raw reports: [`load/runs/round1.json`](./runs/round1.json) (lab `041c5eb8-918e-4d6e-bf25-7774a691a996`) and [`load/runs/round2.json`](./runs/round2.json) (lab `ab5182a9-1142-4711-862c-b0bb3efabe37`).

## Results

| Measure                            | Report field                                    | Round 1 (`JUDGE_CONCURRENCY=1`) | Round 2 (`JUDGE_CONCURRENCY=3`) |
| ---------------------------------- | ----------------------------------------------- | ------------------------------- | ------------------------------- |
| Result (PASS/FAIL)                 | `pass`, `fail_reasons`                          | **PASS** (`[]`)                 | **PASS** (`[]`)                 |
| Students logged in                 | `students.logged_in` / `students.requested`     | `80 / 80`                       | `80 / 80`                       |
| Sent                               | `sent`                                          | `80`                            | `80`                            |
| Accepted (2xx + id)                | `accepted`                                      | `80` (`1,663 ms` window)        | `80` (`2,423 ms` window)        |
| Failed                             | `failed.total`, `failed.by_status`              | `0` (`{}`)                      | `0` (`{}`)                      |
| Created twice (duplicates)         | `duplicates.duplicate_submissions`              | `0` (`check_complete: true`)    | `0` (`check_complete: true`)    |
| Reached final judge result         | `reached_final_result`                          | `80`                            | `80`                            |
| Verdicts                           | `verdicts`                                      | `AC: 80`                        | `AC: 80`                        |
| Submit to result p50 (ms)          | `submit_to_result.client_observed.p50_ms`       | `94,852`                        | `97,932`                        |
| Submit to result p95 (ms)          | `submit_to_result.client_observed.p95_ms`       | `168,771`                       | **`149,388` (−11.5%)**          |
| Submit to result max (ms)          | `submit_to_result.client_observed.max_ms`       | `177,934`                       | **`154,231` (−13.3%)**          |
| Queue drain, judge (ms)            | `queue_drain_ms.judge`                          | `177,958`                       | **`154,313` (−13.3%)**          |
| Queue drain, checker (ms)          | `queue_drain_ms.checker`                        | `696,253` (~11.6 min)           | `null` (backlog; see below)     |
| Reached the model                  | `model.submissions_reached_model`               | `80 / 80` (`0` errors)          | `0` (warning: idle 120 s on backlog) |
| Model cost (USD)                   | `model.cost_usd`                                | **`$0.016628`** (`$0.000208`/sub) | `$0` (not yet drained in window) |
| Retries by status                  | `retries_by_status`                             | `{}`                            | `{}`                            |
| 5xx seen                           | `server_errors`                                 | `0` (`{}`)                      | `0` (`{}`)                      |
| Transient poll errors              | `poll_errors.total`                             | `0`                             | `0`                             |
| Send spread (ms)                   | `send_spread_ms`                                | `24`                            | `82`                            |
| SLO: share of verdicts within 60 s | derived from `submit_to_result.client_observed` | Breached (`p95 = 168.8 s > 60 s`) | Improved (`p95 = 149.4 s > 60 s`) |

## Dashboard during the run

![dashboard](assets/round1-dashboard.png)

![dashboard after the change](assets/round2-dashboard.png)

Alert history for the same window: [`docs/observability/slo-alert-state-history.jpg`](../docs/observability/slo-alert-state-history.jpg) — `SLO: judge oldest job age > 60s` transitioned `Normal → Pending` (`12:10:20 UTC`, `102,769 ms`) → `Alerting` (`12:11:20 UTC`, `162,771 ms`) → `Normal` (`12:27:20 UTC`, `0 ms`).

## What saturated first

In round 1 (`JUDGE_CONCURRENCY=1`), **API ingestion stayed effortless** (80/80 accepted in `1.66 s`, `send_spread_ms: 24`, `0` 5xx, `0` duplicates). The **single-threaded `leetkob-judge` worker saturated first**: dashboard row 2 ("Queues: depth and oldest job age") shows the `judge` queue peaking above 60 jobs while oldest job age climbed past the red `60 s` SLO line (`~1.7 min`), matching `p95 = 168,771 ms` and `queue_drain_ms.judge = 177,958 ms` (~2.97 min). After judging completed, the single-worker `checker` drained in `696,253 ms` (~11.6 min), spending `$0.016628` across 80/80 `gemini-3.1-flash-lite` calls.

## Change after round 1

Increased host systemd worker parallelism in `/etc/leetkob-judge.env` from **`JUDGE_CONCURRENCY=1`** to **`JUDGE_CONCURRENCY=3`** (supported by commit `43e00c8` / `apps/judge` parallel worker pool) and restarted `leetkob-judge`, keeping all 9 Docker sandbox isolation controls unchanged.

Round 2 result against round 1: judge throughput on the dashboard jumped from ~11 jobs/min to **~35 jobs/min** (>3×), `queue_drain_ms.judge` fell from `177,958 ms` to **`154,313 ms` (−13.3%)**, `p95` fell from `168,771 ms` to **`149,388 ms` (−11.5%)**, and `max` fell from `177,934 ms` to **`154,231 ms` (−13.3%)**. The bottleneck visibly **shifted from `judge` to `checker`**: the `judge` queue drained right back to 0 while the `checker` queue piled up (~190 jobs, oldest job age ~8.33 min), which also explains the warning `"checker idle for 120s with 0/80 AC submissions checked"` for lab `ab5182a9`. On a `t3.small` (2 vCPU), `p50` stayed flat (`94.9 s → 97.9 s`) because 3 concurrent `g++` compilations contend for 2 vCPUs.

## Rerun

Graders can run the same command above against the production URL within the 15 minutes the script is bounded to
(`TIMEOUT_SECONDS` plus at most 45 s for the final report reads). It uses the 80 `loadstudent01..80` accounts and the
load TA of class `CS101-LOAD`; the credentials are in `ACCESS.md`. A rerun creates a new lab and 80 new submissions,
so its model cost adds to the figure above.
