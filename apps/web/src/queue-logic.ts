import type {
  ConstraintVerdict,
  EvidenceLine,
  FindingSource,
  TaDecision,
  UnsureReason,
} from "@leetkob/contracts";

export interface ReviewQueueItem {
  id: string;
  studentAnonLabel: string;
  constraintCode: string;
  constraintText: string;
  deduction: number;
  source: FindingSource;
  verdict: ConstraintVerdict;
  unsureReason?: UnsureReason;
  evidence: EvidenceLine[];
  reason: string;
  isSampledPass: boolean;
  taDecision: TaDecision;
}

export interface GroupedReviewQueue {
  hardRuleViolations: ReviewQueueItem[];
  llmViolations: ReviewQueueItem[];
  unsureItems: ReviewQueueItem[];
  sampledPasses: ReviewQueueItem[];
}

/**
 * Proposal Section 2.5: Splits TA review queue by source & certainty to prevent rubber-stamping.
 * - Hard-rule violations: eligible for batch approval.
 * - LLM violations: NEVER eligible for "Approve All" — must be reviewed individually.
 * - Unsure items: mandatory explicit Pass / Violation decision (+ evidence line if Violation, FAQ-09).
 * - Sampled 10% passes: audit spot-check (FAQ-10).
 */
export function groupReviewQueue(items: readonly ReviewQueueItem[]): GroupedReviewQueue {
  return {
    hardRuleViolations: items.filter((i) => i.source === "HARD_RULE" && i.verdict === "violation"),
    llmViolations: items.filter((i) => i.source === "LLM" && i.verdict === "violation"),
    unsureItems: items.filter((i) => i.verdict === "unsure"),
    sampledPasses: items.filter((i) => i.verdict === "pass" && i.isSampledPass),
  };
}

/**
 * Theo FAQ-12: Publish is enabled ONLY when deadline has passed AND 0 queue items remain PENDING.
 */
export function canPublishLab(opts: {
  now: Date;
  dueAt: Date;
  queueItems: readonly ReviewQueueItem[];
}): { allowed: boolean; pendingCount: number; deadlinePassed: boolean } {
  const pendingCount = opts.queueItems.filter((i) => i.taDecision === "PENDING").length;
  const deadlinePassed = opts.now.getTime() > opts.dueAt.getTime();
  return {
    allowed: deadlinePassed && pendingCount === 0,
    pendingCount,
    deadlinePassed,
  };
}

/**
 * Proposal Section 2.5: Tracks TA rejection rate on LLM violation proposals to detect rubber-stamping.
 */
export function computeLlmRejectionRate(items: readonly ReviewQueueItem[]): number | null {
  const reviewedLlmViolations = items.filter(
    (i) => i.source === "LLM" && i.verdict === "violation" && i.taDecision !== "PENDING",
  );
  if (reviewedLlmViolations.length === 0) return null;
  const rejected = reviewedLlmViolations.filter((i) => i.taDecision === "REJECTED").length;
  return rejected / reviewedLlmViolations.length;
}
