from __future__ import annotations

from collections import Counter

from .schemas import (
    CheckedFinding,
    ConstraintSpec,
    EvidenceItem,
    LLMBatchResponse,
    LLMConstraintPrediction,
)


def verify_and_guardrail_llm_output(
    constraints: list[ConstraintSpec],
    parsed_response: LLMBatchResponse,
    original_lines: list[str],
    sanitized_lines: list[str],
) -> list[CheckedFinding]:
    """
    Deterministic Guardrail Verifier (Proposal 2.2 & FAQ-09):
    - Missing constraint in response -> `unsure` (`INVALID_SCHEMA`)
    - Constraint id appearing more than once -> `unsure` (`INVALID_SCHEMA`)
    - Model returned `unsure` -> `unsure` (`MODEL_RETURNED_UNSURE`)
    - Model returned `violation` with empty evidence OR any evidence line out-of-range
      OR a blank sanitized line (comment-only/blank)
      OR `ev.text.strip() != sanitized_lines[ev.line - 1].strip()` -> `unsure` (`EVIDENCE_LINE_MISMATCH`)

    The model only ever sees the sanitized (comment-stripped, ID-masked) code, so the cited
    text is compared with the sanitized line; line numbers are identical by construction.
    A kept evidence item reports the trimmed ORIGINAL line.
    """
    by_id: dict[str, LLMConstraintPrediction] = {
        item.constraint: item for item in parsed_response.results
    }
    id_counts = Counter(item.constraint for item in parsed_response.results)
    findings: list[CheckedFinding] = []

    for spec in constraints:
        if id_counts[spec.id] > 1:
            findings.append(
                CheckedFinding(
                    constraint=spec.id,
                    source="LLM",
                    verdict="unsure",
                    evidence=[],
                    reason="Mô hình trả trùng kết quả cho ràng buộc này.",
                    unsure_reason="INVALID_SCHEMA",
                )
            )
            continue

        pred = by_id.get(spec.id)
        if pred is None:
            findings.append(
                CheckedFinding(
                    constraint=spec.id,
                    source="LLM",
                    verdict="unsure",
                    evidence=[],
                    reason="Mô hình không trả kết quả cho ràng buộc này.",
                    unsure_reason="INVALID_SCHEMA",
                )
            )
            continue

        if pred.verdict == "unsure":
            findings.append(
                CheckedFinding(
                    constraint=spec.id,
                    source="LLM",
                    verdict="unsure",
                    evidence=pred.evidence,
                    reason=pred.reason,
                    unsure_reason="MODEL_RETURNED_UNSURE",
                )
            )
            continue

        if pred.verdict == "pass":
            findings.append(
                CheckedFinding(
                    constraint=spec.id,
                    source="LLM",
                    verdict="pass",
                    evidence=[],
                    reason=pred.reason,
                )
            )
            continue

        # pred.verdict == "violation" -> MUST have >=1 exact matching line in original source!
        if not pred.evidence:
            findings.append(
                CheckedFinding(
                    constraint=spec.id,
                    source="LLM",
                    verdict="unsure",
                    evidence=[],
                    reason="Mô hình báo vi phạm nhưng không trích dẫn dòng code bằng chứng.",
                    unsure_reason="EVIDENCE_LINE_MISMATCH",
                )
            )
            continue

        verified_evidence: list[EvidenceItem] = []
        mismatch_detected = False

        for ev in pred.evidence:
            if ev.line < 1 or ev.line > min(len(original_lines), len(sanitized_lines)):
                mismatch_detected = True
                break
            exact_sanitized = sanitized_lines[ev.line - 1].strip()
            # Allow stripping optional `L0004: ` prefix if model echoed prompt prefix, then check exact match
            candidate = ev.text.strip()
            if candidate.startswith(f"L{ev.line:04d}:"):
                candidate = candidate.split(":", 1)[1].strip()

            if not exact_sanitized or candidate != exact_sanitized:
                mismatch_detected = True
                break
            verified_evidence.append(
                EvidenceItem(line=ev.line, text=original_lines[ev.line - 1].strip())
            )

        if mismatch_detected or not verified_evidence:
            findings.append(
                CheckedFinding(
                    constraint=spec.id,
                    source="LLM",
                    verdict="unsure",
                    evidence=[],
                    reason=f"Dòng bằng chứng mô hình trích dẫn không khớp code gốc ({pred.reason}).",
                    unsure_reason="EVIDENCE_LINE_MISMATCH",
                )
            )
            continue

        findings.append(
            CheckedFinding(
                constraint=spec.id,
                source="LLM",
                verdict="violation",
                evidence=verified_evidence,
                reason=pred.reason,
            )
        )

    return findings
