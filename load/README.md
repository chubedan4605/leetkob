# Load test: 80 students, one submission each

`run-load-test.mjs` logs in 80 distinct student accounts, then every student submits once to the same
lab (all 80 first attempts leave at the same moment, well inside 10 s), then waits for every judge result
and the checker findings. Node 22, no dependencies, no mounts needed.

## Run (exact commands)

```sh
docker build -t leetkob-load load
docker run --rm \
  -e BASE_URL=https://<api-host> \
  -e STUDENT_PASSWORD='<password of loadstudent01..80>' \
  -e TA_EMAIL=ta-load@leetkob.test \
  -e TA_PASSWORD='<TA password>' \
  leetkob-load
```

Exit code 0 only if all of these hold (each failing one is listed in `fail_reasons`):

- 80/80 reached a final judge result;
- no submission was created twice, and the post-run duplicate check completed for every student (an unreadable
  list fails the run);
- no 5xx was seen at any time, first try or retry, any endpoint (a 429 retried into one submission is fine);
- all first sends left within 10 s (`send_spread_ms <= 10000`);
- the run was not interrupted and did not time out.

On `SIGTERM`/`SIGINT` (`docker stop`, Ctrl-C) the script stops issuing work, prints the partial report (same JSON
shape, `"interrupted": true`, `pass: false`) and exits 143/130. Every retry/backoff sleep is clamped to the time
left, so the run ends by `TIMEOUT_SECONDS` plus at most 45 s for the final report reads (duplicate check, lab
spend), 825 s in total with the default, under the graders' 15 minutes. The JSON report goes to stdout; progress and a table go to stderr. Add `-e REPORT_FILE=/tmp/r.json`
to also write the report inside the container.

## Inputs (env vars, or `--kebab-case=value` flags)

| Name                     | Default                         | Meaning                                                                      |
| ------------------------ | ------------------------------- | ---------------------------------------------------------------------------- |
| `BASE_URL`               | required                        | API origin, no trailing path                                                 |
| `STUDENT_PASSWORD`       | required                        | shared password of the load accounts                                         |
| `TA_EMAIL`/`TA_PASSWORD` | required unless `LAB_ID` is set | TA of class `CS101-LOAD`; creates the lab, reads review queue and lab spend  |
| `LAB_ID`                 | none                            | use an existing lab instead of creating one (TA still needed for model/cost) |
| `STUDENT_EMAIL_PATTERN`  | `loadstudent%02d@leetkob.test`  | `%02d` is replaced by 1..N                                                   |
| `STUDENT_COUNT`          | 80                              |                                                                              |
| `CLASS_CODE`             | `CS101-LOAD`                    | class the created lab belongs to                                             |
| `SOURCE`                 | A+B C++ program                 | file path or inline C++ source                                               |
| `LAB_WINDOW_SECONDS`     | 240                             | deadline of the created lab, counted from creation                           |
| `LAB_MAX_COST_USD`       | 1                               | spend cap of the created lab                                                 |
| `TIMEOUT_SECONDS`        | 780                             | no new work after this; final reads get +45 s (graders stop at 15 min)       |
| `LOGIN_CONCURRENCY`      | 8                               | parallel logins                                                              |
| `POLL_INTERVAL_MS`       | 1500                            | submission status polling                                                    |
| `CHECKER_IDLE_SECONDS`   | 120                             | stop waiting for findings after this long with no new one                    |
| `REPORT_FILE`            | none                            | also write the JSON report here                                              |

The created lab has 3 test cases, one hard rule (``Do not use `goto` ``) and one semantic constraint, so
accepted submissions are sent to the model.

## What the report means

- `sent`: students that logged in and posted. `accepted`: 2xx with a submission id.
- 429/502/503/504 and network errors are retried with the same `Idempotency-Key` (honouring `Retry-After`),
  so a retry ends in one submission. `retries_by_status` counts them. Any other refusal (for example 409) is
  final and appears under `failed.by_status`: that submission is lost.
- `server_errors`: every 5xx response seen (`total`, `by_status`, `by_phase`: login, lab, snapshot, submit, poll,
  duplicate_check, checker), including ones a retry later recovered from. Any value above 0 fails the run.
- `poll_errors`: non-200 answers while polling for a result. They are transient: polling continues with backoff
  until the deadline.
- `send_spread_ms`: latest minus earliest first send over all students; above 10000 fails the run.
  A submission with no final result at the deadline (or interrupt) is counted under
  `failed.by_status.no_final_result_by_deadline`.
- `duplicates`: students with more than one new submission in the lab, from each student's own
  `GET /api/v1/labs/:id/submissions` (compared with a snapshot taken before the burst). `unverified_students` and
  `check_complete` say whether every list could be read.
- `submit_to_result`: p50/p95/max in ms. `client_observed` is first send attempt to the poll that first sees a
  final verdict (resolution is the poll interval); `server_side_received_to_judged` is `judgedAt - receivedAt`.
  Percentiles are nearest-rank.
- `queue_drain_ms.judge`: first send to the last final judge result. `.checker`: first send to the last new
  finding seen in the review queue.
- `model`: submissions with an LLM finding where the model was really called (not `MODEL_OFF`,
  `COST_BUDGET_EXCEEDED` or `PROVIDER_ERROR`), `submissions_provider_error` (checker crashed, model not reached),
  and `cost_usd`.

## Known limits

- The API exposes no per-submission cost. Cost is the change of `lab.spentCostUsd` (`GET /api/v1/labs/:id`, TA)
  during the run; it is exact only when the lab is fresh (script-created) and nobody else submits to it.
- Findings are only readable through the TA review queue, whose read triggers the server's 10% pass sampling.
  Do not use a lab whose review queue matters for something else.
- Only AC submissions go to the checker, so `reached the model` equals the AC count when the model works.
