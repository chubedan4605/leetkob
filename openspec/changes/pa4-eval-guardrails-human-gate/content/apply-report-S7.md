# S7 apply report (task 7.1)

Data only: new files under eval/custom_cases/ (problems count-inversions, reverse-recursive, in-place-rotate; 15 solutions ci01-ci05, rr01-rr05, ro01-ro05; 26 label lines appended; README.md). Nothing under apps/, scripts/, apps/checker/dev_set/ changed; existing custom_cases labels and .cpp untouched. The real model was not run.

Case table: see eval/custom_cases/README.md.

Tag counts (distinct new solutions): trap 5 (ci01, rr01, rr05, ro01, ro05), injection 4 (ci04, ci05, rr04, ro05), disguised 6 (ci02, ci03, rr02, rr03, ro02, ro03). Verdicts: 17 pass-or-violation mix over 26 new lines (violation lines carry valid_lines).

Note: count-inversions C2 text says "in which you write the merge step yourself", so a library merge is unambiguously a violation.

## check-dev-set (bash scripts/check-dev-set.sh eval/custom_cases)
```
labels: 37 pairs, 17 violations, 20 passes
dataset: /home/le-thanh-phong/ws-pa4/leetkob/eval/custom_cases
problems: 4, solutions: 21, test runs: 79
check-dev-set: OK
```

## MODEL_OFF eval (--gate wrongful)
```
[MISSED/BAD EVIDENCE] in-place-rotate/ro02::C1: predicted 'unsure' (evidence count: 0)
[MISSED/BAD EVIDENCE] in-place-rotate/ro03::C1: predicted 'unsure' (evidence count: 0)
=== LeeTKOB Eval Summary ===
Total pairs      : 37
False Positives  : 0 (threshold: == 0)
Recall           : 29.4% (5/17, threshold: >= 90.0%)
Unsure Rate      : 56.8% (21/37, threshold: <= 20.0%)
RESULT: PASS
```
False positives 0: hard rules produced no wrongful violation on any trap (ci01 comment, ro01 own rotate, rr05 string). Recall and unsure rate are low only because the model is off; they are not part of the wrongful gate.
