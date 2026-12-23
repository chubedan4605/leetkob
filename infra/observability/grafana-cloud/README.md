# Grafana Cloud dashboard and SLO alerts (PA#5 criterion 3)

Files: `dashboard-leetkob-pa5.json`, `alert-rules.yaml`, `import.sh`. Telemetry setup is in `docs/observability.md`.

## Panels mapped to the rubric

| Rubric line                         | Dashboard row                                                                               |
| ----------------------------------- | ------------------------------------------------------------------------------------------- |
| Request rate and errors             | 1. rate by status class; 5xx and 4xx share                                                  |
| Queue depth, age of oldest job      | 2. depth per queue; oldest age per queue with a 60 s threshold line                         |
| Judge time                          | 3. judge duration p50/p95; jobs by verdict                                                  |
| Model calls (count, latency, error) | 4. calls per outcome; latency p50/p95; error + timeout share with a 20% line                |
| Share of unsure                     | 5. unsure findings / all findings, over `$__range` (stat) and as a rate                     |
| Model spend against the cap         | 6. spend and cap per `lab_id`; cumulative model cost                                        |
| Logs by one submissionId, one trace | 7. Loki panel driven by the `submissionId` textbox; text panel on how to jump via `traceId` |

## SLO (paste into PA5.md)

> 95% of submissions get a judge verdict within 60 seconds of being queued, measured as the age of the oldest job in the judge queue (`leetkob_queue_oldest_age_seconds{queue="judge"}`). The alert "SLO: judge oldest job age > 60s" fires when that age stays above 60 s for 1 minute.

The alert is a guard on the oldest waiting job, not a direct 95th percentile; the panel "Judge duration p95" and the optional alert "Judge p95 > 60s" cover the duration side.

Alert rules in `alert-rules.yaml` (group `leetkob-pa5-slo`, evaluated every 1 min): `SLO: judge oldest job age > 60s` (no data counts as alerting, because the queue gauges come only from `leetkob-api`), `Model errors high` (error + timeout share above 20%, at least 5 calls in 5 min), `Judge p95 > 60s`, and `Unsure share high` (unsure findings above 30% of all findings over 30 min, at least 10 findings, from `leetkob_findings_total{verdict}`).

## Assumed metric names (verify in one step)

Grafana Cloud rewrites OTLP names. Run `./import.sh list-metrics` (prints names matching `leetkob|http_server` from the label values API) and compare with this table. Rows marked "regex" are queried with `{__name__=~"..."}` because the unit `USD` handling is uncertain.

| Source (OTel name, unit)                      | Assumed Prometheus name                         | Labels used                               | Query form |
| --------------------------------------------- | ----------------------------------------------- | ----------------------------------------- | ---------- |
| `http.server.request.duration` (s, histogram) | `http_server_request_duration_seconds_count`    | `http_response_status_code`, `http_route` | exact      |
| `leetkob.queue.depth` (gauge)                 | `leetkob_queue_depth`                           | `queue`                                   | exact      |
| `leetkob.queue.oldest_age` (s, gauge)         | `leetkob_queue_oldest_age_seconds`              | `queue` (`judge`, `checker`, ...)         | exact      |
| `leetkob.judge.duration` (s, histogram)       | `leetkob_judge_duration_seconds_bucket`         | `verdict`                                 | exact      |
| `leetkob.judge.jobs` (counter)                | `leetkob_judge_jobs_total`                      | `verdict`                                 | exact      |
| `leetkob.model.calls` (counter)               | `leetkob_model_calls_total`                     | `outcome`, `gen_ai_request_model`         | exact      |
| `leetkob.model.latency` (s, histogram)        | `leetkob_model_latency_seconds_bucket`          | `outcome`                                 | exact      |
| `leetkob.findings` (counter)                  | `leetkob_findings_total`                        | `verdict`, `source`                       | exact      |
| `leetkob.lab.spend_usd` (USD, gauge)          | `leetkob_lab_spend_usd` or `..._USD`            | `lab_id`                                  | regex      |
| `leetkob.lab.cap_usd` (USD, gauge)            | `leetkob_lab_cap_usd` or `..._USD`              | `lab_id`                                  | regex      |
| `leetkob.model.cost` (USD, counter)           | `leetkob_model_cost_USD_total` (or `..._total`) | `gen_ai_request_model`                    | regex      |

Other assumptions: the checker `outcome` values are `ok`, `provider_error`, `timeout`, `invalid_schema`; the lab label is `lab_id` (underscore) in the code, shown as "labId" in the dashboard; the queue gauges and lab gauges are exported by `leetkob-api` only. If a name differs, edit the `expr` in the dashboard JSON and `alert-rules.yaml`. Not built because the code has no such metric: model token panel (`leetkob_model_tokens_total` exists but is not requested by the rubric), HTTP latency panel.

## Import

Needs `bash`, `curl`, `jq`, `python3` with PyYAML, and a service account token with Editor role (put it in the environment, never in a file in the repo).

```bash
export GRAFANA_URL=https://<stack>.grafana.net
export GRAFANA_TOKEN=<service account token>
./import.sh --dry-run        # prints the requests, needs no token and no network
./import.sh list-metrics     # compare with the table above
./import.sh                  # folder LeeTKOB, dashboard, alert rules; prints the dashboard URL
```

The script picks the Prometheus datasource named `grafanacloud-<stack>-prom` and the Loki datasource named `grafanacloud-<stack>-logs`, ignoring names that contain `-usage`, `-ml`, `-alert-state` or `-insights` (a Grafana Cloud stack also has usage, ml-metrics, alert-state-history and usage-insights datasources). It fails and lists the candidates when zero or more than one remain; set `PROM_UID` / `LOKI_UID` to choose explicitly. The token is passed to curl on stdin, not as an argument, so it does not show in `ps`. After creating the rules it reads each rule group back and writes it with `interval` 60 s through `PUT /api/v1/provisioning/folder/<uid>/rule-groups/<group>`, so the 1 m evaluation of `alert-rules.yaml` is explicit (not run against a live stack yet; `--dry-run` prints the requests). It sets them as defaults of the `DS_PROMETHEUS` and `DS_LOKI` dashboard variables, and replaces `${DS_PROMETHEUS_UID}` in `alert-rules.yaml` with the Prometheus uid while creating rules through `/api/v1/provisioning/alert-rules` (header `X-Disable-Provenance: true`, so they stay editable in the UI). Re-running updates the same uids.

To import by hand: Dashboards > New > Import (upload the JSON, pick the datasources in the variables), and for the alerts replace `${DS_PROMETHEUS_UID}` with the datasource uid (Connections > Data sources > the uid in the URL), then use file provisioning or Alerting > Alert rules > Import.

## Make the SLO alert fire on purpose (document only)

1. On the host: `sudo systemctl stop leetkob-judge`.
2. Submit 1-2 solutions through the web app or API; they stay in the judge queue and the oldest age grows. Note the submission ids.
3. After about 2 minutes the age is above 60 s for more than 1 minute and the rule goes Pending then Firing (the group evaluates every 1 min, so allow up to 3 min).
4. `sudo systemctl start leetkob-judge`; the queue drains and the alert resolves.
5. Take screenshots of the dashboard row 2 (age over the 60 s line) and of the alert history.

## Export alert history as evidence

- UI: Alerting > Alert rules > the rule > State history (or Alerting > History); screenshot with timestamps.
- API (read only):

  ```bash
  curl -sS -H "Authorization: Bearer $GRAFANA_TOKEN" \
    "$GRAFANA_URL/api/v1/rules/history?ruleUID=leetkob-slo-judge-oldest-age&limit=100" > slo-alert-history.json
  ```

  The history endpoint needs state history enabled on the stack; if it returns nothing, use the screenshots and the Loki "Alerting" notification log.

- Add the submission ids from step 2 and the log and trace screenshots for one of them to the evidence folder.
