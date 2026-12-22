import { beforeEach, describe, expect, it } from "vitest";
import { APPEAL_ERROR_CODES, ProblemDetailsSchema } from "@leetkob/contracts";
import { buildApp } from "../../app.js";
import { createSeededRng } from "../../domain/pass-sampler.js";
import { InMemoryAuthRepository } from "../auth/auth.repository.js";
import { DEMO_ACCOUNTS, DEMO_CLASSES, seedInMemoryDemoAccounts } from "../auth/test-accounts.js";
import { InMemorySubmissionsRepository } from "../submissions/submissions.repository.js";

const JWT_SECRET = "pa5-appeals-walkthrough-secret-32chars";

describe("PA#5 Criterion 2 (PA5-T03, T04, T09) — Full 6-Step Walkthrough & Appeals Contract", () => {
  let authRepo: InMemoryAuthRepository;
  let repo: InMemorySubmissionsRepository;
  let now: Date;

  beforeEach(() => {
    authRepo = new InMemoryAuthRepository();
    repo = new InMemorySubmissionsRepository();
    now = new Date("2026-12-22T10:00:00.000Z");
    seedInMemoryDemoAccounts(authRepo, repo);
  });

  async function login(app: Awaited<ReturnType<typeof buildApp>>, email: string, password: string) {
    const res = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      payload: { email, password },
    });
    expect(res.statusCode).toBe(200);
    return (res.json() as { accessToken: string }).accessToken;
  }

  it("executes all 6 walkthrough steps end-to-end: create lab -> submit + early appeal 409 -> review + close + publish -> read grades -> reject (FAQ-14 lock) & accept (recompute + audit) -> cross-student 403", async () => {
    const app = await buildApp({
      authRepo,
      repo,
      clock: () => now,
      jwtSecret: JWT_SECRET,
      passSampleRng: createSeededRng(20261222),
    });

    const ta1Token = await login(app, DEMO_ACCOUNTS[1].email, DEMO_ACCOUNTS[1].password);
    const ta2Token = await login(app, DEMO_ACCOUNTS[2].email, DEMO_ACCOUNTS[2].password);
    const student1Token = await login(app, DEMO_ACCOUNTS[3].email, DEMO_ACCOUNTS[3].password);
    const student2Token = await login(app, DEMO_ACCOUNTS[4].email, DEMO_ACCOUNTS[4].password);

    // =========================================================================
    // STEP 1: TA Class A creates a Lab with 1 hard rule (C1, -3) + 1 semantic (C2, -4)
    // =========================================================================
    const createLabRes = await app.inject({
      method: "POST",
      url: "/api/v1/labs",
      headers: { authorization: `Bearer ${ta1Token}` },
      payload: {
        classId: DEMO_CLASSES.CLASS_A.id,
        title: "PA5 Walkthrough — Merge Sort",
        statementMd: "Read N integers and print them sorted in ascending order using merge sort.",
        dueAt: "2026-12-25T23:59:59.000Z",
        cpuTimeLimitSeconds: 1,
        memoryLimitMb: 256,
        testCases: [
          { input: "3\n3 1 2\n", expectedOutput: "1 2 3\n", isSample: true },
          { input: "5\n5 4 3 2 1\n", expectedOutput: "1 2 3 4 5\n", isSample: false },
        ],
        constraints: [
          { code: "C1", description: "Do not call `std::sort`.", deduction: 3 },
          { code: "C2", description: "Implement merge sort yourself.", deduction: 4 },
        ],
      },
    });
    expect(createLabRes.statusCode).toBe(201);
    const lab = (
      createLabRes.json() as {
        lab: { id: string; testCases: Array<{ testCaseId: string; orderIndex: number }> };
      }
    ).lab;

    // =========================================================================
    // STEP 2a: Student 1 submits compliant code; Student 2 submits violating code
    // =========================================================================
    const sub1Res = await app.inject({
      method: "POST",
      url: `/api/v1/labs/${lab.id}/submissions`,
      headers: {
        authorization: `Bearer ${student1Token}`,
        "idempotency-key": "11111111-1111-4111-8111-111111111001",
      },
      payload: {
        sourceCode:
          "#include <iostream>\nvoid mergeSort() {}\nint main() { mergeSort(); return 0; }\n",
        language: "cpp17",
      },
    });
    expect(sub1Res.statusCode).toBe(201);
    const sub1Id = (sub1Res.json() as { submissionId: string }).submissionId;

    const sub2Res = await app.inject({
      method: "POST",
      url: `/api/v1/labs/${lab.id}/submissions`,
      headers: {
        authorization: `Bearer ${student2Token}`,
        "idempotency-key": "22222222-2222-4222-8222-222222222002",
      },
      payload: {
        sourceCode: "#include <algorithm>\nint main() { std::sort(a, a + n); return 0; }\n",
        language: "cpp17",
      },
    });
    expect(sub2Res.statusCode).toBe(201);
    const sub2Id = (sub2Res.json() as { submissionId: string }).submissionId;

    // Simulate Judge AC for both submissions & Checker findings into TA Review Queue
    for (const sid of [sub1Id, sub2Id]) {
      await repo.saveJudgeResultOnce({
        submissionId: sid,
        labId: lab.id,
        overallVerdict: "AC",
        testResults: lab.testCases.map((tc) => ({
          testCaseId: tc.testCaseId,
          orderIndex: tc.orderIndex,
          verdict: "AC" as const,
          cpuTimeMs: 4,
          memoryKb: 1024,
        })),
        completedAt: "2026-12-22T10:00:03.000Z",
      });
    }

    await repo.saveReviewQueueFindings([
      {
        labId: lab.id,
        submissionId: sub1Id,
        studentId: DEMO_ACCOUNTS[3].id,
        constraintId: "C1",
        source: "HARD_RULE",
        verdict: "pass",
        evidence: [],
        reason: "No forbidden call detected.",
        model: "hard-rule",
        promptVersion: "v1.1.0",
        isSampledPass: false,
        taDecision: "APPROVED_PASS",
      },
      {
        labId: lab.id,
        submissionId: sub1Id,
        studentId: DEMO_ACCOUNTS[3].id,
        constraintId: "C2",
        source: "LLM",
        verdict: "pass",
        evidence: [],
        reason: "Implements merge sort cleanly.",
        model: "gemini-3.1-flash-lite",
        promptVersion: "v1.1.0",
        isSampledPass: false,
        taDecision: "APPROVED_PASS",
      },
      {
        labId: lab.id,
        submissionId: sub2Id,
        studentId: DEMO_ACCOUNTS[4].id,
        constraintId: "C1",
        source: "HARD_RULE",
        verdict: "violation",
        evidence: [{ line: 2, text: "int main() { std::sort(a, a + n); return 0; }" }],
        reason: "Forbidden call to std::sort.",
        model: "hard-rule",
        promptVersion: "v1.1.0",
        isSampledPass: false,
        taDecision: "PENDING",
      },
      {
        labId: lab.id,
        submissionId: sub2Id,
        studentId: DEMO_ACCOUNTS[4].id,
        constraintId: "C2",
        source: "LLM",
        verdict: "violation",
        evidence: [{ line: 2, text: "int main() { std::sort(a, a + n); return 0; }" }],
        reason: "Does not implement merge sort.",
        model: "gemini-3.1-flash-lite",
        promptVersion: "v1.1.0",
        isSampledPass: false,
        taDecision: "PENDING",
      },
    ]);

    // =========================================================================
    // STEP 2b: Student 2 attempts early appeal BEFORE Publish -> 409 GRADES_NOT_PUBLISHED
    // =========================================================================
    const earlyAppealRes = await app.inject({
      method: "POST",
      url: `/api/v1/submissions/${sub2Id}/appeals`,
      headers: { authorization: `Bearer ${student2Token}` },
      payload: {
        constraintCode: "C1",
        reason: "Trying to appeal before grades are published.",
      },
    });
    expect(earlyAppealRes.statusCode).toBe(409);
    expect(earlyAppealRes.headers["content-type"]).toContain("application/problem+json");
    expect(ProblemDetailsSchema.parse(earlyAppealRes.json()).code).toBe(
      APPEAL_ERROR_CODES.GRADES_NOT_PUBLISHED,
    );

    // Cross-student appeal BEFORE Publish MUST still return 403 NOT_SUBMISSION_OWNER (check order!)
    const crossBeforePub = await app.inject({
      method: "POST",
      url: `/api/v1/submissions/${sub2Id}/appeals`,
      headers: { authorization: `Bearer ${student1Token}` },
      payload: {
        constraintCode: "C1",
        reason: "Student 1 trying to appeal Student 2 submission.",
      },
    });
    expect(crossBeforePub.statusCode).toBe(403);
    expect(ProblemDetailsSchema.parse(crossBeforePub.json()).code).toBe(
      APPEAL_ERROR_CODES.NOT_SUBMISSION_OWNER,
    );

    // =========================================================================
    // STEP 3: TA Class A works through Review Queue, closes deadline, and Publishes
    // =========================================================================
    const queueRes = await app.inject({
      method: "GET",
      url: `/api/v1/labs/${lab.id}/review-queue`,
      headers: { authorization: `Bearer ${ta1Token}` },
    });
    expect(queueRes.statusCode).toBe(200);
    const queue = queueRes.json() as {
      items: Array<{ id: string; verdict: string; taDecision: string }>;
    };

    for (const item of queue.items.filter((i) => i.taDecision === "PENDING")) {
      const decision = item.verdict === "violation" ? "APPROVED_VIOLATION" : "APPROVED_PASS";
      const decRes = await app.inject({
        method: "POST",
        url: `/api/v1/findings/${item.id}/decision`,
        headers: { authorization: `Bearer ${ta1Token}` },
        payload: { decision },
      });
      expect(decRes.statusCode).toBe(200);
    }

    const closeRes = await app.inject({
      method: "POST",
      url: `/api/v1/labs/${lab.id}/close`,
      headers: { authorization: `Bearer ${ta1Token}` },
    });
    expect(closeRes.statusCode).toBe(200);

    const publishRes = await app.inject({
      method: "POST",
      url: `/api/v1/labs/${lab.id}/publish`,
      headers: { authorization: `Bearer ${ta1Token}` },
    });
    expect(publishRes.statusCode).toBe(200);
    expect((publishRes.json() as { gradedCount: number }).gradedCount).toBe(2);

    // =========================================================================
    // STEP 4: Both students read published grades and deductions
    // =========================================================================
    const s1Read = await app.inject({
      method: "GET",
      url: `/api/v1/submissions/${sub1Id}`,
      headers: { authorization: `Bearer ${student1Token}` },
    });
    expect(s1Read.statusCode).toBe(200);
    const s1Data = s1Read.json() as {
      published: boolean;
      finalScore: number;
      publishedDeductions: unknown[];
    };
    expect(s1Data.published).toBe(true);
    expect(s1Data.finalScore).toBe(10);
    expect(s1Data.publishedDeductions).toHaveLength(0);

    const s2Read = await app.inject({
      method: "GET",
      url: `/api/v1/submissions/${sub2Id}`,
      headers: { authorization: `Bearer ${student2Token}` },
    });
    expect(s2Read.statusCode).toBe(200);
    const s2Data = s2Read.json() as {
      published: boolean;
      finalScore: number;
      publishedDeductions: Array<{ constraintCode: string; deduction: number }>;
    };
    expect(s2Data.published).toBe(true);
    expect(s2Data.finalScore).toBe(3); // 10 - 3 - 4
    expect(s2Data.publishedDeductions.map((d) => d.constraintCode).sort()).toEqual(["C1", "C2"]);

    // =========================================================================
    // STEP 5a: Student 2 appeals C1 -> TA Rejects with reason -> Student 2 cannot reopen (FAQ-14)
    // =========================================================================
    const appealC1Res = await app.inject({
      method: "POST",
      url: `/api/v1/submissions/${sub2Id}/appeals`,
      headers: { authorization: `Bearer ${student2Token}` },
      payload: {
        constraintCode: "C1",
        reason: "I believe std::sort was only used in a helper.",
      },
    });
    expect(appealC1Res.statusCode).toBe(201);
    const appealC1Id = (appealC1Res.json() as { appeal: { id: string } }).appeal.id;

    // TA2 (other class) cannot list or resolve Class A appeals -> 403
    const ta2List = await app.inject({
      method: "GET",
      url: `/api/v1/labs/${lab.id}/appeals`,
      headers: { authorization: `Bearer ${ta2Token}` },
    });
    expect(ta2List.statusCode).toBe(403);

    const ta2Resolve = await app.inject({
      method: "POST",
      url: `/api/v1/appeals/${appealC1Id}/resolve`,
      headers: { authorization: `Bearer ${ta2Token}` },
      payload: { decision: "REJECTED", reason: "Not my class" },
    });
    expect(ta2Resolve.statusCode).toBe(403);

    // TA1 missing/short reason -> 400 RESOLVE_REASON_REQUIRED
    const shortReasonRes = await app.inject({
      method: "POST",
      url: `/api/v1/appeals/${appealC1Id}/resolve`,
      headers: { authorization: `Bearer ${ta1Token}` },
      payload: { decision: "REJECTED", reason: "No" },
    });
    expect(shortReasonRes.statusCode).toBe(400);
    expect(ProblemDetailsSchema.parse(shortReasonRes.json()).code).toBe(
      APPEAL_ERROR_CODES.RESOLVE_REASON_REQUIRED,
    );

    // TA1 rejects C1 appeal with clear reason
    const rejectC1Res = await app.inject({
      method: "POST",
      url: `/api/v1/appeals/${appealC1Id}/resolve`,
      headers: { authorization: `Bearer ${ta1Token}` },
      payload: {
        decision: "REJECTED",
        reason: "Line 2 directly calls std::sort on the input array, violating C1.",
      },
    });
    expect(rejectC1Res.statusCode).toBe(200);
    const rejectBody = rejectC1Res.json() as {
      appeal: { status: string; taResponse: string; resolvedByName: string; resolvedAt: string };
      oldScore: number;
      newScore: number;
    };
    expect(rejectBody.appeal.status).toBe("REJECTED");
    expect(rejectBody.appeal.taResponse).toContain("Line 2 directly calls std::sort");
    expect(rejectBody.appeal.resolvedByName).toBe(DEMO_ACCOUNTS[1].fullName);
    expect(rejectBody.oldScore).toBe(3);
    expect(rejectBody.newScore).toBe(3);

    // Student 2 sees TA rejection reason on submission view
    const s2AfterReject = await app.inject({
      method: "GET",
      url: `/api/v1/submissions/${sub2Id}`,
      headers: { authorization: `Bearer ${student2Token}` },
    });
    const s2AfterRejectJson = s2AfterReject.json() as {
      finalScore: number;
      appeals: Array<{ constraintCode: string; status: string; taResponse: string }>;
    };
    expect(s2AfterRejectJson.finalScore).toBe(3);
    expect(s2AfterRejectJson.appeals[0]?.taResponse).toContain("Line 2 directly calls std::sort");

    // Student 2 tries to reopen / re-appeal C1 -> 409 APPEAL_ALREADY_EXISTS (FAQ-14)
    const reopenRes = await app.inject({
      method: "POST",
      url: `/api/v1/submissions/${sub2Id}/appeals`,
      headers: { authorization: `Bearer ${student2Token}` },
      payload: {
        constraintCode: "C1",
        reason: "Please reconsider my C1 deduction again.",
      },
    });
    expect(reopenRes.statusCode).toBe(409);
    expect(ProblemDetailsSchema.parse(reopenRes.json()).code).toBe(
      APPEAL_ERROR_CODES.APPEAL_ALREADY_EXISTS,
    );

    // =========================================================================
    // STEP 5b: Student 2 appeals C2 -> TA Accepts with reason -> Score jumps 3 -> 7 + AuditLog
    // =========================================================================
    const appealC2Res = await app.inject({
      method: "POST",
      url: `/api/v1/submissions/${sub2Id}/appeals`,
      headers: { authorization: `Bearer ${student2Token}` },
      payload: {
        constraintCode: "C2",
        reason: "I should only be penalized under C1, not double-penalized under C2.",
      },
    });
    expect(appealC2Res.statusCode).toBe(201);
    const appealC2Id = (appealC2Res.json() as { appeal: { id: string } }).appeal.id;

    const acceptC2Res = await app.inject({
      method: "POST",
      url: `/api/v1/appeals/${appealC2Id}/resolve`,
      headers: { authorization: `Bearer ${ta1Token}` },
      payload: {
        decision: "ACCEPTED",
        reason: "Agreed: keeping C1 deduction only and restoring 4 points for C2.",
      },
    });
    expect(acceptC2Res.statusCode).toBe(200);
    const acceptBody = acceptC2Res.json() as {
      appeal: { status: string };
      grade: { finalScore: number };
      oldScore: number;
      newScore: number;
    };
    expect(acceptBody.appeal.status).toBe("ACCEPTED");
    expect(acceptBody.oldScore).toBe(3);
    expect(acceptBody.newScore).toBe(7);
    expect(acceptBody.grade.finalScore).toBe(7);

    // Student 2 sees updated published score = 7 and audit trail (who/when/why)
    const s2AfterAccept = await app.inject({
      method: "GET",
      url: `/api/v1/submissions/${sub2Id}`,
      headers: { authorization: `Bearer ${student2Token}` },
    });
    const s2AfterAcceptJson = s2AfterAccept.json() as {
      finalScore: number;
      gradeAuditHistory: Array<{
        action: string;
        actorId: string;
        actorName: string;
        reason: string;
        createdAt: string;
      }>;
    };
    expect(s2AfterAcceptJson.finalScore).toBe(7);
    const acceptAudit = s2AfterAcceptJson.gradeAuditHistory.find(
      (a) => a.action === "APPEAL_ACCEPTED",
    );
    expect(acceptAudit?.actorId).toBe(DEMO_ACCOUNTS[1].id);
    expect(acceptAudit?.actorName).toBe(DEMO_ACCOUNTS[1].fullName);
    expect(acceptAudit?.reason).toContain("restoring 4 points for C2");
    expect(acceptAudit?.createdAt).toBeTruthy();

    // TA1 manual post-publish grade override (FAQ-12 & FAQ-14 part 2)
    const overrideRes = await app.inject({
      method: "POST",
      url: `/api/v1/labs/${lab.id}/submissions/${sub2Id}/grade-override`,
      headers: { authorization: `Bearer ${ta1Token}` },
      payload: {
        finalScore: 8.5,
        reason: "Manual TA adjustment after office-hours review per FAQ-12.",
      },
    });
    expect(overrideRes.statusCode).toBe(200);
    const overrideJson = overrideRes.json() as {
      grade: { finalScore: number; isManualOverride: boolean; overrideReason: string };
      oldScore: number;
    };
    expect(overrideJson.oldScore).toBe(7);
    expect(overrideJson.grade.finalScore).toBe(8.5);
    expect(overrideJson.grade.isManualOverride).toBe(true);
    expect(overrideJson.grade.overrideReason).toContain("FAQ-12");

    // =========================================================================
    // STEP 6: Student 1 tries to appeal Student 2's submission -> 403 NOT_SUBMISSION_OWNER
    // =========================================================================
    const crossAfterPub = await app.inject({
      method: "POST",
      url: `/api/v1/submissions/${sub2Id}/appeals`,
      headers: { authorization: `Bearer ${student1Token}` },
      payload: {
        constraintCode: "C1",
        reason: "Student 1 trying to appeal Student 2's published grade.",
      },
    });
    expect(crossAfterPub.statusCode).toBe(403);
    expect(crossAfterPub.headers["content-type"]).toContain("application/problem+json");
    expect(ProblemDetailsSchema.parse(crossAfterPub.json()).code).toBe(
      APPEAL_ERROR_CODES.NOT_SUBMISSION_OWNER,
    );
  });

  it("enforces 7-day appeal window (409 APPEAL_WINDOW_CLOSED), short reason (400), missing deduction (404), and double-resolve (409)", async () => {
    const lab = await repo.createLab({
      classId: DEMO_CLASSES.CLASS_A.id,
      title: "Window & Edge Cases Lab",
      statementMd: "Test statement",
      opensAt: new Date("2026-12-01T00:00:00.000Z"),
      dueAt: new Date("2026-12-05T00:00:00.000Z"),
      cpuTimeLimitSeconds: 1,
      memoryLimitMb: 256,
      testCases: [{ orderIndex: 0, input: "1\n", expectedOutput: "1\n", isSample: true }],
      constraints: [
        { code: "C1", type: "FORBIDDEN_LIST", description: "Do not call std::sort", deduction: 3 },
      ],
    });
    const sub = await repo.createCountedSubmission({
      labId: lab.id,
      studentId: DEMO_ACCOUNTS[3].id,
      idempotencyKey: "55555555-5555-4555-8555-555555555555",
      sourceCode: "int main() { return 0; }\n",
      codeSha256: "sha-edge",
      codeByteLength: 25,
      receivedAt: new Date("2026-12-02T00:00:00.000Z"),
    });
    await repo.saveJudgeResultOnce({
      submissionId: sub.id,
      labId: lab.id,
      overallVerdict: "AC",
      testResults: [],
      completedAt: "2026-12-02T00:00:02.000Z",
    });
    await repo.saveReviewQueueFindings([
      {
        labId: lab.id,
        submissionId: sub.id,
        studentId: sub.studentId,
        constraintId: "C1",
        source: "HARD_RULE",
        verdict: "violation",
        evidence: [{ line: 1, text: "int main() { return 0; }" }],
        reason: "Violated C1",
        model: "hard-rule",
        promptVersion: "v1",
        isSampledPass: false,
        taDecision: "APPROVED_VIOLATION",
      },
    ]);
    await repo.markLabPublished(lab.id, new Date("2026-12-10T00:00:00.000Z"), DEMO_ACCOUNTS[1].id);

    const app = await buildApp({ authRepo, repo, clock: () => now, jwtSecret: JWT_SECRET });
    const student1Token = await login(app, DEMO_ACCOUNTS[3].email, DEMO_ACCOUNTS[3].password);

    // `now` is 2026-12-22 (> 7 days after 2026-12-10) -> 409 APPEAL_WINDOW_CLOSED
    const expiredRes = await app.inject({
      method: "POST",
      url: `/api/v1/submissions/${sub.id}/appeals`,
      headers: { authorization: `Bearer ${student1Token}` },
      payload: { constraintCode: "C1", reason: "Submitting after 7 days window." },
    });
    expect(expiredRes.statusCode).toBe(409);
    expect(ProblemDetailsSchema.parse(expiredRes.json()).code).toBe(
      APPEAL_ERROR_CODES.APPEAL_WINDOW_CLOSED,
    );

    // Move clock inside 7-day window (2026-12-12)
    now = new Date("2026-12-12T00:00:00.000Z");
    const freshStudent1Token = await login(app, DEMO_ACCOUNTS[3].email, DEMO_ACCOUNTS[3].password);
    const freshTa1Token = await login(app, DEMO_ACCOUNTS[1].email, DEMO_ACCOUNTS[1].password);

    // Reason too short -> 400 APPEAL_REASON_TOO_SHORT
    const shortRes = await app.inject({
      method: "POST",
      url: `/api/v1/submissions/${sub.id}/appeals`,
      headers: { authorization: `Bearer ${freshStudent1Token}` },
      payload: { constraintCode: "C1", reason: "no" },
    });
    expect(shortRes.statusCode).toBe(400);
    expect(ProblemDetailsSchema.parse(shortRes.json()).code).toBe(
      APPEAL_ERROR_CODES.APPEAL_REASON_TOO_SHORT,
    );

    // Unknown constraintCode -> 404 DEDUCTION_NOT_FOUND
    const missingDedRes = await app.inject({
      method: "POST",
      url: `/api/v1/submissions/${sub.id}/appeals`,
      headers: { authorization: `Bearer ${freshStudent1Token}` },
      payload: { constraintCode: "C99", reason: "This constraint does not exist." },
    });
    expect(missingDedRes.statusCode).toBe(404);
    expect(ProblemDetailsSchema.parse(missingDedRes.json()).code).toBe(
      APPEAL_ERROR_CODES.DEDUCTION_NOT_FOUND,
    );

    // Valid appeal -> resolve once -> second resolve returns 409 APPEAL_ALREADY_RESOLVED
    const okAppeal = await app.inject({
      method: "POST",
      url: `/api/v1/submissions/${sub.id}/appeals`,
      headers: { authorization: `Bearer ${freshStudent1Token}` },
      payload: { constraintCode: "C1", reason: "Valid appeal inside 7-day window." },
    });
    expect(okAppeal.statusCode).toBe(201);
    const appealId = (okAppeal.json() as { appeal: { id: string } }).appeal.id;

    const firstResolve = await app.inject({
      method: "POST",
      url: `/api/v1/appeals/${appealId}/resolve`,
      headers: { authorization: `Bearer ${freshTa1Token}` },
      payload: { decision: "REJECTED", reason: "Confirmed violation after manual check." },
    });
    expect(firstResolve.statusCode).toBe(200);

    const secondResolve = await app.inject({
      method: "POST",
      url: `/api/v1/appeals/${appealId}/resolve`,
      headers: { authorization: `Bearer ${freshTa1Token}` },
      payload: { decision: "ACCEPTED", reason: "Trying to resolve twice." },
    });
    expect(secondResolve.statusCode).toBe(409);
    expect(ProblemDetailsSchema.parse(secondResolve.json()).code).toBe(
      APPEAL_ERROR_CODES.APPEAL_ALREADY_RESOLVED,
    );
  });
});
