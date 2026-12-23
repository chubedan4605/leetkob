# Observability (PA#5 criterion 3)

One submission id finds every log line and one trace, from the HTTP request to the stored findings.
Telemetry goes to Grafana Cloud (stack `https://cordialtortilla1354.grafana.net`) over OTLP/HTTP (protobuf on the Node side, `http/protobuf` on the checker). Logs land in Loki, metrics in Mimir (Prometheus), traces in Tempo. Logs also always go to stdout as JSON.

The dashboard, the alert rules and the import script are in [`infra/observability/grafana-cloud/`](../infra/observability/grafana-cloud/README.md) (`dashboard-leetkob-pa5.json`, `alert-rules.yaml`, `import.sh`).

## What each service emits

| Service           | Where it runs             | Logs (stdout JSON + OTLP)      | Traces                                                                                     | Metrics                                                                                  |
| ----------------- | ------------------------- | ------------------------------ | ------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------- |
| `leetkob-api`     | docker (`api`)            | Fastify/pino + consumer logger | HTTP server span, `judge.enqueue`, `verdict.store`, `checker.enqueue`, `findings.store`    | request duration by route+status, queue depth/oldest age, findings by verdict, lab spend |
| `leetkob-judge`   | host, systemd `worker.js` | JSON logger (`apps/judge`)     | `judge.job` > `judge.compile`, `judge.test` (one per case), `judge.result_enqueue`         | judge duration histogram, jobs by verdict                                                |
| `leetkob-checker` | docker (`checker`)        | JSON formatter on `logging`    | `checker.job` > `checker.sanitize`, `checker.hard_rules`, `checker.llm_call` (per attempt) | model calls by outcome, latency, tokens, cost, job duration                              |

Log line fields: `level`, `time` (ISO 8601 UTC), `service`, `msg`, plus `submissionId`, `labId`, `jobId`,
`traceId`, `spanId` when known. The trace id is the same in all three services because the W3C `traceparent`
travels in the queue payloads (`JudgeJobPayload.traceparent` -> `JudgeResultPayload.traceparent` ->
`CheckerJobPayload.traceparent` -> `CheckerResultPayload.traceparent`). `enqueuedAt` gives queue wait and age.

`checker.llm_call` attributes: `gen_ai.system=gemini`, `gen_ai.request.model`, `gen_ai.usage.input_tokens`,
`gen_ai.usage.output_tokens`, `gen_ai.response.id`, `leetkob.cost_usd`, `leetkob.outcome`
(`ok|timeout|provider_error|invalid_schema`), `leetkob.latency_ms`.

## Environment variables

Standard OpenTelemetry variables; nothing is exported while `OTEL_EXPORTER_OTLP_ENDPOINT` is empty.

| Variable                      | Value                                                                             |
| ----------------------------- | --------------------------------------------------------------------------------- |
| `OTEL_EXPORTER_OTLP_ENDPOINT` | Grafana Cloud OTLP gateway URL (`https://otlp-gateway-<region>.grafana.net/otlp`) |
| `OTEL_EXPORTER_OTLP_HEADERS`  | `Authorization=Basic <base64 instanceId:token>` (secret)                          |
| `OTEL_EXPORTER_OTLP_PROTOCOL` | `http/protobuf`                                                                   |
| `OTEL_SERVICE_NAME`           | `leetkob-api`, `leetkob-judge` or `leetkob-checker`                               |
| `OTEL_RESOURCE_ATTRIBUTES`    | e.g. `deployment.environment=production`                                          |
| `LOG_LEVEL`                   | `debug`/`info`/`warn`/`error` (default `info`)                                    |

Where they go:

- `api`, `checker`: `.env` next to `infra/docker-compose.yml` (compose passes them; see `.env.example`).
- Host judge: add to `/etc/leetkob-judge.env` (the systemd `EnvironmentFile`), then `systemctl restart leetkob-judge`:

  ```
  OTEL_EXPORTER_OTLP_ENDPOINT=https://otlp-gateway-<region>.grafana.net/otlp
  OTEL_EXPORTER_OTLP_HEADERS=Authorization=Basic <base64>
  OTEL_EXPORTER_OTLP_PROTOCOL=http/protobuf
  OTEL_SERVICE_NAME=leetkob-judge
  OTEL_RESOURCE_ATTRIBUTES=deployment.environment=production
  ```

  The judge process reaches the internet only for this export. The headers stay in the judge process:
  `buildSafeDockerClientEnv` passes only `PATH`/`HOME`/temp variables to `docker`, and `docker run` gets
  explicit `--env=PATH=...` only, so **sandbox containers never receive `OTEL_*`** (tested in
  `apps/judge/src/telemetry.test.ts`). Never add them to the sandbox image, `docker run` arguments or the web app.

- The `judge` compose profile `isolate-container` sits on an internal network without egress, so it gets no OTEL variables.

## Finding a submission in Grafana Cloud

1. Note the submission id (from the API response, `submissionId`).
2. **Logs** (Explore > Loki): `{service_name=~"leetkob-.*"} | json | submissionId="<id>"`
   (or filter on the structured-metadata field `submissionId`). Lines from api, judge and checker all match.
3. **Trace** (Explore > Tempo, TraceQL): `{ span.submissionId = "<id>" }`. Open the trace: it runs
   `POST /api/v1/labs/:labId/submissions` > `judge.enqueue` > `judge.job` (compile, tests, result_enqueue)
   > `verdict.store` > `checker.enqueue` > `checker.job` (sanitize, hard_rules, `checker.llm_call`) > `findings.store`.
   > Each span shows its duration; the model span shows model, tokens and cost.
   > From a log line, the `traceId` field links to the same trace.

## Dashboard panels (Prometheus/Mimir names)

The imported dashboard `infra/observability/grafana-cloud/dashboard-leetkob-pa5.json` queries these names. Grafana Cloud rewrites OTLP names, so `import.sh list-metrics` prints the names the stack actually holds; compare them before relying on a panel (the README of that folder lists the assumed names).

| Panel                         | Query idea                                                                                                                                                                  |
| ----------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Request rate, errors          | `sum by (http_route) (rate(http_server_request_duration_seconds_count[5m]))`, filter `http_response_status_code=~"5.."`                                                     |
| Queue depth                   | `leetkob_queue_depth` by `queue` (`judge`, `checker`, ...)                                                                                                                  |
| Oldest job age                | `leetkob_queue_oldest_age_seconds` by `queue`                                                                                                                               |
| Judge time                    | `histogram_quantile(0.95, sum by (le) (rate(leetkob_judge_duration_seconds_bucket[5m])))`                                                                                   |
| Model calls, errors, timeouts | `sum by (outcome) (rate(leetkob_model_calls_total[5m]))`                                                                                                                    |
| Model latency                 | `histogram_quantile(0.95, sum by (le) (rate(leetkob_model_latency_seconds_bucket[5m])))`                                                                                    |
| Share of unsure               | `sum(increase(leetkob_findings_total{verdict="unsure"}[1h])) / sum(increase(leetkob_findings_total[1h]))`                                                                   |
| Model spend vs cap            | `leetkob_lab_spend_usd` and `leetkob_lab_cap_usd` by `lab_id`; cumulative cost: `leetkob_model_cost_USD_total`; tokens (not on the dashboard): `leetkob_model_tokens_total` |

`leetkob.lab.spend_usd` is filled when the API stores a checker result, so a lab appears after its first checked
submission following an API restart.

## Alerts

`infra/observability/grafana-cloud/alert-rules.yaml` defines `SLO: judge oldest job age > 60s`, `Model errors high` and `Judge p95 > 60s`. How to import them and how to make the SLO alert fire on purpose: the README in the same folder.

## Never logged

API keys (`AIza...`, `sk-...`), `Bearer`/`Basic` tokens, `key=`/`password=` values, URLs with credentials, JWTs,
prompts (`<student_code>` blocks), source code, statements, student ids/emails, `Authorization`/`Cookie`
headers and OTLP headers. What is guaranteed for personal data: student-id-shaped tokens (8 digits, intake 17-29,
the pattern `scripts/audit-log-hygiene.mjs` checks) are masked in every free-text string, and fields named
`studentId`, `studentName`, `fullName`, `email`, `mssv` are masked by key. Names written inside free text cannot be
detected generically, so they are kept out by construction instead: prompts, source code and user profile fields
are never passed to a logger, span or exception message. Three layers: (1) code never passes prompts or code to a logger or span;
(2) key-based masking (`sourceCode`, `prompt`, `authorization`, `password`, `token`, `studentId`, ...) plus
pino `redact` paths; (3) pattern masking of every message, field and exception text
(`packages/telemetry/src/redact.ts`, `apps/checker/leetkob_checker/redact.py`). Exception messages are redacted
before they reach a span or a log.

## Hygiene audit

Scans log files (or stdin) for key patterns, Bearer/Basic tokens, `key=`, `password=`, credentialed URLs, prompt
markers and student-id patterns. Prints counts and line numbers only (never the match); exit code 1 on any hit.

```bash
node scripts/audit-log-hygiene.mjs api.log judge.log checker.log
docker compose -f infra/docker-compose.yml logs --no-color api checker | node scripts/audit-log-hygiene.mjs
journalctl -u leetkob-judge --no-pager | node scripts/audit-log-hygiene.mjs
```

The `student-id` check is a heuristic (8 digits starting 17-29); a hit on an unrelated number needs a look, not a waiver.
