# Spec Delta

## Purpose
The review gate decides which verdicts a TA must review before marks are published, and refuses Publish at the API until the TA has reviewed every one, because Publish is the step that is hard to undo.

## ADDED Requirements

### Requirement: Queue holds counted submissions only
The TA review queue and the count of unreviewed items SHALL include findings of counted submissions only (the last submission received before the deadline, FAQ-02). Findings of superseded submissions SHALL neither appear in the queue nor block Publish.

#### Scenario: Student resubmits
- **WHEN** a student's first submission has a PENDING `violation` and the student resubmits, and the new submission's findings are all reviewed
- **THEN** the queue does not list the first submission's finding and Publish is not refused because of it

### Requirement: Violations and unsure are always queued
Every `violation` and every `unsure` of a counted submission SHALL enter the queue unreviewed.

#### Scenario: Checker result arrives
- **WHEN** a checker result for a counted submission has one `violation`, one `unsure` and two `pass`
- **THEN** the `violation` and the `unsure` are queued unreviewed

### Requirement: Server-drawn pass sample
Once the lab's deadline has passed, the server SHALL select at random, among the `pass` verdicts of counted submissions, exactly ceil(10%) of them (at least one when there is a pass) and queue them unreviewed. The draw SHALL happen at most once per verdict: a later request draws only the shortfall when new pass verdicts arrived. Before the deadline no pass is sampled. Selection SHALL NOT depend on arrival order.

#### Scenario: Thirty-one passes
- **WHEN** a lab past its deadline has 31 pass verdicts on counted submissions and the TA opens the queue
- **THEN** exactly 4 of them are queued as sampled passes, and opening the queue again does not change the sample

#### Scenario: Fixed seed
- **WHEN** the sampler runs with a fixed seed over 20 pass ids in arrival order
- **THEN** it selects the same 2 ids every run, and they are not the first 2 ids

#### Scenario: Before the deadline
- **WHEN** a TA opens the queue of a lab whose deadline has not passed
- **THEN** no pass verdict is queued

### Requirement: Publish refused while reviews are pending
`POST /api/v1/labs/:labId/publish` SHALL draw the pass sample if needed and then refuse with 409 `review-queue-not-empty` while any queued verdict of a counted submission is unreviewed. The refusal SHALL be enforced by the API regardless of the screen.

#### Scenario: Sample not reviewed
- **WHEN** a TA publishes a lab past its deadline whose violations are reviewed but whose sampled passes are not
- **THEN** the response is 409 `review-queue-not-empty` and the lab stays unpublished

### Requirement: Publish refused while checks are incomplete
Publish SHALL be refused with 409 `checks-incomplete`, listing the submission ids, while any counted submission of a lab with constraints is still unjudged, or is Accepted and has no checker result.

#### Scenario: Checker still running
- **WHEN** a counted Accepted submission has no checker result yet
- **THEN** Publish returns 409 `checks-incomplete` naming that submission

### Requirement: Publish only by a TA of the lab's class
Publish SHALL be refused with 403 for a student and for a TA who is not a TA of the lab's class, before any state changes.

#### Scenario: Student publishes
- **WHEN** a student sends the publish request directly
- **THEN** the response is 403 and the lab stays unpublished

#### Scenario: TA of another class publishes
- **WHEN** a TA of another class sends the publish request directly
- **THEN** the response is 403 `NOT_CLASS_TA` and the lab stays unpublished
