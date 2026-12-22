from __future__ import annotations

from typing import Annotated

from pydantic import BaseModel, ConfigDict, Field, StringConstraints

from .schemas import EvidenceItem, SourceLiteral, UnsureReasonLiteral, VerdictLiteral

# Same values as CHECKER_QUEUE_KEYS in packages/contracts.
QUEUE_KEYS = {
    "jobs": "checker:jobs",
    "processing": "checker:processing",
    "results": "checker:results",
    "dead": "checker:dead",
}

Uuid = Annotated[
    str,
    StringConstraints(
        pattern=r"^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$"
    ),
]


class JobConstraint(BaseModel):
    id: str
    description: str
    deduction: float = Field(ge=0, le=10)


class CheckerJob(BaseModel):
    """Mirrors CheckerJobPayloadSchema (packages/contracts)."""

    model_config = ConfigDict(populate_by_name=True)

    job_id: Uuid = Field(alias="jobId")
    submission_id: Uuid = Field(alias="submissionId")
    lab_id: Uuid = Field(alias="labId")
    statement_md: str = Field(alias="statementMd")
    source_code: str = Field(alias="sourceCode")
    constraints: list[JobConstraint] = Field(min_length=1)
    lab_spent_usd: float = Field(ge=0, alias="labSpentUsd")
    lab_max_cost_usd: float | None = Field(default=None, gt=0, alias="labMaxCostUsd")
    enqueued_at: str | None = Field(default=None, alias="enqueuedAt")
    traceparent: str | None = None


class CheckerResultItem(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    constraint_id: str = Field(alias="constraintId")
    source: SourceLiteral
    verdict: VerdictLiteral
    evidence: list[EvidenceItem] = Field(default_factory=list)
    reason: str
    unsure_reason: UnsureReasonLiteral | None = Field(default=None, alias="unsureReason")


class CheckerResult(BaseModel):
    """Mirrors CheckerResultPayloadSchema (packages/contracts)."""

    model_config = ConfigDict(populate_by_name=True)

    job_id: Uuid = Field(alias="jobId")
    submission_id: Uuid = Field(alias="submissionId")
    lab_id: Uuid = Field(alias="labId")
    model: str
    prompt_version: str = Field(alias="promptVersion")
    results: list[CheckerResultItem]
    checked_at: str = Field(alias="checkedAt")
    cost_usd: float = Field(ge=0, alias="costUsd")
    latency_ms: int | None = Field(default=None, ge=0, alias="latencyMs")
    input_tokens: int | None = Field(default=None, ge=0, alias="inputTokens")
    output_tokens: int | None = Field(default=None, ge=0, alias="outputTokens")
    model_calls: dict[str, int] | None = Field(default=None, alias="modelCalls")
    traceparent: str | None = None

    def to_json(self) -> str:
        """Serialises with camelCase keys and without `unsureReason: null`."""
        return self.model_dump_json(by_alias=True, exclude_none=True)
