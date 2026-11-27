import type { JudgeVerdict } from "@leetkob/contracts";
import { ProblemError } from "../common/problem-error.js";

/**
 * Pure Domain Rules implementing FAQ-04, FAQ-07, FAQ-10, FAQ-11, FAQ-13, FAQ-14.
 */

export interface ConfirmedDeduction {
  constraintId: string;
  deduction: number;
}

export interface ScoreCalculationInput {
  verdict: JudgeVerdict;
  confirmedDeductions: ConfirmedDeduction[];
  manualOverride?: {
    score: number;
    reason: string;
  };
}

/**
 * Theo FAQ-04: https://github.com/tkob-team/LeeTKOB-FAQ/blob/main/FAQ.md#faq-04
 * Theo FAQ-11: https://github.com/tkob-team/LeeTKOB-FAQ/blob/main/FAQ.md#faq-11
 * - Bài không Accepted: mặc định 0 điểm (TA có thể nhập điểm tay 0..10 kèm lý do).
 * - Bài Accepted: 10 - tổng mức trừ các ràng buộc đã xác nhận vi phạm (mỗi ràng buộc trừ tối đa 1 lần, sàn = 0).
 */
export function calculateFinalScore(input: ScoreCalculationInput): number {
  if (input.manualOverride !== undefined) {
    const { score, reason } = input.manualOverride;
    if (score < 0 || score > 10 || reason.trim().length === 0) {
      throw new ProblemError({
        status: 400,
        typeSlug: "invalid-manual-score",
        title: "Invalid manual grade override",
        detail: "Manual score must be between 0 and 10 and include a non-empty reason.",
        code: "INVALID_MANUAL_SCORE",
      });
    }
    return Number(score.toFixed(2));
  }

  if (input.verdict !== "AC") {
    return 0;
  }

  // Deduplicate by constraintId so multiple violated lines of the same constraint only deduct once (FAQ-11)
  const uniqueDeductions = new Map<string, number>();
  for (const item of input.confirmedDeductions) {
    if (!uniqueDeductions.has(item.constraintId)) {
      uniqueDeductions.set(item.constraintId, item.deduction);
    }
  }

  let totalDeduction = 0;
  for (const val of uniqueDeductions.values()) {
    totalDeduction += val;
  }

  return Math.max(0, Number((10 - totalDeduction).toFixed(2)));
}

/**
 * Theo FAQ-07: https://github.com/tkob-team/LeeTKOB-FAQ/blob/main/FAQ.md#faq-07
 * Kiểm tra quyền sửa/thêm ràng buộc theo ba mốc thời gian của lab.
 */
export function assertConstraintMutationAllowed(opts: {
  now: Date;
  labOpensAt: Date;
  labPublishedAt: Date | null;
  action: "ADD" | "UPDATE" | "DELETE";
  oldDeduction?: number;
  newDeduction?: number;
}): void {
  if (opts.labPublishedAt !== null) {
    throw new ProblemError({
      status: 409,
      typeSlug: "lab-already-published",
      title: "Constraints are locked after grade publication",
      detail: "Cannot add, edit, or delete constraints after grades have been published (FAQ-07).",
      code: "CONSTRAINTS_LOCKED_AFTER_PUBLISH",
    });
  }

  if (opts.now >= opts.labOpensAt) {
    if (opts.action === "ADD") {
      throw new ProblemError({
        status: 409,
        typeSlug: "cannot-add-constraint-after-open",
        title: "Cannot add new constraint after lab opened",
        detail: "Adding new constraints after submissions have opened is prohibited (FAQ-07).",
        code: "CANNOT_ADD_CONSTRAINT_AFTER_OPEN",
      });
    }
    if (
      opts.action === "UPDATE" &&
      opts.oldDeduction !== undefined &&
      opts.newDeduction !== undefined &&
      opts.newDeduction > opts.oldDeduction
    ) {
      throw new ProblemError({
        status: 409,
        typeSlug: "cannot-increase-deduction-after-open",
        title: "Cannot increase constraint deduction after lab opened",
        detail: `Deduction cannot be increased from ${opts.oldDeduction} to ${opts.newDeduction} after lab opened (FAQ-07).`,
        code: "CANNOT_INCREASE_DEDUCTION",
      });
    }
  }
}

/**
 * Theo FAQ-10: https://github.com/tkob-team/LeeTKOB-FAQ/blob/main/FAQ.md#faq-10
 * Chọn ngẫu nhiên 10% số verdict `pass` của lab, làm tròn lên (ít nhất 1 nếu có pass).
 */
export function sampleTenPercentPassIds(
  passFindingIds: readonly string[],
  randomFn: () => number = Math.random,
): Set<string> {
  if (passFindingIds.length === 0) {
    return new Set();
  }
  const targetCount = Math.ceil(passFindingIds.length * 0.1);
  const pool = [...passFindingIds];
  // Fisher-Yates shuffle
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(randomFn() * (i + 1));
    const tmp = pool[i]!;
    pool[i] = pool[j]!;
    pool[j] = tmp;
  }
  return new Set(pool.slice(0, targetCount));
}

/**
 * Theo FAQ-13 & FAQ-14: Khiếu nại trong 7 ngày sau Publish, mỗi khoản trừ 1 lần, không mở lại.
 */
export function assertAppealAllowed(opts: {
  now: Date;
  labPublishedAt: Date | null;
  existingAppealExists: boolean;
  studentReason: string;
}): void {
  if (opts.labPublishedAt === null) {
    throw new ProblemError({
      status: 409,
      typeSlug: "grades-not-published",
      title: "Grades are not published yet",
      detail: "Appeals can only be submitted after lab grades are published (FAQ-13).",
      code: "GRADES_NOT_PUBLISHED",
    });
  }

  const sevenDaysMs = 7 * 24 * 60 * 60 * 1000;
  if (opts.now.getTime() - opts.labPublishedAt.getTime() > sevenDaysMs) {
    throw new ProblemError({
      status: 409,
      typeSlug: "appeal-window-closed",
      title: "Appeal 7-day window has closed",
      detail: "Appeals must be submitted within 7 days of publication (FAQ-13).",
      code: "APPEAL_WINDOW_CLOSED",
    });
  }

  if (opts.existingAppealExists) {
    throw new ProblemError({
      status: 409,
      typeSlug: "appeal-already-submitted",
      title: "Deduction has already been appealed",
      detail: "Each deduction can only be appealed once and cannot be reopened (FAQ-14).",
      code: "APPEAL_ALREADY_EXISTS",
    });
  }

  if (opts.studentReason.trim().length < 5) {
    throw new ProblemError({
      status: 400,
      typeSlug: "appeal-reason-required",
      title: "Appeal explanation is required",
      detail:
        "Appeal must include at least one sentence explaining why the code complies (FAQ-13).",
      code: "APPEAL_REASON_TOO_SHORT",
    });
  }
}
