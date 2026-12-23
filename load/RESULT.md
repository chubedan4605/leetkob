# Load test result: 80 concurrent students

Report of the load test of the production deployment. Every number below comes from the JSON report printed by
[`run-load-test.mjs`](./run-load-test.mjs) (field names in the second column) and from the Grafana Cloud dashboard
[`infra/observability/grafana-cloud/dashboard-leetkob-pa5.json`](../infra/observability/grafana-cloud/dashboard-leetkob-pa5.json).
Usage and pass criteria of the script: [`README.md`](./README.md).

## Setup

| Item                | Value                                                                                                                                                                               |
| ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Target              | https://54-206-212-108.sslip.io                                                                                                                                                     |
| Deployed commit     | `[[FILL: shortCommit and tag from /api/v1/version at the time of round 1]]`                                                                                                         |
| Instance            | EC2, 2 vCPU, 1.9 GiB RAM, 2 GiB swap                                                                                                                                                |
| Judge               | host systemd service `leetkob-judge`, `JUDGE_CONCURRENCY=[[FILL: JUDGE_CONCURRENCY from /etc/leetkob-judge.env on the server]]` in round 1; round 2 value in "Change after round 1" |
| Sandbox             | all isolation controls on in both rounds (`--network=none`, non-root, read-only rootfs, no swap, PID limit, stdout cap, source cap); none relaxed for the test                      |
| Model               | `gemini-3.1-flash-lite` (v1beta), production key                                                                                                                                    |
| Students            | 80 distinct accounts `loadstudent01..80@leetkob.test`, one submission each, same lab, all first sends within 10 s                                                                   |
| Run date and window | `[[FILL: UTC start and end of round 1 and round 2, from run.started_at and run.finished_at]]`                                                                                       |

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

Raw reports: `[[FILL: path of the committed JSON reports of round 1 and round 2]]`.

## Results

| Measure                            | Report field                                    | Round 1    | Round 2    |
| ---------------------------------- | ----------------------------------------------- | ---------- | ---------- |
| Result (PASS/FAIL)                 | `pass`, `fail_reasons`                          | `[[FILL]]` | `[[FILL]]` |
| Students logged in                 | `students.logged_in` / `students.requested`     | `[[FILL]]` | `[[FILL]]` |
| Sent                               | `sent`                                          | `[[FILL]]` | `[[FILL]]` |
| Accepted (2xx + id)                | `accepted`                                      | `[[FILL]]` | `[[FILL]]` |
| Failed                             | `failed.total`, `failed.by_status`              | `[[FILL]]` | `[[FILL]]` |
| Created twice (duplicates)         | `duplicates.duplicate_submissions`              | `[[FILL]]` | `[[FILL]]` |
| Reached final judge result         | `reached_final_result`                          | `[[FILL]]` | `[[FILL]]` |
| Verdicts                           | `verdicts`                                      | `[[FILL]]` | `[[FILL]]` |
| Submit to result p50 (ms)          | `submit_to_result.client_observed.p50_ms`       | `[[FILL]]` | `[[FILL]]` |
| Submit to result p95 (ms)          | `submit_to_result.client_observed.p95_ms`       | `[[FILL]]` | `[[FILL]]` |
| Submit to result max (ms)          | `submit_to_result.client_observed.max_ms`       | `[[FILL]]` | `[[FILL]]` |
| Queue drain, judge (ms)            | `queue_drain_ms.judge`                          | `[[FILL]]` | `[[FILL]]` |
| Queue drain, checker (ms)          | `queue_drain_ms.checker`                        | `[[FILL]]` | `[[FILL]]` |
| Reached the model                  | `model.submissions_reached_model`               | `[[FILL]]` | `[[FILL]]` |
| Model cost (USD)                   | `model.cost_usd`                                | `[[FILL]]` | `[[FILL]]` |
| Retries by status                  | `retries_by_status`                             | `[[FILL]]` | `[[FILL]]` |
| 5xx seen                           | `server_errors`                                 | `[[FILL]]` | `[[FILL]]` |
| Transient poll errors              | `poll_errors.total`                             | `[[FILL]]` | `[[FILL]]` |
| Send spread (ms)                   | `send_spread_ms`                                | `[[FILL]]` | `[[FILL]]` |
| SLO: share of verdicts within 60 s | derived from `submit_to_result.client_observed` | `[[FILL]]` | `[[FILL]]` |

## Dashboard during the run

![dashboard](assets/[[FILL: file name of the dashboard screenshot covering the round 1 window]])

![dashboard after the change](assets/[[FILL: file name of the dashboard screenshot covering the round 2 window]])

Alert history for the same window: `[[FILL: state-history screenshot path or "no alert fired" with the evidence that the rule was evaluating]]`.

## What saturated first

`[[FILL: the first resource or queue that saturated in round 1 (CPU, memory, judge concurrency, model rate limit, queue age), with the dashboard row and the numbers that show it]]`

## Change after round 1

`[[FILL: the one change made after round 1 (setting, old value, new value, commit or deploy that applied it) and why the round 1 evidence points to it]]`

Round 2 result against round 1: `[[FILL: before/after numbers for the measure that the change targeted]]`.

## Rerun

Graders can run the same command above against the production URL within the 15 minutes the script is bounded to
(`TIMEOUT_SECONDS` plus at most 45 s for the final report reads). It uses the 80 `loadstudent01..80` accounts and the
load TA of class `CS101-LOAD`; the credentials are in `ACCESS.md`. A rerun creates a new lab and 80 new submissions,
so its model cost adds to the figure above.
