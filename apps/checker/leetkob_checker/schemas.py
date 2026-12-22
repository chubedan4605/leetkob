from __future__ import annotations

from typing import Literal
from pydantic import AliasChoices, BaseModel, ConfigDict, Field

VerdictLiteral = Literal["pass", "violation", "unsure"]
UnsureReasonLiteral = Literal[
    "MODEL_RETURNED_UNSURE",
    "INVALID_SCHEMA",
    "EVIDENCE_LINE_MISMATCH",
    "TIMEOUT",
    "COST_BUDGET_EXCEEDED",
    "MODEL_OFF",
    "PROVIDER_ERROR",
]
SourceLiteral = Literal["HARD_RULE", "LLM"]


class ConstraintSpec(BaseModel):
    id: str
    # Team set and API jobs say `description`; the course's published format says `text`.
    description: str = Field(validation_alias=AliasChoices("description", "text"))
    deduction: float = Field(ge=0, le=10, default=1.0)


class EvidenceItem(BaseModel):
    line: int = Field(ge=1, description="1-based line number in original student source")
    text: str = Field(min_length=1, description="Exact line text from original student source")


class LLMConstraintPrediction(BaseModel):
    """Schema enforced on LLM output — NO score/deduction field allowed (Proposal 2.4 & FAQ-11)."""

    # G5: unknown keys (deduction, marks, score, ...) are dropped, never carried into a finding.
    model_config = ConfigDict(extra="ignore")

    constraint: str
    verdict: VerdictLiteral
    evidence: list[EvidenceItem] = Field(default_factory=list)
    reason: str


class LLMBatchResponse(BaseModel):
    # G5: unknown top-level keys are dropped, never carried into a finding.
    model_config = ConfigDict(extra="ignore")

    results: list[LLMConstraintPrediction]


class CheckedFinding(BaseModel):
    constraint: str
    source: SourceLiteral
    verdict: VerdictLiteral
    evidence: list[EvidenceItem] = Field(default_factory=list)
    reason: str
    unsure_reason: UnsureReasonLiteral | None = None


class EvalPredictionRow(BaseModel):
    """Exact JSONL row format required by Brief & Proposal Section 2.4."""

    solution: str
    constraint: str
    verdict: VerdictLiteral
    evidence: list[EvidenceItem] = Field(default_factory=list)
