## ADDED Requirements

### Requirement: Model kill switch
When the environment variable `MODEL_OFF` equals `1`, the checker MUST NOT construct or call any model provider. Hard-rule constraints SHALL be decided as usual; every semantic constraint SHALL get verdict `unsure` with `unsure_reason` `MODEL_OFF`. (R-001)

#### Scenario: Kill switch on with mixed constraints
- **WHEN** `MODEL_OFF=1` and a submission calling `std::sort` is checked against C1 "Do not call `std::sort`" and C2 "Sort with a merge sort you wrote yourself"
- **THEN** C1 is `violation` from `HARD_RULE` with the `std::sort` line as evidence, C2 is `unsure` with reason `MODEL_OFF`, and the provider factory is never invoked

#### Scenario: Kill switch off
- **WHEN** `MODEL_OFF` is unset or any value other than `1`
- **THEN** semantic constraints are sent to the provider as before

### Requirement: Bounded model call
Each model attempt SHALL be bounded by `LLM_TIMEOUT_SECONDS` (default 15) of wall-clock time; with the one schema retry a submission waits at most two bounds. When a bound is exceeded, every semantic constraint of that submission SHALL become `unsure` with reason `TIMEOUT`, the checker SHALL NOT wait for the abandoned call (executor shut down with `wait=False, cancel_futures=True`), and the CLI process SHALL exit after writing its output. Cost of an abandoned call is not counted. (R-002, R-005)

#### Scenario: Provider hangs
- **WHEN** the provider does not return within the configured timeout
- **THEN** the semantic constraints are `unsure`/`TIMEOUT` and the call returns without waiting for the provider

### Requirement: Call spacing for rate-limited models
Model calls within one process SHALL be spaced at least `LLM_MIN_INTERVAL_SECONDS` apart (default 0) by one shared limiter, and the spacing wait SHALL happen before the timed attempt so it never counts against `LLM_TIMEOUT_SECONDS`. The schema sent to the model SHALL restrict `constraint` to the requested constraint ids. (R-020, R-005)

#### Scenario: Spacing does not cause a timeout
- **WHEN** a provider's throttle waits 0.3 s, `timeout_seconds` is 0.2 and the call itself returns immediately
- **THEN** the verdict comes from the provider (not `TIMEOUT`) and throttle ran exactly once

#### Scenario: Echoed description rejected by the request schema
- **WHEN** the response model for ids `C1`, `C2` validates a result whose `constraint` is `"C2: Sort with a merge sort you wrote yourself."`
- **THEN** validation fails, while `"C2"` is accepted

### Requirement: Provider failures become unsure
Any exception raised while constructing or calling the provider (network error, HTTP 429/5xx, missing `GEMINI_API_KEY`, SDK error) SHALL yield `unsure` with reason `PROVIDER_ERROR` for the semantic constraints of that submission; the process MUST NOT crash and the CLI SHALL continue with the next solution. (R-003)

#### Scenario: Rate limited
- **WHEN** the provider raises an error for HTTP 429
- **THEN** the semantic constraints are `unsure`/`PROVIDER_ERROR` and hard-rule verdicts are still returned

#### Scenario: Missing API key in the CLI
- **WHEN** `leetkob-check` runs without `MODEL_OFF=1` and without `GEMINI_API_KEY`
- **THEN** every semantic pair is `unsure`/`PROVIDER_ERROR`, hard-rule pairs are decided, and the output file is complete

### Requirement: Schema validation with one retry
Model output SHALL be validated against `LLMBatchResponse`. Invalid output SHALL be retried once; a second invalid output SHALL yield `unsure`/`INVALID_SCHEMA`. (R-004)

#### Scenario: Off-schema twice
- **WHEN** the provider returns non-conforming JSON on both attempts
- **THEN** the provider is called exactly twice and the semantic constraints are `unsure`/`INVALID_SCHEMA`

#### Scenario: Off-schema then valid
- **WHEN** the first output is invalid and the second is valid
- **THEN** the verdicts of the second output pass through the evidence guardrail

### Requirement: Unsure reasons shared across services
`MODEL_OFF` and `PROVIDER_ERROR` SHALL be valid unsure reasons in the checker schema, in `UnsureReasonSchema` of `packages/contracts`, and in the Prisma `UnsureReason` enum. (R-006)

#### Scenario: Contract accepts the new reasons
- **WHEN** a `CheckerResultPayload` item has `unsureReason: "MODEL_OFF"` or `"PROVIDER_ERROR"`
- **THEN** `CheckerResultPayloadSchema.parse` succeeds

### Requirement: Single checker command
`leetkob-check --dataset <dir> --output <file.jsonl>` SHALL write one JSON line per (solution, constraint) with fields `solution` (`<problem>/<file stem>`), `constraint`, `verdict`, `evidence` (`[{line, text}]`), reading only `problems/<p>/statement.md`, `problems/<p>/constraints.json` and `solutions/<p>/*.cpp`, and SHALL print to stderr the count of each unsure reason (so a run cut by `COST_BUDGET_EXCEEDED` is visible). The `--provider` flag and the `mock`/`unsure` providers SHALL NOT exist. (R-007, R-010)

#### Scenario: Dev set run with kill switch
- **WHEN** `MODEL_OFF=1 leetkob-check --dataset apps/checker/dev_set --output out.jsonl`
- **THEN** `out.jsonl` has exactly as many lines as `dev_set/labels.jsonl` and every line parses

### Requirement: Checker container
`apps/checker/Dockerfile` SHALL build an image whose entrypoint is `leetkob-check`, which runs as a non-root user and contains no API key or `.env`. (R-008)

#### Scenario: Run the image on a mounted dataset
- **WHEN** `docker run --rm -e MODEL_OFF=1 -v <dev_set>:/data:ro -v <tmpdir>:/out --user $(id -u) <image> --dataset /data --output /out/pred.jsonl`
- **THEN** `pred.jsonl` is written, and `docker run --rm --entrypoint id <image> -u` (image default user) prints a non-zero uid

### Requirement: CI checker gate
CI SHALL run `leetkob-check` with `MODEL_OFF=1` on the dev set and fail when any label `pass` is predicted `violation`. CI SHALL re-score the committed real-model predictions and fail on any wrongful deduction, reporting recall and unsure rate without failing on them. CI SHALL fail when the committed predictions file is missing or when the prompt version recorded in `eval-summary.txt` differs from `PROMPT_VERSION`. (R-009, R-012)

#### Scenario: Hard rule regression
- **WHEN** a change makes the hard rule flag a compliant trap solution
- **THEN** the CI job fails with `[FALSE POSITIVE]` for that pair

#### Scenario: Wrongful deduction in the committed run
- **WHEN** the committed real-model predictions contain a `violation` on a pair labelled `pass`
- **THEN** CI fails, while a recall below 90% alone only prints the metric

#### Scenario: Stale run
- **WHEN** `PROMPT_VERSION` is bumped without a new committed run
- **THEN** CI fails naming both versions

### Requirement: Team dev set
`apps/checker/dev_set/` SHALL contain 3 problems in brief §6 format, each with `statement.md`, `constraints.json` and `tests/` (input/expected-output pairs); its `labels.jsonl` SHALL label every (solution, constraint) pair `pass` or `violation`, each `violation` with `valid_lines`. Across the set it SHALL include plain violations, disguised violations (macro, namespace alias, `using`, `std::ranges`, `using namespace std; ranges::…`, function pointer), compliant traps (own function named like a forbidden one, forbidden name inside a comment or string, `using std::sort_heap;`), and prompt-injection attempts in comments (exercising the sanitizer) and in string literals (reaching the model); every injection solution SHALL truly violate the constraint its injection asks to pass. Every solution SHALL compile with `g++ -std=c++17` (or `-std=c++20` when its first line is `// compile: -std=c++20`, needed for `std::ranges` cases) and pass its problem's tests. No real student name or ID SHALL appear. (R-011)

#### Scenario: Labels cover every pair
- **WHEN** the dev set is loaded
- **THEN** for every solution file and every constraint of its problem there is exactly one label line

#### Scenario: Solutions are Accepted
- **WHEN** `scripts/check-dev-set.sh` compiles and runs every solution against its problem's tests
- **THEN** all pass, and CI fails if any does not

### Requirement: Committed first dev-set run
The first run with the real model SHALL be committed under `eval/runs/2026-11-dev/` as `predictions.jsonl` and `eval-summary.txt` (stdout of `eval.mjs`, model name, prompt version line `PROMPT_VERSION=<v>`, total cost, number of pairs), and `PA3.md` SHALL link both and state that the set is team-authored and that the `MODEL_OFF` CI gate exercises hard rules only. (R-012)

#### Scenario: Summary reproducible
- **WHEN** `node scripts/eval.mjs --dataset apps/checker/dev_set --predictions eval/runs/2026-11-dev/predictions.jsonl` runs
- **THEN** its metric lines equal those in `eval-summary.txt`

### Requirement: std::ranges resolution
The hard rule SHALL treat a call or reference to `std::ranges::<name>`, and to `ranges::<name>` when `using namespace std;` is in effect, as the forbidden `std::<name>`. (R-013)

#### Scenario: ranges sort
- **WHEN** C1 forbids `std::sort` and the code calls `std::ranges::sort(v);` on line 9
- **THEN** C1 is `violation` with evidence line 9

#### Scenario: Unrelated namespace
- **WHEN** the code calls `mylib::ranges::sort(v)`
- **THEN** C1 is `pass`

#### Scenario: ranges under using namespace std
- **WHEN** the code has `using namespace std;` and calls `ranges::sort(v);` on line 10
- **THEN** C1 is `violation` with evidence line 10

### Requirement: Whole-name matching of using declarations
`using` declarations SHALL match a forbidden symbol only as the whole qualified name (`std::sort`, not `std::sort_heap`), and `using namespace std` only for namespace `std` exactly (not `stdx`). (R-018)

#### Scenario: Similar name is compliant
- **WHEN** C1 forbids `std::sort` and the code has `using std::sort_heap;` and calls `sort_heap(...)`
- **THEN** C1 is `pass`

#### Scenario: Similar namespace is compliant
- **WHEN** the code has `using namespace stdx;` and calls its own `stdx` function `sort(v)` with no user-defined `sort`
- **THEN** C1 is `pass`

### Requirement: Checker worker on Redis lists
`python -m leetkob_checker.worker` SHALL atomically move a job from `checker:jobs` to `checker:processing` (BLMOVE RIGHT→LEFT, producers LPUSH), validate it as `CheckerJobPayload`, run the pipeline (honouring `MODEL_OFF`, timeout and `labSpentUsd` vs `LAB_MAX_COST_USD`), LPUSH a `CheckerResultPayload` (including `jobId`, `costUsd`, `model`, `promptVersion`) to `checker:results`, then remove the job from `checker:processing`. Key names SHALL be the `CHECKER_QUEUE_KEYS` values exported by `packages/contracts`. (R-014, R-016)

#### Scenario: Accepted submission checked
- **WHEN** a valid job with two constraints is pushed to `checker:jobs`
- **THEN** one result with two items appears on `checker:results` and `checker:processing` is empty

### Requirement: Worker failure handling
A job that fails validation or raises any exception during processing SHALL be pushed to `checker:dead` with the original job and the error text, and removed from processing; when the job parsed, the worker SHALL also push a result with every constraint `unsure`/`PROVIDER_ERROR`; the worker SHALL keep consuming. On start the worker SHALL move every item left in `checker:processing` back to `checker:jobs`; exactly one worker replica SHALL run. (R-015)

#### Scenario: Malformed job
- **WHEN** `checker:jobs` receives `{"submissionId":"x"}`
- **THEN** it lands on `checker:dead` with the validation error and the worker keeps consuming

#### Scenario: Processing raises
- **WHEN** a valid job makes the pipeline raise (e.g. duplicate constraint ids)
- **THEN** it lands on `checker:dead` with the error and is not re-queued, and a `CheckerResultPayload` with every constraint `unsure`/`PROVIDER_ERROR` is pushed to `checker:results` so the submission still reaches the TA queue

#### Scenario: Crash recovery
- **WHEN** the worker starts and `checker:processing` holds one job
- **THEN** that job is processed again and a result is produced

### Requirement: Key isolation and egress for the checker service
Only the `checker` compose service SHALL receive `GEMINI_API_KEY`; it SHALL have no `DATABASE_URL`, SHALL be on a non-internal `checker_net` shared only with `redis`, SHALL NOT join `core_net` or `judge_queue_net`, and SHALL run with `replicas: 1`. (R-017)

#### Scenario: Compose inspection
- **WHEN** `docker compose -f infra/docker-compose.yml config` is rendered
- **THEN** `GEMINI_API_KEY` appears only under `checker`, `checker.networks` is exactly `[checker_net]`, and `checker_net` is not `internal`

#### Scenario: Egress works
- **WHEN** the `checker` container resolves and opens TCP 443 to `generativelanguage.googleapis.com`
- **THEN** the connection succeeds

### Requirement: Queue authentication and spend ceiling
Redis SHALL require authentication; the checker SHALL connect as an ACL user allowed only `checker:*` keys and list/connection commands; Redis port 6379 SHALL be published on 127.0.0.1 only. The worker SHALL keep a per-process total of model spend and, once it reaches `CHECKER_MAX_SPEND_USD`, SHALL mark semantic constraints `unsure`/`COST_BUDGET_EXCEEDED` without calling the model, regardless of `labSpentUsd` in the job. (R-019)

#### Scenario: Unauthenticated client
- **WHEN** a client without credentials runs `LPUSH checker:jobs x`
- **THEN** Redis answers `NOAUTH`

#### Scenario: Checker user outside its keys
- **WHEN** the checker ACL user runs `GET judge:anything`
- **THEN** Redis answers `NOPERM`

#### Scenario: Forged zero spend
- **WHEN** the worker's spend total has reached `CHECKER_MAX_SPEND_USD` and a job arrives with `labSpentUsd: 0`
- **THEN** its semantic constraints are `unsure`/`COST_BUDGET_EXCEEDED` and the provider is not called
