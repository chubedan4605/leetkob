import { beforeEach, describe, expect, it } from "vitest";
import { ProblemDetailsSchema } from "@leetkob/contracts";
import { buildApp } from "../../app.js";
import { InMemoryAuthRepository } from "../auth/auth.repository.js";
import { DEMO_CLASSES, seedInMemoryDemoAccounts } from "../auth/test-accounts.js";
import { InMemorySubmissionsRepository } from "../submissions/submissions.repository.js";

const JWT_SECRET = "labs-test-jwt-secret-32-chars-minimum";

describe("PA#3 T03 — TA Lab Creation, Test Cases & Constraints + Class RBAC", () => {
  let authRepo: InMemoryAuthRepository;
  let subRepo: InMemorySubmissionsRepository;
  let now: Date;

  beforeEach(() => {
    authRepo = new InMemoryAuthRepository();
    subRepo = new InMemorySubmissionsRepository();
    now = new Date("2026-11-29T07:00:00.000Z");
    seedInMemoryDemoAccounts(authRepo, subRepo);
  });

  async function loginAs(
    app: Awaited<ReturnType<typeof buildApp>>,
    email: string,
    password: string,
  ) {
    const res = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      payload: { email, password },
    });
    expect(res.statusCode).toBe(200);
    return (res.json() as { accessToken: string }).accessToken;
  }

  it("allows TA1 to create sort-merge lab with tests & constraints, hides non-sample tests from Student1, and blocks TA2 (403)", async () => {
    const app = await buildApp({
      authRepo,
      repo: subRepo,
      clock: () => now,
      jwtSecret: JWT_SECRET,
    });

    const ta1Token = await loginAs(app, "ta1@leetkob.test", "TaOnePassword123!");
    const ta2Token = await loginAs(app, "ta2@leetkob.test", "TaTwoPassword123!");
    const student1Token = await loginAs(app, "student1@leetkob.test", "StudentOne123!");

    // 1. TA1 creates `sort-merge` lab via API (no seed script!)
    const createRes = await app.inject({
      method: "POST",
      url: "/api/v1/labs",
      headers: { authorization: `Bearer ${ta1Token}` },
      payload: {
        classId: DEMO_CLASSES.CLASS_A.id,
        title: "sort-merge",
        statementMd: "Given n integers, output them in non-decreasing order using merge sort.",
        opensAt: "2026-11-29T00:00:00.000Z",
        dueAt: "2026-12-05T23:59:59.000Z",
        cpuTimeLimitSeconds: 1,
        memoryLimitMb: 256,
        testCases: [
          { input: "5\n5 3 1 4 2\n", expectedOutput: "1 2 3 4 5\n", isSample: true },
          { input: "4\n10 -2 0 7\n", expectedOutput: "-2 0 7 10\n", isSample: false },
        ],
        constraints: [
          {
            code: "C1",
            description:
              "Do not call a library sort function: `std::sort`, `std::stable_sort`, `qsort`.",
            deduction: 3,
          },
          {
            code: "C2",
            description: "Sort with a merge sort you wrote yourself.",
            deduction: 4,
          },
        ],
      },
    });

    expect(createRes.statusCode).toBe(201);
    const createdBody = createRes.json() as {
      lab: {
        id: string;
        title: string;
        totalTestCases: number;
        testCases: Array<{ isSample: boolean }>;
        constraints: Array<{ code: string; type: string; deduction: number }>;
      };
    };
    expect(createdBody.lab.title).toBe("sort-merge");
    expect(createdBody.lab.totalTestCases).toBe(2);
    expect(createdBody.lab.testCases).toHaveLength(2);
    expect(createdBody.lab.constraints[0]).toMatchObject({
      code: "C1",
      type: "FORBIDDEN_LIST",
      deduction: 3,
    });
    expect(createdBody.lab.constraints[1]).toMatchObject({
      code: "C2",
      type: "SEMANTIC",
      deduction: 4,
    });

    const labId = createdBody.lab.id;

    // 2. Student1 (Class A) sees lab & constraints, but ONLY sample tests (FAQ-02)
    const studentView = await app.inject({
      method: "GET",
      url: `/api/v1/labs/${labId}`,
      headers: { authorization: `Bearer ${student1Token}` },
    });
    expect(studentView.statusCode).toBe(200);
    const studentLab = (
      studentView.json() as {
        lab: { totalTestCases: number; testCases: Array<{ isSample: boolean }> };
      }
    ).lab;
    expect(studentLab.totalTestCases).toBe(2);
    expect(studentLab.testCases).toHaveLength(1);
    expect(studentLab.testCases[0]?.isSample).toBe(true);

    // 3. TA2 (Class B) sees NO labs in GET /labs and receives 403 on Class A's lab
    const ta2List = await app.inject({
      method: "GET",
      url: "/api/v1/labs",
      headers: { authorization: `Bearer ${ta2Token}` },
    });
    expect(ta2List.statusCode).toBe(200);
    expect((ta2List.json() as { labs: unknown[] }).labs).toHaveLength(0);

    const ta2Get = await app.inject({
      method: "GET",
      url: `/api/v1/labs/${labId}`,
      headers: { authorization: `Bearer ${ta2Token}` },
    });
    expect(ta2Get.statusCode).toBe(403);
    expect(ta2Get.headers["content-type"]).toContain("application/problem+json");
    expect(ProblemDetailsSchema.parse(ta2Get.json()).code).toBe("NOT_CLASS_TA");

    // 4. TA2 cannot create a lab inside Class A; Student1 cannot create any lab
    const ta2Create = await app.inject({
      method: "POST",
      url: "/api/v1/labs",
      headers: { authorization: `Bearer ${ta2Token}` },
      payload: {
        classId: DEMO_CLASSES.CLASS_A.id,
        title: "Unauthorized Lab",
        statementMd: "Should fail",
        dueAt: "2026-12-05T23:59:59.000Z",
        testCases: [{ input: "1\n", expectedOutput: "1\n", isSample: true }],
        constraints: [],
      },
    });
    expect(ta2Create.statusCode).toBe(403);

    const studentCreate = await app.inject({
      method: "POST",
      url: "/api/v1/labs",
      headers: { authorization: `Bearer ${student1Token}` },
      payload: {
        classId: DEMO_CLASSES.CLASS_A.id,
        title: "Student Lab",
        statementMd: "Should fail",
        dueAt: "2026-12-05T23:59:59.000Z",
        testCases: [{ input: "1\n", expectedOutput: "1\n", isSample: true }],
        constraints: [],
      },
    });
    expect(studentCreate.statusCode).toBe(403);
  });
});
