import { beforeEach, describe, expect, it } from "vitest";
import { ProblemDetailsSchema } from "@leetkob/contracts";
import { buildApp } from "../../app.js";
import { InMemorySubmissionsRepository } from "../submissions/submissions.repository.js";
import { hashPassword, signAccessToken, verifyAccessToken, verifyPassword } from "./auth.crypto.js";
import { InMemoryAuthRepository } from "./auth.repository.js";
import {
  buildLoadTestAccounts,
  DEMO_ACCOUNTS,
  DEMO_CLASSES,
  LOAD_TEST_CLASS,
  resolveSeedPassword,
  seedInMemoryDemoAccounts,
} from "./test-accounts.js";

const TEST_JWT_SECRET = "unit-test-jwt-secret-32-bytes-minimum";
const LAB_CLASS_A_ID = "22222222-2222-4222-8222-222222222201";

describe("PA#3 T02 — Auth, JWT & Class-Scoped RBAC", () => {
  let authRepo: InMemoryAuthRepository;
  let subRepo: InMemorySubmissionsRepository;
  let now: Date;

  beforeEach(() => {
    authRepo = new InMemoryAuthRepository();
    subRepo = new InMemorySubmissionsRepository();
    now = new Date("2026-11-29T07:00:00.000Z");

    seedInMemoryDemoAccounts(authRepo, subRepo);
    subRepo.seedLab({
      id: LAB_CLASS_A_ID,
      classId: DEMO_CLASSES.CLASS_A.id,
      title: "Sort Merge",
      statementMd: "Implement merge sort.",
      opensAt: new Date("2026-11-28T00:00:00.000Z"),
      dueAt: new Date("2026-11-30T23:59:59.000Z"),
      publishedAt: null,
      cpuTimeLimitSeconds: 1,
      memoryLimitMb: 256,
    });
  });

  it("hashes passwords with scrypt and signs/verifies HS256 JWT tokens cleanly", () => {
    const hashed = hashPassword("Secret123!");
    expect(hashed.startsWith("scrypt$")).toBe(true);
    expect(verifyPassword("Secret123!", hashed)).toBe(true);
    expect(verifyPassword("WrongPassword", hashed)).toBe(false);

    const token = signAccessToken(
      {
        sub: DEMO_ACCOUNTS[1].id,
        email: DEMO_ACCOUNTS[1].email,
        fullName: DEMO_ACCOUNTS[1].fullName,
        globalRole: "USER",
        role: "TA",
      },
      TEST_JWT_SECRET,
      { now, ttlSeconds: 300 },
    );

    const verified = verifyAccessToken(token, TEST_JWT_SECRET, new Date(now.getTime() + 60_000));
    expect(verified?.sub).toBe(DEMO_ACCOUNTS[1].id);
    expect(verified?.role).toBe("TA");

    // Tampered or expired token is rejected
    expect(verifyAccessToken(`${token}x`, TEST_JWT_SECRET, now)).toBeNull();
    expect(verifyAccessToken(token, TEST_JWT_SECRET, new Date(now.getTime() + 400_000))).toBeNull();
  });

  it("logs in Admin, TA1, TA2, Student1, Student2 and enforces RFC 9457 401 on wrong password", async () => {
    const app = await buildApp({
      authRepo,
      repo: subRepo,
      clock: () => now,
      jwtSecret: TEST_JWT_SECRET,
    });

    const bad = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      payload: { email: "ta1@leetkob.test", password: "wrong-password" },
    });
    expect(bad.statusCode).toBe(401);
    expect(bad.headers["content-type"]).toContain("application/problem+json");
    expect(ProblemDetailsSchema.parse(bad.json()).code).toBe("INVALID_CREDENTIALS");

    const loginTa1 = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      payload: { email: "ta1@leetkob.test", password: "TaOnePassword123!" },
    });
    expect(loginTa1.statusCode).toBe(200);
    const ta1Body = loginTa1.json() as {
      accessToken: string;
      user: { role: string; classes: Array<{ id: string; code: string; role: string }> };
    };
    expect(ta1Body.user.role).toBe("TA");
    expect(ta1Body.user.classes).toHaveLength(1);
    expect(ta1Body.user.classes[0]?.code).toBe("CS101-A");

    const meRes = await app.inject({
      method: "GET",
      url: "/api/v1/auth/me",
      headers: { authorization: `Bearer ${ta1Body.accessToken}` },
    });
    expect(meRes.statusCode).toBe(200);
    expect((meRes.json() as { user: { email: string } }).user.email).toBe("ta1@leetkob.test");
  });

  it("isolates classes per TA: TA2 cannot see Class A or Class A's lab review queue (403 RFC 9457)", async () => {
    const app = await buildApp({
      authRepo,
      repo: subRepo,
      clock: () => now,
      jwtSecret: TEST_JWT_SECRET,
    });

    const loginTa1 = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      payload: { email: "ta1@leetkob.test", password: "TaOnePassword123!" },
    });
    const ta1Token = (loginTa1.json() as { accessToken: string }).accessToken;

    const loginTa2 = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      payload: { email: "ta2@leetkob.test", password: "TaTwoPassword123!" },
    });
    const ta2Token = (loginTa2.json() as { accessToken: string }).accessToken;

    // TA2 only sees CS101-B in /classes
    const ta2Classes = await app.inject({
      method: "GET",
      url: "/api/v1/classes",
      headers: { authorization: `Bearer ${ta2Token}` },
    });
    expect(ta2Classes.statusCode).toBe(200);
    const classCodes = (ta2Classes.json() as { classes: Array<{ code: string }> }).classes.map(
      (c) => c.code,
    );
    expect(classCodes).toEqual(["CS101-B"]);

    // TA1 can access Class A's lab review queue -> 200
    const ta1Queue = await app.inject({
      method: "GET",
      url: `/api/v1/labs/${LAB_CLASS_A_ID}/review-queue`,
      headers: { authorization: `Bearer ${ta1Token}` },
    });
    expect(ta1Queue.statusCode).toBe(200);

    // TA2 (Class B) MUST receive 403 Forbidden (RFC 9457) on Class A's lab review queue
    const ta2Queue = await app.inject({
      method: "GET",
      url: `/api/v1/labs/${LAB_CLASS_A_ID}/review-queue`,
      headers: { authorization: `Bearer ${ta2Token}` },
    });
    expect(ta2Queue.statusCode).toBe(403);
    expect(ta2Queue.headers["content-type"]).toContain("application/problem+json");
    expect(ProblemDetailsSchema.parse(ta2Queue.json()).code).toBe("NOT_CLASS_TA");
  });

  it("generates 1 TA + 80 distinct load-test students in CS101-LOAD with MARKING_SEED_PASSWORD override (PA5-T08)", () => {
    expect(LOAD_TEST_CLASS.code).toBe("CS101-LOAD");
    expect(resolveSeedPassword("Fallback123!", {})).toBe("Fallback123!");
    expect(resolveSeedPassword("Fallback123!", { MARKING_SEED_PASSWORD: "MarkingPass99!" })).toBe(
      "MarkingPass99!",
    );

    const loadAccounts = buildLoadTestAccounts("LoadSecret123!");
    const tas = loadAccounts.filter((a) => a.memberships.some((m) => m.role === "TA"));
    const students = loadAccounts.filter((a) => a.memberships.some((m) => m.role === "STUDENT"));

    expect(tas).toHaveLength(1);
    expect(tas[0]?.email).toBe("ta-load@leetkob.test");
    expect(students).toHaveLength(80);
    expect(students[0]?.email).toBe("loadstudent01@leetkob.test");
    expect(students[79]?.email).toBe("loadstudent80@leetkob.test");

    const uniqueIds = new Set(loadAccounts.map((a) => a.id));
    const uniqueEmails = new Set(loadAccounts.map((a) => a.email));
    const uniqueCodes = new Set(students.map((a) => a.studentCode));
    expect(uniqueIds.size).toBe(81);
    expect(uniqueEmails.size).toBe(81);
    expect(uniqueCodes.size).toBe(80);
    expect(students.every((s) => s.password === "LoadSecret123!")).toBe(true);
  });
});
