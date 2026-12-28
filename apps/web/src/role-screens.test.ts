import { describe, expect, it } from "vitest";
import type { AuthClassSummary, LabDto } from "./lib/api.js";
import { groupLabsByClass, initialViewForRole, roleScreens } from "./role-screens.js";

function lab(id: string, classId: string, dueAt: string): LabDto {
  return {
    id,
    classId,
    title: id,
    statementMd: "",
    opensAt: "2026-12-01T00:00:00.000Z",
    dueAt,
    publishedAt: null,
    cpuTimeLimitSeconds: 1,
    memoryLimitMb: 256,
    maxCostUsd: 1,
    spentCostUsd: 0,
    totalTestCases: 2,
    testCases: [],
    constraints: [],
  };
}

describe("roleScreens (FAQ-01: each role sees only its own screens)", () => {
  it("gives ADMIN the admin overview and never the TA review queue / Publish", () => {
    const s = roleScreens("ADMIN");
    expect(s.adminOverview).toBe(true);
    expect(s.reviewQueue).toBe(false);
    expect(s.studentWorkspace).toBe(false);
    expect(initialViewForRole("ADMIN")).toBe("admin");
  });

  it("keeps the review queue for TA and the workspace for STUDENT only", () => {
    expect(roleScreens("TA")).toMatchObject({ reviewQueue: true, adminOverview: false });
    expect(roleScreens("STUDENT")).toEqual({
      adminOverview: false,
      reviewQueue: false,
      createLab: false,
      studentWorkspace: true,
    });
    expect(initialViewForRole("TA")).toBe("problems");
    expect(initialViewForRole("STUDENT")).toBe("problems");
  });
});

describe("groupLabsByClass", () => {
  it("puts each lab under its class, ordered by due date, and keeps empty classes", () => {
    const classes: AuthClassSummary[] = [
      { id: "a", code: "CS101-A", name: "A", role: "ADMIN" },
      { id: "b", code: "CS101-B", name: "B", role: "ADMIN" },
      { id: "c", code: "CS101-C", name: "C", role: "ADMIN" },
    ];
    const grouped = groupLabsByClass(classes, [
      lab("late", "a", "2027-01-02T00:00:00.000Z"),
      lab("b1", "b", "2027-01-01T00:00:00.000Z"),
      lab("early", "a", "2027-01-01T00:00:00.000Z"),
      lab("orphan", "zzz", "2027-01-01T00:00:00.000Z"),
    ]);
    expect(grouped.map((g) => [g.cls.code, g.labs.map((l) => l.id)])).toEqual([
      ["CS101-A", ["early", "late"]],
      ["CS101-B", ["b1"]],
      ["CS101-C", []],
    ]);
  });
});
