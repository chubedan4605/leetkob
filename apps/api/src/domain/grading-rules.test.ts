import { describe, expect, it } from "vitest";
import {
  assertAppealAllowed,
  assertConstraintMutationAllowed,
  calculateFinalScore,
  sampleTenPercentPassIds,
} from "./grading-rules.js";

describe("Domain Grading, Constraint & Appeal Rules (FAQ-04, 07, 10, 11, 13, 14)", () => {
  it("gives 0 to non-Accepted submissions unless manually overridden with reason (FAQ-04)", () => {
    expect(
      calculateFinalScore({
        verdict: "WA",
        confirmedDeductions: [{ constraintId: "C1", deduction: 3 }],
      }),
    ).toBe(0);

    expect(
      calculateFinalScore({
        verdict: "CE",
        confirmedDeductions: [],
        manualOverride: { score: 6.5, reason: "Correct merge sort logic, missing semicolon" },
      }),
    ).toBe(6.5);
  });

  it("deducts each constraint at most once and floors score at 0 (FAQ-11)", () => {
    const score = calculateFinalScore({
      verdict: "AC",
      confirmedDeductions: [
        { constraintId: "C1", deduction: 3 },
        { constraintId: "C1", deduction: 3 }, // duplicate line violation of C1
        { constraintId: "C2", deduction: 4 },
      ],
    });
    expect(score).toBe(3);

    const floored = calculateFinalScore({
      verdict: "AC",
      confirmedDeductions: [
        { constraintId: "C1", deduction: 6 },
        { constraintId: "C2", deduction: 7 },
      ],
    });
    expect(floored).toBe(0);
  });

  it("blocks adding constraint or increasing deduction after lab opens (FAQ-07)", () => {
    const opensAt = new Date("2026-11-20T00:00:00Z");
    const now = new Date("2026-11-21T00:00:00Z");

    expect(() =>
      assertConstraintMutationAllowed({
        now,
        labOpensAt: opensAt,
        labPublishedAt: null,
        action: "ADD",
      }),
    ).toThrow(/Adding new constraints after submissions have opened/);

    expect(() =>
      assertConstraintMutationAllowed({
        now,
        labOpensAt: opensAt,
        labPublishedAt: null,
        action: "UPDATE",
        oldDeduction: 2,
        newDeduction: 4,
      }),
    ).toThrow(/Deduction cannot be increased/);

    // Decreasing deduction is allowed before publish
    expect(() =>
      assertConstraintMutationAllowed({
        now,
        labOpensAt: opensAt,
        labPublishedAt: null,
        action: "UPDATE",
        oldDeduction: 4,
        newDeduction: 2,
      }),
    ).not.toThrow();
  });

  it("samples ceil(10%) of pass findings with minimum 1 when non-empty (FAQ-10)", () => {
    expect(sampleTenPercentPassIds([]).size).toBe(0);
    expect(sampleTenPercentPassIds(["p1", "p2", "p3"]).size).toBe(1);
    const twentyOne = Array.from({ length: 21 }, (_, i) => `p${i}`);
    expect(sampleTenPercentPassIds(twentyOne).size).toBe(3);
  });

  it("enforces 7-day appeal window and blocks duplicate appeals (FAQ-13, FAQ-14)", () => {
    const publishedAt = new Date("2026-12-01T10:00:00Z");
    const day8 = new Date("2026-12-08T10:00:01Z");

    expect(() =>
      assertAppealAllowed({
        now: day8,
        labPublishedAt: publishedAt,
        existingAppealExists: false,
        studentReason: "My recursive helper implements merge sort without std::sort.",
      }),
    ).toThrow(/within 7 days of publication/);

    expect(() =>
      assertAppealAllowed({
        now: new Date("2026-12-02T10:00:00Z"),
        labPublishedAt: publishedAt,
        existingAppealExists: true,
        studentReason: "Trying to reopen rejected appeal.",
      }),
    ).toThrow(/only be appealed once/);
  });
});
