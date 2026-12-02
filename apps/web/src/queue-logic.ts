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

/**
 * Theo PA#4 Guardrail 4 & FAQ-09:
 * Chuyển mã `unsureReason` thành giải thích rõ ràng để TA biết chính xác vì sao mục này là `unsure`
 * (đặc biệt khi chạm trần chi phí lab `COST_BUDGET_EXCEEDED`).
 */
export function describeUnsureReason(reason?: UnsureReason): {
  code: string;
  label: string;
  isCostCap: boolean;
} {
  switch (reason) {
    case "COST_BUDGET_EXCEEDED":
      return {
        code: "COST_BUDGET_EXCEEDED",
        label: "Đã chạm trần chi phí lab — chưa gọi LLM, cần TA tự kiểm tra",
        isCostCap: true,
      };
    case "TIMEOUT":
      return {
        code: "TIMEOUT",
        label: "Quá thời gian chờ phản hồi mô hình (Timeout)",
        isCostCap: false,
      };
    case "INVALID_SCHEMA":
      return {
        code: "INVALID_SCHEMA",
        label: "Đầu ra mô hình sai cấu trúc JSON/schema",
        isCostCap: false,
      };
    case "EVIDENCE_LINE_MISMATCH":
      return {
        code: "EVIDENCE_LINE_MISMATCH",
        label: "Dòng bằng chứng mô hình trích dẫn không khớp code gốc",
        isCostCap: false,
      };
    case "MODEL_OFF":
      return {
        code: "MODEL_OFF",
        label: "Mô hình đang tắt (MODEL_OFF=1)",
        isCostCap: false,
      };
    case "PROVIDER_ERROR":
      return {
        code: "PROVIDER_ERROR",
        label: "Lỗi kết nối nhà cung cấp mô hình",
        isCostCap: false,
      };
    default:
      return {
        code: reason ?? "MODEL_RETURNED_UNSURE",
        label: "Mô hình không đủ chắc chắn — cần TA kết luận",
        isCostCap: false,
      };
  }
}
