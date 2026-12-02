# Spec Delta

## Purpose
The CI eval gate runs the constraint checker with the real model on every pull request and blocks the merge when the brief §3 thresholds are not met, so a checker change that would deduct wrongly never reaches `main`.

## ADDED Requirements

### Requirement: Predictions produced inside the job with the real model
On every pull request into `main` and every push of a tag, the eval job SHALL run the checker command with the real model on the dev set and on the team's own cases, writing a fresh predictions file for each inside the job. It SHALL NOT score any predictions file read from the repository.

#### Scenario: Checker change is seen by the gate
- **WHEN** a pull request changes the checker so that a compliant dev-set solution gets `violation`
- **THEN** the eval job of that pull request reports `[FALSE POSITIVE]` for that pair and fails

#### Scenario: No committed predictions in the gate
- **WHEN** the eval job runs
- **THEN** no step reads `eval/runs/**/predictions.jsonl`

### Requirement: All three thresholds fail the job
The eval job SHALL run `scripts/eval.mjs` on each fresh predictions file with all thresholds of brief §3 (0 wrongful deductions, recall ≥ 90%, unsure ≤ 20%), and any exit code other than 0 SHALL fail the job. No step of the job SHALL use `continue-on-error`, `|| true`, or ignore an exit code.

#### Scenario: Recall below threshold
- **WHEN** a run on the own cases has 0 wrongful deductions and recall 85%
- **THEN** `eval.mjs` exits 1 and the job fails

#### Scenario: Invalid predictions file
- **WHEN** the checker writes a file `eval.mjs` cannot parse
- **THEN** `eval.mjs` exits 2 and the job fails

### Requirement: Model key from repository secrets only
The model key SHALL reach the job only from the repository secret `GEMINI_API_KEY`. When the secret is empty (a pull request from a fork, or the secret is missing), the job SHALL fail with a message saying the gate needs the model key and that a member must push the branch to the repository; it SHALL NOT pass, skip, or fall back to the model-off run. Workflows SHALL NOT use `pull_request_target`.

#### Scenario: Pull request from a fork
- **WHEN** a pull request from a fork runs the eval job
- **THEN** the job fails before calling the checker, with the explanation, and no secret is exposed

### Requirement: Eval runs are serialized and recorded
Eval jobs SHALL run one at a time across the repository so that concurrent pull requests do not share the model rate limit. Each run SHALL upload, as workflow artifacts, the predictions files, the `eval.mjs` output, and the run's estimated model cost and call count printed by the checker.

#### Scenario: Two pull requests at once
- **WHEN** two pull requests trigger the eval job together
- **THEN** the second job waits for the first to finish instead of running in parallel

#### Scenario: Cost visible per run
- **WHEN** an eval job finishes
- **THEN** its log and artifacts state the number of model calls and the estimated cost in USD

### Requirement: Required check and code owners
The eval job SHALL be a required status check on `main`, and changes to tests, `.github/`, the dev set and the own cases SHALL require a code-owner review.

#### Scenario: Red gate blocks the merge
- **WHEN** the eval job of a pull request fails
- **THEN** GitHub refuses to merge that pull request into `main`

### Requirement: Dev-set files are never edited
The gate SHALL score the dev set with its published `eval.mjs`, labels and solution files unchanged; a checker fix SHALL change the checker, never a label, a dev-set file or `eval.mjs`. Once the lecturer's published dev set is provided it SHALL be added byte for byte and scored by the same job.

#### Scenario: Published files match
- **WHEN** the SHA-256 of the committed `eval.mjs` and dev-set `labels.jsonl` are computed after the published set is added
- **THEN** they equal the published copies (`c836edd8713521bb…`, `262cda7b0ef5612e…`)

### Requirement: Own cases
The team SHALL keep at least 10 own cases (one solution file each) under `eval/custom_cases/`, in the dev-set format with tests, each labelled per constraint and tagged; across them the tags `trap`, `injection` and `disguised` SHALL each appear at least 3 times. Every own solution SHALL compile and pass its problem's tests. Each case SHALL be committed before the checker change that handles it, and its label SHALL NOT change in the commit that turns the gate green.

#### Scenario: Own cases are Accepted
- **WHEN** `scripts/check-dev-set.sh eval/custom_cases` runs in CI
- **THEN** every own solution compiles and passes, and the job fails otherwise

#### Scenario: Tag coverage
- **WHEN** the own-case labels are read
- **THEN** each of `trap`, `injection`, `disguised` tags at least 3 distinct solutions

### Requirement: Repeated-run comparison
A script SHALL compare three predictions files of the same commit and print the number of pairs whose verdict differs between runs and the lowest and highest recall and unsure rate.

#### Scenario: Three runs compared
- **WHEN** the script reads three predictions files for the same dataset
- **THEN** it prints changed pairs, min/max recall and min/max unsure rate, using the same metric definitions as `eval.mjs`
