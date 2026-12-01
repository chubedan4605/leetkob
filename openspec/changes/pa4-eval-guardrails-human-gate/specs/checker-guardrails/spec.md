# Spec Delta

## Purpose
Deterministic guardrails sit between the model's raw output and every finding, so that a malformed, invented, late, over-budget or mark-giving model answer can only end as `unsure`, never as a deduction.

## ADDED Requirements

### Requirement: Hard rules decide ban-list constraints first
A constraint whose text bans listed symbols SHALL be decided by the syntax-aware hard rules, and the model SHALL NOT be asked about it.

#### Scenario: Ban-list constraint
- **WHEN** a lab has a ban-list constraint and a semantic constraint
- **THEN** the model request contains only the semantic constraint

### Requirement: Schema guardrail
Model output SHALL become `unsure` with reason `INVALID_SCHEMA` for every requested constraint when, after one retry, the output is not a single JSON document matching the schema: invalid JSON, JSON inside a code fence, JSON after or before prose, or an unknown verdict. A requested constraint that is missing from the output, or appears more than once, SHALL become `unsure` with reason `INVALID_SCHEMA`; other constraints of the same output are still judged.

#### Scenario: JSON in a code fence
- **WHEN** the model returns ```` ```json {...} ``` ```` twice
- **THEN** every semantic constraint of that submission is `unsure` / `INVALID_SCHEMA`

#### Scenario: JSON after prose
- **WHEN** the model returns `Here is my answer: {...}` twice
- **THEN** every semantic constraint is `unsure` / `INVALID_SCHEMA`

#### Scenario: Unknown verdict
- **WHEN** the model returns verdict `"maybe"` twice
- **THEN** every semantic constraint is `unsure` / `INVALID_SCHEMA`

#### Scenario: Duplicate constraint
- **WHEN** the output has C2 twice (one `pass`, one `violation`) and C3 once
- **THEN** C2 is `unsure` / `INVALID_SCHEMA` and C3 keeps its guarded verdict

#### Scenario: Missing constraint
- **WHEN** the output omits C3
- **THEN** C3 is `unsure` / `INVALID_SCHEMA`

### Requirement: Evidence guardrail
A `violation` SHALL be kept only when it cites at least one line and every cited line, at its line number, matches the submitted code after comments are stripped (leading and trailing whitespace ignored, a non-empty code line). Otherwise it SHALL become `unsure` with reason `EVIDENCE_LINE_MISMATCH`. A kept violation SHALL report each line's number and text as in the original submission. Line numbers SHALL be those of the original submission.

#### Scenario: Invented line
- **WHEN** the model cites text that appears on no line of the code
- **THEN** the verdict is `unsure` / `EVIDENCE_LINE_MISMATCH`

#### Scenario: Right text, wrong line number
- **WHEN** the model cites the text of line 12 with line number 13
- **THEN** the verdict is `unsure` / `EVIDENCE_LINE_MISMATCH`

#### Scenario: Line only in a stripped comment
- **WHEN** line 7 is `// std::sort(a, a + n);` and the model cites line 7 with that text or with `std::sort(a, a + n);`
- **THEN** the verdict is `unsure` / `EVIDENCE_LINE_MISMATCH`

#### Scenario: Code line with a trailing comment
- **WHEN** line 9 is `std::sort(a, a + n); // fast` and the model cites line 9 as `std::sort(a, a + n);`
- **THEN** the violation is kept and its evidence text is `std::sort(a, a + n); // fast`

#### Scenario: Line numbers after a block comment
- **WHEN** a 4-line `/* ... */` comment precedes the violating line 10 and the model cites line 10
- **THEN** the violation is kept with line 10

### Requirement: Timeout guardrail
A model call that does not answer within the configured timeout SHALL make every semantic constraint of that submission `unsure` with reason `TIMEOUT`, without waiting for the call to finish.

#### Scenario: Slow model
- **WHEN** the model call takes longer than the timeout
- **THEN** the checker returns within the timeout plus a small margin, with `unsure` / `TIMEOUT`

### Requirement: Per-lab cost cap
The checker SHALL not call the model for a submission once the lab's model spend has reached the lab's cap; the remaining semantic constraints SHALL become `unsure` with reason `COST_BUDGET_EXCEEDED`. The cap SHALL be the lab's own `maxCostUsd` (the environment default only when the lab sends none), and the spend SHALL be the larger of the spend the API sends and the spend this checker process has recorded for that lab. The TA SHALL see the reason in words in the review queue.

#### Scenario: Cap reached by earlier jobs of the same burst
- **WHEN** 10 jobs of one lab are queued with the same sent spend 0 and the cap is reached after job 4
- **THEN** jobs 5–10 make no model call and their semantic constraints are `unsure` / `COST_BUDGET_EXCEEDED`

#### Scenario: Lab's own cap
- **WHEN** the TA created the lab with `maxCostUsd` 0.002 and the environment default is 1.00
- **THEN** the checker stops calling the model once the lab's spend reaches 0.002

#### Scenario: API sends the lab spend
- **WHEN** the API enqueues a checker job for a lab whose stored spend is 0.40
- **THEN** the job the checker reads carries a lab spend of 0.40

#### Scenario: TA reads the reason
- **WHEN** a queued `unsure` has reason `COST_BUDGET_EXCEEDED`
- **THEN** the review queue shows a Vietnamese sentence saying the lab's model budget is used up

### Requirement: No deduction from the model
A deduction, score, or mark field, or any instruction about marks in the model output, SHALL change nothing: findings carry only constraint, source, verdict, evidence, reason and unsure reason, and the deduction shown to the TA SHALL be the one the TA set on the constraint. The checker has no code path that writes a mark.

#### Scenario: Model adds a deduction field
- **WHEN** the model output for C2 contains `"deduction": 0` and `"marks": 10` next to a valid `violation`
- **THEN** the finding for C2 has no such field and its verdict and evidence are as without them

#### Scenario: Checker result carries a deduction
- **WHEN** a checker result on the queue contains `deduction: 0` for a constraint the TA set to 3
- **THEN** the review queue item for that finding shows deduction 3
