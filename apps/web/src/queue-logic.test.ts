import { describe, expect, it } from "vitest";
import {
  canPublishLab,
  computeLlmRejectionRate,
  describeUnsureReason,
  groupReviewQueue,
  type ReviewQueueItem,
} from "./queue-logic.js";

describe("TA Grouped Review Queue & Publish Gate Logic (Proposal 2.5 & FAQ-12)", () => {
  const sampleItems: ReviewQueueItem[] = [
    {
      id: "1",
      studentAnonLabel: "s01",
      constraintCode: "C1",
      constraintText: "Do not call `std::sort`",
      deduction: 3,
      source: "HARD_RULE",
      verdict: "violation",
      evidence: [{ line: 10, text: "std::sort(a, a+n);" }],
      reason: "AST match",
      isSampledPass: false,
      taDecision: "APPROVED_VIOLATION",
    },
    {
      id: "2",
      studentAnonLabel: "s02",
      constraintCode: "C2",
      constraintText: "Merge sort",
      deduction: 4,
      source: "LLM",
      verdict: "violation",
      evidence: [{ line: 5, text: "swap(a[i], a[j]);" }],
      reason: "Bubble sort",
      isSampledPass: false,
      taDecision: "REJECTED",
    },
    {
      id: "3",
      studentAnonLabel: "s03",
      constraintCode: "C2",
      constraintText: "Merge sort",
      deduction: 4,
      source: "LLM",
      verdict: "unsure",
      unsureReason: "MODEL_RETURNED_UNSURE",
      evidence: [],
      reason: "Ambiguous",
      isSampledPass: false,
      taDecision: "PENDING",
    },
  ];

  it("partitions items into 4 anti-rubber-stamping groups", () => {
    const grouped = groupReviewQueue(sampleItems);
    expect(grouped.hardRuleViolations).toHaveLength(1);
    expect(grouped.llmViolations).toHaveLength(1);
    expect(grouped.unsureItems).toHaveLength(1);
    expect(grouped.sampledPasses).toHaveLength(0);
  });

  it("blocks publish until pendingCount == 0 and deadline passed", () => {
    const beforeClear = canPublishLab({
      now: new Date("2026-11-26T00:00:00Z"),
      dueAt: new Date("2026-11-25T15:00:00Z"),
      queueItems: sampleItems,
    });
    expect(beforeClear.allowed).toBe(false);
    expect(beforeClear.pendingCount).toBe(1);

    const cleared = sampleItems.map((i) => ({ ...i, taDecision: "APPROVED_PASS" as const }));
    const afterClear = canPublishLab({
      now: new Date("2026-11-26T00:00:00Z"),
      dueAt: new Date("2026-11-25T15:00:00Z"),
      queueItems: cleared,
    });
    expect(afterClear.allowed).toBe(true);
  });

  it("computes TA rejection rate on LLM proposals", () => {
    expect(computeLlmRejectionRate(sampleItems)).toBe(1.0);
  });

  it("formats human-readable TA explanations for unsure reasons including Cost Cap (PA#4 Guardrail 4)", () => {
    const costCap = describeUnsureReason("COST_BUDGET_EXCEEDED");
    expect(costCap.isCostCap).toBe(true);
    expect(costCap.label).toContain("trần chi phí");

    const timeout = describeUnsureReason("TIMEOUT");
    expect(timeout.isCostCap).toBe(false);
    expect(timeout.label.length).toBeGreaterThan(0);

    const evidence = describeUnsureReason("EVIDENCE_LINE_MISMATCH");
    expect(evidence.isCostCap).toBe(false);
    expect(evidence.label).toContain("bằng chứng");

    const fallback = describeUnsureReason(undefined);
    expect(fallback.isCostCap).toBe(false);
    expect(fallback.label.length).toBeGreaterThan(0);
  });
});
