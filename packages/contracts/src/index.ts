import { z } from "zod";

/**
 * Shared Domain Contracts & Queue Schemas for LeeTKOB
 * Single source of truth across Core API (R1), Judge Worker (R2), Checker (R3), and Web UI.
 */

// --- Roles & Permissions (Theo FAQ-01: https://github.com/tkob-team/LeeTKOB-FAQ/blob/main/FAQ.md#faq-01) ---
export const UserRoleSchema = z.enum(["ADMIN", "TA", "STUDENT"]);
export type UserRole = z.infer<typeof UserRoleSchema>;

// --- Judge Verdicts & Sandbox Limits (Theo FAQ-05: https://github.com/tkob-team/LeeTKOB-FAQ/blob/main/FAQ.md#faq-05) ---
export const JudgeVerdictSchema = z.enum([
  "PENDING",
  "RUNNING",
  "AC",
  "WA",
  "TLE",
  "MLE",
  "RE",
  "CE",
]);
export type JudgeVerdict = z.infer<typeof JudgeVerdictSchema>;

export const SANDBOX_DEFAULTS = {
  COMPILER_CMD: "g++ -std=c++17 -O2",
  COMPILE_TIMEOUT_SECONDS: 10,
  MAX_SOURCE_BYTES: 64 * 1024, // 64 KB hard limit (FAQ-05)
  DEFAULT_CPU_TIME_SECONDS: 1,
  MIN_CPU_TIME_SECONDS: 1,
  MAX_CPU_TIME_SECONDS: 5,
  WALL_TIME_MULTIPLIER: 3,
  DEFAULT_MEMORY_MB: 256,
  MIN_MEMORY_MB: 64,
  MAX_MEMORY_MB: 512,
  MAX_PROCESSES: 16,
  MAX_OUTPUT_KB: 1024, // 1 MB
} as const;

// --- Constraint & Review Verdicts (Theo FAQ-08, FAQ-09, FAQ-10) ---
export const ConstraintTypeSchema = z.enum(["FORBIDDEN_LIST", "SEMANTIC"]);
export type ConstraintType = z.infer<typeof ConstraintTypeSchema>;

export const ConstraintVerdictSchema = z.enum(["pass", "violation", "unsure"]);
export type ConstraintVerdict = z.infer<typeof ConstraintVerdictSchema>;

export const FindingSourceSchema = z.enum(["HARD_RULE", "LLM"]);
export type FindingSource = z.infer<typeof FindingSourceSchema>;

// Theo FAQ-09: https://github.com/tkob-team/LeeTKOB-FAQ/blob/main/FAQ.md#faq-09
export const UnsureReasonSchema = z.enum([
  "MODEL_RETURNED_UNSURE",
  "INVALID_SCHEMA",
  "EVIDENCE_LINE_MISMATCH",
  "TIMEOUT",
  "COST_BUDGET_EXCEEDED",
  "MODEL_OFF",
  "PROVIDER_ERROR",
]);
export type UnsureReason = z.infer<typeof UnsureReasonSchema>;

export const EvidenceLineSchema = z.object({
  line: z.number().int().positive(),
  text: z.string().min(1),
});
export type EvidenceLine = z.infer<typeof EvidenceLineSchema>;

export const TaDecisionSchema = z.enum([
  "PENDING",
  "APPROVED_VIOLATION",
  "APPROVED_PASS",
  "REJECTED",
]);
export type TaDecision = z.infer<typeof TaDecisionSchema>;

// --- Submission Endpoint Contract (`POST /api/v1/labs/:labId/submissions` — Feature D1 & I3) ---
export const CreateSubmissionBodySchema = z.object({
  sourceCode: z.string().min(1, "Source code must not be empty"),
  language: z.literal("cpp17").default("cpp17"),
});
export type CreateSubmissionBody = z.infer<typeof CreateSubmissionBodySchema>;

export const SubmissionResponseSchema = z.object({
  submissionId: z.string().uuid(),
  labId: z.string().uuid(),
  studentId: z.string().uuid(),
  status: JudgeVerdictSchema,
  isCounted: z.boolean(),
  receivedAt: z.string().datetime(),
  codeByteLength: z.number().int().nonnegative(),
  idempotentReplay: z.boolean(),
});
export type SubmissionResponse = z.infer<typeof SubmissionResponseSchema>;

// --- Queue Contracts (Gateway -> Judge -> Checker -> Gateway — Proposal Section 5.3 & PA#3 T05) ---
export const QUEUE_KEYS = {
  JUDGE_JOBS: "leetkob:queue:judge:jobs",
  JUDGE_PROCESSING: "leetkob:queue:judge:processing",
  JUDGE_RESULTS: "leetkob:queue:judge:results",
  JUDGE_DLQ: "leetkob:queue:judge:dlq",
  CHECKER_JOBS: "checker:jobs",
  CHECKER_RESULTS: "checker:results",
} as const;

export const JudgeJobPayloadSchema = z.object({
  jobId: z.string().uuid(),
  submissionId: z.string().uuid(),
  labId: z.string().uuid(),
  sourceCode: z.string(),
  cpuTimeLimitSeconds: z
    .number()
    .min(SANDBOX_DEFAULTS.MIN_CPU_TIME_SECONDS)
    .max(SANDBOX_DEFAULTS.MAX_CPU_TIME_SECONDS)
    .default(SANDBOX_DEFAULTS.DEFAULT_CPU_TIME_SECONDS),
  memoryLimitMb: z
    .number()
    .int()
    .min(SANDBOX_DEFAULTS.MIN_MEMORY_MB)
    .max(SANDBOX_DEFAULTS.MAX_MEMORY_MB)
    .default(SANDBOX_DEFAULTS.DEFAULT_MEMORY_MB),
  testCases: z.array(
    z.object({
      testCaseId: z.string(),
      orderIndex: z.number().int().nonnegative(),
      input: z.string(),
      expectedOutput: z.string(),
      isSample: z.boolean(),
    }),
  ),
  traceparent: z.string().optional(),
  enqueuedAt: z.string().datetime().optional(),
});
export type JudgeJobPayload = z.infer<typeof JudgeJobPayloadSchema>;

export const JudgeTestCaseVerdictSchema = z.object({
  testCaseId: z.string(),
  orderIndex: z.number().int().nonnegative(),
  verdict: z.enum(["AC", "WA", "TLE", "MLE", "RE", "CE"]),
  cpuTimeMs: z.number().nonnegative(),
  memoryKb: z.number().int().nonnegative(),
});
export type JudgeTestCaseVerdict = z.infer<typeof JudgeTestCaseVerdictSchema>;

export const JudgeResultPayloadSchema = z.object({
  submissionId: z.string().uuid(),
  labId: z.string().uuid(),
  overallVerdict: z.enum(["AC", "WA", "TLE", "MLE", "RE", "CE"]),
  compileMessage: z.string().optional(),
  testResults: z.array(JudgeTestCaseVerdictSchema),
  completedAt: z.string().datetime(),
  traceparent: z.string().optional(),
});
export type JudgeResultPayload = z.infer<typeof JudgeResultPayloadSchema>;

export const CheckerProposalItemSchema = z.object({
  constraintId: z.string(),
  source: FindingSourceSchema,
  verdict: ConstraintVerdictSchema,
  evidence: z.array(EvidenceLineSchema),
  reason: z.string(),
  unsureReason: UnsureReasonSchema.optional(),
});
export type CheckerProposalItem = z.infer<typeof CheckerProposalItemSchema>;

/**
 * Redis list keys of the checker queue. Producers LPUSH; the checker takes jobs with
 * BLMOVE RIGHT LEFT (FIFO, `jobs` -> `processing`); the API consumes `results` with BRPOP.
 * Delivery is at-least-once, so consumers must dedupe CheckRun on `jobId`.
 */
export const CHECKER_QUEUE_KEYS = {
  jobs: "checker:jobs",
  processing: "checker:processing",
  results: "checker:results",
  dead: "checker:dead",
} as const;

export const CheckerJobPayloadSchema = z.object({
  jobId: z.string().uuid(),
  submissionId: z.string().uuid(),
  labId: z.string().uuid(),
  statementMd: z.string(),
  sourceCode: z.string(),
  // `id` is the constraint code (`C1`), matching CheckerProposalItem.constraintId.
  constraints: z
    .array(
      z.object({
        id: z.string(),
        description: z.string(),
        deduction: z.number().min(0).max(10),
      }),
    )
    .min(1),
  labSpentUsd: z.number().nonnegative().default(0),
  labSpentCostUsd: z.number().nonnegative().optional(),
  labMaxCostUsd: z.number().positive().optional(),
  enqueuedAt: z.string().datetime().optional(),
  traceparent: z.string().optional(),
});
export type CheckerJobPayload = z.infer<typeof CheckerJobPayloadSchema>;

export const CheckerResultPayloadSchema = z.object({
  jobId: z.string().uuid(),
  submissionId: z.string().uuid(),
  labId: z.string().uuid(),
  model: z.string(),
  promptVersion: z.string().default("v1"),
  results: z.array(CheckerProposalItemSchema),
  checkedAt: z.string().datetime(),
  costUsd: z.number().nonnegative(),
  inputTokens: z.number().int().nonnegative().optional(),
  outputTokens: z.number().int().nonnegative().optional(),
  latencyMs: z.number().int().nonnegative().optional(),
  /** Model attempts by outcome (ok, timeout, provider_error, invalid_schema). */
  modelCalls: z.record(z.number().int().nonnegative()).optional(),
  /** W3C traceparent of the checker job span, so the API continues the same trace. */
  traceparent: z.string().optional(),
  sanitizedSource: z.string().optional(),
  rawResponseJson: z.unknown().optional(),
});
export type CheckerResultPayload = z.infer<typeof CheckerResultPayloadSchema>;

// --- RFC 9457 Problem Details for HTTP APIs (PA#2 Feature I3) ---
export const ProblemDetailsSchema = z.object({
  type: z.string().url(),
  title: z.string(),
  status: z.number().int().min(400).max(599),
  detail: z.string(),
  instance: z.string(),
  code: z.string().optional(),
  errors: z.array(z.object({ field: z.string(), message: z.string() })).optional(),
});
export type ProblemDetails = z.infer<typeof ProblemDetailsSchema>;

// --- Release Version Contract (PA#5 Criterion 1 / PA5-T01 & PA5-T10) ---
export const VersionResponseSchema = z.object({
  service: z.string().min(1),
  commit: z.string().min(1),
  shortCommit: z.string().min(1),
  tag: z.string().min(1),
  builtAt: z.string().min(1),
});
export type VersionResponse = z.infer<typeof VersionResponseSchema>;

// --- Appeals & Post-Publish Grade Override Contracts (Theo FAQ-12, FAQ-13, FAQ-14) ---
export const AppealStatusSchema = z.enum(["PENDING", "ACCEPTED", "REJECTED"]);
export type AppealStatus = z.infer<typeof AppealStatusSchema>;

export const CreateAppealBodySchema = z.object({
  constraintCode: z.string().trim().min(1, "constraintCode is required").max(32),
  reason: z.string().trim().min(1, "Appeal explanation is required").max(2000),
});
export type CreateAppealBody = z.infer<typeof CreateAppealBodySchema>;

export const ResolveAppealBodySchema = z.object({
  decision: z.enum(["ACCEPTED", "REJECTED"]),
  reason: z.string().trim().min(1, "TA resolution reason is required").max(2000),
});
export type ResolveAppealBody = z.infer<typeof ResolveAppealBodySchema>;

export const ManualGradeOverrideBodySchema = z.object({
  finalScore: z.number().min(0).max(10),
  reason: z.string().trim().min(1, "Manual grade override reason is required").max(2000),
});
export type ManualGradeOverrideBody = z.infer<typeof ManualGradeOverrideBodySchema>;

export const APPEAL_ERROR_CODES = {
  FORBIDDEN_ROLE: "FORBIDDEN_ROLE",
  NOT_CLASS_TA: "NOT_CLASS_TA",
  NOT_SUBMISSION_OWNER: "NOT_SUBMISSION_OWNER",
  SUBMISSION_NOT_FOUND: "SUBMISSION_NOT_FOUND",
  LAB_NOT_FOUND: "LAB_NOT_FOUND",
  GRADES_NOT_PUBLISHED: "GRADES_NOT_PUBLISHED",
  APPEAL_WINDOW_CLOSED: "APPEAL_WINDOW_CLOSED",
  APPEAL_ALREADY_EXISTS: "APPEAL_ALREADY_EXISTS",
  APPEAL_REASON_TOO_SHORT: "APPEAL_REASON_TOO_SHORT",
  DEDUCTION_NOT_FOUND: "DEDUCTION_NOT_FOUND",
  APPEAL_NOT_FOUND: "APPEAL_NOT_FOUND",
  APPEAL_ALREADY_RESOLVED: "APPEAL_ALREADY_RESOLVED",
  RESOLVE_REASON_REQUIRED: "RESOLVE_REASON_REQUIRED",
  INVALID_MANUAL_SCORE: "INVALID_MANUAL_SCORE",
} as const;
export type AppealErrorCode = (typeof APPEAL_ERROR_CODES)[keyof typeof APPEAL_ERROR_CODES];
