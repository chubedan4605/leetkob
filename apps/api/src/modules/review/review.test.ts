import { beforeEach, describe, expect, it } from "vitest";
import { ProblemDetailsSchema } from "@leetkob/contracts";
import { buildApp } from "../../app.js";
import { createSeededRng } from "../../domain/pass-sampler.js";
import { InMemoryAuthRepository } from "../auth/auth.repository.js";
import { DEMO_ACCOUNTS, DEMO_CLASSES, seedInMemoryDemoAccounts } from "../auth/test-accounts.js";
import { InMemorySubmissionsRepository } from "../submissions/submissions.repository.js";

const JWT_SECRET = "review-test-jwt-secret-32-chars-minimum";

describe("PA#3 T10 — TA Review Queue Decisions, Unsure Evidence Rule & Publish Guard", () => {
  let authRepo: InMemoryAuthRepository;
  let repo: InMemorySubmissionsRepository;
  let now: Date;

  beforeEach(() => {
    authRepo = new InMemoryAuthRepository();
    repo = new InMemorySubmissionsRepository();
    now = new Date("2026-12-01T12:00:00.000Z"); // after lab dueAt so publish checks queue strictly
    seedInMemoryDemoAccounts(authRepo, repo);
  });

  async function login(app: Awaited<ReturnType<typeof buildApp>>, email: string, password: string) {
    const res = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      payload: { email, password },
    });
    return (res.json() as { accessToken: string }).accessToken;
  }

  it("requires evidenceLine for unsure->violation (FAQ-09), blocks TA2/Student (403), and blocks Publish while PENDING (FAQ-12)", async () => {
    const lab = await repo.createLab({
      classId: DEMO_CLASSES.CLASS_A.id,
      title: "sort-merge",
      statementMd: "Implement merge sort.",
      opensAt: new Date("2026-11-28T00:00:00.000Z"),
      dueAt: new Date("2026-11-30T23:59:59.000Z"),
      cpuTimeLimitSeconds: 1,
      memoryLimitMb: 256,
      testCases: [{ orderIndex: 0, input: "1\n1\n", expectedOutput: "1\n", isSample: true }],
      constraints: [
        {
          code: "C1",
          type: "FORBIDDEN_LIST",
          description: "Do not call `std::sort`.",
          deduction: 3,
        },
        {
          code: "C2",
          type: "SEMANTIC",
          description: "Sort with a merge sort you wrote yourself.",
          deduction: 4,
        },
      ],
    });

    const sub = await repo.createCountedSubmission({
      labId: lab.id,
      studentId: DEMO_ACCOUNTS[3].id,
      idempotencyKey: "11111111-1111-4111-8111-111111111119",
      sourceCode: "#include <iostream>\nvoid bubble() {}\nint main() { bubble(); return 0; }\n",
      codeSha256: "abc",
      codeByteLength: 64,
      receivedAt: new Date("2026-11-29T10:00:00.000Z"),
    });

    const [llmViolation, unsureItem] = await repo.saveReviewQueueFindings([
      {
        labId: lab.id,
        submissionId: sub.id,
        studentId: sub.studentId,
        constraintId: "C1",
        source: "LLM",
        verdict: "violation",
        evidence: [{ line: 2, text: "void bubble() {}" }],
        reason: "Suspected violation",
        model: "gemini-3.1-flash-lite",
        promptVersion: "v1",
        isSampledPass: false,
        taDecision: "PENDING",
      },
      {
        labId: lab.id,
        submissionId: sub.id,
        studentId: sub.studentId,
        constraintId: "C2",
        source: "LLM",
        verdict: "unsure",
        unsureReason: "TIMEOUT",
        evidence: [],
        reason: "Model timed out",
        model: "gemini-3.1-flash-lite",
        promptVersion: "v1",
        isSampledPass: false,
        taDecision: "PENDING",
      },
    ]);

    const app = await buildApp({ authRepo, repo, clock: () => now, jwtSecret: JWT_SECRET });
    const ta1Token = await login(app, DEMO_ACCOUNTS[1].email, DEMO_ACCOUNTS[1].password);
    const ta2Token = await login(app, DEMO_ACCOUNTS[2].email, DEMO_ACCOUNTS[2].password);
    const studentToken = await login(app, DEMO_ACCOUNTS[3].email, DEMO_ACCOUNTS[3].password);

    // 1. Publish MUST be refused while any verdict is PENDING (Criterion 5 / Syllabus Rule)
    const blockedPublish = await app.inject({
      method: "POST",
      url: `/api/v1/labs/${lab.id}/publish`,
      headers: { authorization: `Bearer ${ta1Token}` },
    });
    expect(blockedPublish.statusCode).toBe(409);
    expect(ProblemDetailsSchema.parse(blockedPublish.json()).code).toBe("REVIEW_QUEUE_NOT_EMPTY");

    // 2. TA2 (Class B) & Student1 MUST be rejected with 403
    const ta2Decide = await app.inject({
      method: "POST",
      url: `/api/v1/findings/${llmViolation!.id}/decision`,
      headers: { authorization: `Bearer ${ta2Token}` },
      payload: { decision: "REJECTED" },
    });
    expect(ta2Decide.statusCode).toBe(403);
    expect(ProblemDetailsSchema.parse(ta2Decide.json()).code).toBe("NOT_CLASS_TA");

    const studentDecide = await app.inject({
      method: "POST",
      url: `/api/v1/findings/${llmViolation!.id}/decision`,
      headers: { authorization: `Bearer ${studentToken}` },
      payload: { decision: "REJECTED" },
    });
    expect(studentDecide.statusCode).toBe(403);

    // 3. Unsure -> APPROVED_VIOLATION without evidenceLine MUST fail 400 (FAQ-09)
    const missingLine = await app.inject({
      method: "POST",
      url: `/api/v1/findings/${unsureItem!.id}/decision`,
      headers: { authorization: `Bearer ${ta1Token}` },
      payload: { decision: "APPROVED_VIOLATION" },
    });
    expect(missingLine.statusCode).toBe(400);
    expect(ProblemDetailsSchema.parse(missingLine.json()).code).toBe("EVIDENCE_LINE_REQUIRED");

    // 4. TA1 resolves both items cleanly
    const ok1 = await app.inject({
      method: "POST",
      url: `/api/v1/findings/${llmViolation!.id}/decision`,
      headers: { authorization: `Bearer ${ta1Token}` },
      payload: { decision: "REJECTED" },
    });
    expect(ok1.statusCode).toBe(200);

    const ok2 = await app.inject({
      method: "POST",
      url: `/api/v1/findings/${unsureItem!.id}/decision`,
      headers: { authorization: `Bearer ${ta1Token}` },
      payload: { decision: "APPROVED_VIOLATION", evidenceLine: 2 },
    });
    expect(ok2.statusCode).toBe(200);
    const updatedUnsure = (
      ok2.json() as {
        finding: { taDecision: string; evidence: Array<{ line: number; text: string }> };
      }
    ).finding;
    expect(updatedUnsure.taDecision).toBe("APPROVED_VIOLATION");
    expect(updatedUnsure.evidence[0]).toEqual({ line: 2, text: "void bubble() {}" });

    // 5. After ALL verdicts are reviewed, Publish succeeds
    const pubOk = await app.inject({
      method: "POST",
      url: `/api/v1/labs/${lab.id}/publish`,
      headers: { authorization: `Bearer ${ta1Token}` },
    });
    expect(pubOk.statusCode).toBe(200);
  });

  it("samples random ceil(10%) of pass verdicts with a fixed seed (not first ones) and blocks Publish until reviewed (PA#4 Criterion 4)", async () => {
    const lab = await repo.createLab({
      classId: DEMO_CLASSES.CLASS_A.id,
      title: "sort-merge-sampling",
      statementMd: "Implement merge sort.",
      opensAt: new Date("2026-11-28T00:00:00.000Z"),
      dueAt: new Date("2026-11-30T23:59:59.000Z"),
      cpuTimeLimitSeconds: 1,
      memoryLimitMb: 256,
      testCases: [{ orderIndex: 0, input: "1\n1\n", expectedOutput: "1\n", isSample: true }],
      constraints: [
        {
          code: "C1",
          type: "SEMANTIC",
          description: "Sort with a merge sort you wrote yourself.",
          deduction: 4,
        },
      ],
    });

    const submissionIds: string[] = [];
    for (let i = 0; i < 21; i++) {
      const sub = await repo.createCountedSubmission({
        labId: lab.id,
        studentId: DEMO_ACCOUNTS[3].id,
        idempotencyKey: `22222222-2222-4222-8222-${String(i + 1).padStart(12, "0")}`,
        sourceCode: `// submission ${i + 1}\nint main() { return 0; }\n`,
        codeSha256: `sha-${i + 1}`,
        codeByteLength: 40,
        receivedAt: new Date(Date.UTC(2026, 10, 29, 10, i, 0)),
      });
      submissionIds.push(sub.id);
      await repo.saveReviewQueueFindings([
        {
          labId: lab.id,
          submissionId: sub.id,
          studentId: sub.studentId,
          constraintId: "C1",
          source: "LLM",
          verdict: "pass",
          evidence: [],
          reason: "Valid merge sort implementation.",
          model: "gemini-3.1-flash-lite",
          promptVersion: "v1",
          isSampledPass: false,
          taDecision: "APPROVED_PASS",
        },
      ]);
    }

    const app = await buildApp({
      authRepo,
      repo,
      clock: () => now,
      jwtSecret: JWT_SECRET,
      passSampleRng: createSeededRng(20261202),
    });
    const ta1Token = await login(app, DEMO_ACCOUNTS[1].email, DEMO_ACCOUNTS[1].password);

    // Trigger review queue -> server draws random ceil(21 * 0.1) = 3 pass verdicts
    const queueRes = await app.inject({
      method: "GET",
      url: `/api/v1/labs/${lab.id}/review-queue`,
      headers: { authorization: `Bearer ${ta1Token}` },
    });
    expect(queueRes.statusCode).toBe(200);
    const queue = queueRes.json() as {
      pendingCount: number;
      sampledPassCount: number;
      items: Array<{
        id: string;
        submissionId: string;
        isSampledPass: boolean;
        taDecision: string;
      }>;
    };

    const sampledItems = queue.items.filter((item) => item.isSampledPass);
    expect(queue.sampledPassCount).toBe(3);
    expect(sampledItems).toHaveLength(3);
    expect(queue.pendingCount).toBe(3);

    // Sampled passes MUST NOT simply be the first 3 submissions
    const sampledSubIds = sampledItems.map((item) => item.submissionId).sort();
    const firstThreeSubIds = submissionIds.slice(0, 3).sort();
    expect(sampledSubIds).not.toEqual(firstThreeSubIds);

    // Direct Publish MUST be refused while sampled pass verdicts remain unreviewed
    const blockedPub = await app.inject({
      method: "POST",
      url: `/api/v1/labs/${lab.id}/publish`,
      headers: { authorization: `Bearer ${ta1Token}` },
    });
    expect(blockedPub.statusCode).toBe(409);
    expect(ProblemDetailsSchema.parse(blockedPub.json()).code).toBe("REVIEW_QUEUE_NOT_EMPTY");

    // Once TA approves all 3 sampled passes, Publish succeeds
    for (const sampled of sampledItems) {
      const dec = await app.inject({
        method: "POST",
        url: `/api/v1/findings/${sampled.id}/decision`,
        headers: { authorization: `Bearer ${ta1Token}` },
        payload: { decision: "APPROVED_PASS" },
      });
      expect(dec.statusCode).toBe(200);
    }

    const okPub = await app.inject({
      method: "POST",
      url: `/api/v1/labs/${lab.id}/publish`,
      headers: { authorization: `Bearer ${ta1Token}` },
    });
    expect(okPub.statusCode).toBe(200);
  });

  it("refuses direct Publish requests for TA with pending reviews, Student, and TA of another class, and reveals deductions ONLY after Publish (PA#4 Criterion 4)", async () => {
    const lab = await repo.createLab({
      classId: DEMO_CLASSES.CLASS_A.id,
      title: "sort-merge-publish-gate",
      statementMd: "Implement merge sort.",
      opensAt: new Date("2026-11-28T00:00:00.000Z"),
      dueAt: new Date("2026-12-05T23:59:59.000Z"), // Still before dueAt!
      cpuTimeLimitSeconds: 1,
      memoryLimitMb: 256,
      testCases: [{ orderIndex: 0, input: "1\n1\n", expectedOutput: "1\n", isSample: true }],
      constraints: [
        {
          code: "C1",
          type: "FORBIDDEN_LIST",
          description: "Do not call `std::sort`.",
          deduction: 3,
        },
        {
          code: "C2",
          type: "SEMANTIC",
          description: "Sort with a merge sort you wrote yourself.",
          deduction: 4,
        },
      ],
    });

    const sub = await repo.createCountedSubmission({
      labId: lab.id,
      studentId: DEMO_ACCOUNTS[3].id,
      idempotencyKey: "33333333-3333-4333-8333-333333333333",
      sourceCode: "#include <algorithm>\nint main() { std::sort(a, a+n); }\n",
      codeSha256: "sha-pub-gate",
      codeByteLength: 55,
      receivedAt: new Date("2026-11-29T10:00:00.000Z"),
    });
    await repo.saveJudgeResultOnce({
      submissionId: sub.id,
      labId: lab.id,
      overallVerdict: "AC",
      testResults: [
        {
          testCaseId: lab.testCases![0]!.testCaseId,
          orderIndex: 0,
          verdict: "AC",
          cpuTimeMs: 5,
          memoryKb: 1024,
        },
      ],
      completedAt: new Date("2026-11-29T10:00:02.000Z").toISOString(),
    });

    const [c1Finding, c2Finding] = await repo.saveReviewQueueFindings([
      {
        labId: lab.id,
        submissionId: sub.id,
        studentId: sub.studentId,
        constraintId: "C1",
        source: "HARD_RULE",
        verdict: "violation",
        evidence: [{ line: 2, text: "int main() { std::sort(a, a+n); }" }],
        reason: "Direct call to std::sort.",
        model: "hard-rule",
        promptVersion: "v1",
        isSampledPass: false,
        taDecision: "PENDING",
      },
      {
        labId: lab.id,
        submissionId: sub.id,
        studentId: sub.studentId,
        constraintId: "C2",
        source: "LLM",
        verdict: "violation",
        evidence: [{ line: 2, text: "int main() { std::sort(a, a+n); }" }],
        reason: "Did not implement merge sort.",
        model: "gemini-3.1-flash-lite",
        promptVersion: "v1",
        isSampledPass: false,
        taDecision: "PENDING",
      },
    ]);

    const app = await buildApp({ authRepo, repo, clock: () => now, jwtSecret: JWT_SECRET });
    const ta1Token = await login(app, DEMO_ACCOUNTS[1].email, DEMO_ACCOUNTS[1].password);
    const ta2Token = await login(app, DEMO_ACCOUNTS[2].email, DEMO_ACCOUNTS[2].password);
    const studentToken = await login(app, DEMO_ACCOUNTS[3].email, DEMO_ACCOUNTS[3].password);

    // Direct request 1: TA of class while reviews pending (even before dueAt) -> 409 REVIEW_QUEUE_NOT_EMPTY
    const pubPending = await app.inject({
      method: "POST",
      url: `/api/v1/labs/${lab.id}/publish`,
      headers: { authorization: `Bearer ${ta1Token}` },
    });
    expect(pubPending.statusCode).toBe(409);
    expect(ProblemDetailsSchema.parse(pubPending.json()).code).toBe("REVIEW_QUEUE_NOT_EMPTY");

    // Direct request 2: Student -> 403 FORBIDDEN_ROLE
    const pubStudent = await app.inject({
      method: "POST",
      url: `/api/v1/labs/${lab.id}/publish`,
      headers: { authorization: `Bearer ${studentToken}` },
    });
    expect(pubStudent.statusCode).toBe(403);
    expect(ProblemDetailsSchema.parse(pubStudent.json()).code).toBe("FORBIDDEN_ROLE");

    // Direct request 3: TA of another class -> 403 NOT_CLASS_TA
    const pubOtherTa = await app.inject({
      method: "POST",
      url: `/api/v1/labs/${lab.id}/publish`,
      headers: { authorization: `Bearer ${ta2Token}` },
    });
    expect(pubOtherTa.statusCode).toBe(403);
    expect(ProblemDetailsSchema.parse(pubOtherTa.json()).code).toBe("NOT_CLASS_TA");

    // TA approves C1 (-3) and rejects C2 (no deduction)
    await app.inject({
      method: "POST",
      url: `/api/v1/findings/${c1Finding!.id}/decision`,
      headers: { authorization: `Bearer ${ta1Token}` },
      payload: { decision: "APPROVED_VIOLATION" },
    });
    await app.inject({
      method: "POST",
      url: `/api/v1/findings/${c2Finding!.id}/decision`,
      headers: { authorization: `Bearer ${ta1Token}` },
      payload: { decision: "REJECTED" },
    });

    // BEFORE Publish: student MUST NOT see deductions or final score
    const beforeSubRes = await app.inject({
      method: "GET",
      url: `/api/v1/submissions/${sub.id}`,
      headers: { authorization: `Bearer ${studentToken}` },
    });
    expect(beforeSubRes.statusCode).toBe(200);
    const beforeBody = beforeSubRes.json() as Record<string, unknown>;
    expect(beforeBody).not.toHaveProperty("publishedDeductions");
    expect(beforeBody).not.toHaveProperty("finalScore");
    expect(beforeBody).not.toHaveProperty("deduction");

    // Advance clock past dueAt, refresh tokens, and Publish -> 200 OK
    now = new Date("2026-12-06T00:00:00.000Z");
    const freshTa1Token = await login(app, DEMO_ACCOUNTS[1].email, DEMO_ACCOUNTS[1].password);
    const freshStudentToken = await login(app, DEMO_ACCOUNTS[3].email, DEMO_ACCOUNTS[3].password);
    const pubOk = await app.inject({
      method: "POST",
      url: `/api/v1/labs/${lab.id}/publish`,
      headers: { authorization: `Bearer ${freshTa1Token}` },
    });
    expect(pubOk.statusCode).toBe(200);

    // AFTER Publish: student NOW sees ONLY TA-approved deductions and final score (10 - 3 = 7)
    const afterSubRes = await app.inject({
      method: "GET",
      url: `/api/v1/submissions/${sub.id}`,
      headers: { authorization: `Bearer ${freshStudentToken}` },
    });
    expect(afterSubRes.statusCode).toBe(200);
    const afterBody = afterSubRes.json() as {
      published: boolean;
      finalScore: number;
      totalDeduction: number;
      publishedDeductions: Array<{ constraintCode: string; deduction: number }>;
    };
    expect(afterBody.published).toBe(true);
    expect(afterBody.totalDeduction).toBe(3);
    expect(afterBody.finalScore).toBe(7);
    expect(afterBody.publishedDeductions).toHaveLength(1);
    expect(afterBody.publishedDeductions[0]?.constraintCode).toBe("C1");
    expect(afterBody.publishedDeductions[0]?.deduction).toBe(3);
  });

  it("allows class TA to close lab early (POST /close), blocks Student/TA2 (403), and persists Grade + AuditLog transactionally on Publish (PA5-T02)", async () => {
    const lab = await repo.createLab({
      classId: DEMO_CLASSES.CLASS_A.id,
      title: "sort-merge-close-early",
      statementMd: "Implement merge sort.",
      opensAt: new Date("2026-11-28T00:00:00.000Z"),
      dueAt: new Date("2026-12-10T23:59:59.000Z"), // Future deadline relative to `now` (2026-12-01)
      cpuTimeLimitSeconds: 1,
      memoryLimitMb: 256,
      testCases: [
        { orderIndex: 0, input: "3\n3 1 2\n", expectedOutput: "1 2 3\n", isSample: false },
      ],
      constraints: [
        {
          code: "C1",
          type: "FORBIDDEN_LIST",
          description: "Do not call `std::sort`.",
          deduction: 3,
        },
      ],
    });

    const sub = await repo.createCountedSubmission({
      labId: lab.id,
      studentId: DEMO_ACCOUNTS[3].id,
      idempotencyKey: "44444444-4444-4444-8444-444444444444",
      sourceCode: "int main() { std::sort(a, a+n); }\n",
      codeSha256: "sha-close",
      codeByteLength: 35,
      receivedAt: new Date("2026-12-01T10:00:00.000Z"),
    });
    await repo.saveJudgeResultOnce({
      submissionId: sub.id,
      labId: lab.id,
      overallVerdict: "AC",
      testResults: [
        {
          testCaseId: lab.testCases![0]!.testCaseId,
          orderIndex: 0,
          verdict: "AC",
          cpuTimeMs: 12,
          memoryKb: 2048,
        },
      ],
      completedAt: new Date("2026-12-01T10:00:05.000Z").toISOString(),
    });
    const [finding] = await repo.saveReviewQueueFindings([
      {
        labId: lab.id,
        submissionId: sub.id,
        studentId: sub.studentId,
        constraintId: "C1",
        source: "HARD_RULE",
        verdict: "violation",
        evidence: [{ line: 1, text: "int main() { std::sort(a, a+n); }" }],
        reason: "Used std::sort",
        model: "hard-rule",
        promptVersion: "v1",
        isSampledPass: false,
        taDecision: "PENDING",
      },
    ]);

    const app = await buildApp({ authRepo, repo, clock: () => now, jwtSecret: JWT_SECRET });
    const ta1Token = await login(app, DEMO_ACCOUNTS[1].email, DEMO_ACCOUNTS[1].password);
    const ta2Token = await login(app, DEMO_ACCOUNTS[2].email, DEMO_ACCOUNTS[2].password);
    const studentToken = await login(app, DEMO_ACCOUNTS[3].email, DEMO_ACCOUNTS[3].password);

    // Approve finding first
    await app.inject({
      method: "POST",
      url: `/api/v1/findings/${finding!.id}/decision`,
      headers: { authorization: `Bearer ${ta1Token}` },
      payload: { decision: "APPROVED_VIOLATION" },
    });

    // Publish before dueAt fails with 409 DEADLINE_NOT_PASSED
    const earlyPub = await app.inject({
      method: "POST",
      url: `/api/v1/labs/${lab.id}/publish`,
      headers: { authorization: `Bearer ${ta1Token}` },
    });
    expect(earlyPub.statusCode).toBe(409);
    expect(ProblemDetailsSchema.parse(earlyPub.json()).code).toBe("DEADLINE_NOT_PASSED");

    // Student & TA2 cannot close lab early -> 403
    const studentClose = await app.inject({
      method: "POST",
      url: `/api/v1/labs/${lab.id}/close`,
      headers: { authorization: `Bearer ${studentToken}` },
    });
    expect(studentClose.statusCode).toBe(403);

    const ta2Close = await app.inject({
      method: "POST",
      url: `/api/v1/labs/${lab.id}/close`,
      headers: { authorization: `Bearer ${ta2Token}` },
    });
    expect(ta2Close.statusCode).toBe(403);

    // TA1 closes lab early -> dueAt becomes `now`, and Publish immediately succeeds
    const ta1Close = await app.inject({
      method: "POST",
      url: `/api/v1/labs/${lab.id}/close`,
      headers: { authorization: `Bearer ${ta1Token}` },
    });
    expect(ta1Close.statusCode).toBe(200);

    // Advance 1 second so now > dueAt, or close sets dueAt <= now
    const pubRes = await app.inject({
      method: "POST",
      url: `/api/v1/labs/${lab.id}/publish`,
      headers: { authorization: `Bearer ${ta1Token}` },
    });
    expect(pubRes.statusCode).toBe(200);
    const pubJson = pubRes.json() as { gradedCount: number; idempotentReplay: boolean };
    expect(pubJson.idempotentReplay).toBe(false);
    expect(pubJson.gradedCount).toBe(1);

    // Persisted Grade row and AuditLog exist
    const grade = await repo.findGradeBySubmissionId(sub.id);
    expect(grade).not.toBeNull();
    expect(grade?.finalScore).toBe(7);

    const logs = await repo.listAuditLogsForEntity("Lab", lab.id);
    expect(logs.some((l) => l.action === "LAB_CLOSED_EARLY")).toBe(true);
    expect(logs.some((l) => l.action === "LAB_PUBLISHED")).toBe(true);

    // Replay publish is idempotent
    const replay = await app.inject({
      method: "POST",
      url: `/api/v1/labs/${lab.id}/publish`,
      headers: { authorization: `Bearer ${ta1Token}` },
    });
    expect(replay.statusCode).toBe(200);
    expect((replay.json() as { idempotentReplay: boolean }).idempotentReplay).toBe(true);

    // Student sees per-test verdicts (without hidden input/output) + persisted grade
    const subRes = await app.inject({
      method: "GET",
      url: `/api/v1/submissions/${sub.id}`,
      headers: { authorization: `Bearer ${studentToken}` },
    });
    expect(subRes.statusCode).toBe(200);
    const subBody = subRes.json() as {
      finalScore: number;
      testResults: Array<Record<string, unknown>>;
    };
    expect(subBody.finalScore).toBe(7);
    expect(subBody.testResults).toHaveLength(1);
    expect(subBody.testResults[0]?.verdict).toBe("AC");
    expect(subBody.testResults[0]).not.toHaveProperty("input");
    expect(subBody.testResults[0]).not.toHaveProperty("expectedOutput");
  });
});

describe("PA#6 F8 — review decisions are locked after Publish (FAQ-12, FAQ-13)", () => {
  let authRepo: InMemoryAuthRepository;
  let repo: InMemorySubmissionsRepository;
  const now = new Date("2026-12-01T12:00:00.000Z");

  beforeEach(() => {
    authRepo = new InMemoryAuthRepository();
    repo = new InMemorySubmissionsRepository();
    seedInMemoryDemoAccounts(authRepo, repo);
  });

  async function login(app: Awaited<ReturnType<typeof buildApp>>, email: string, password: string) {
    const res = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      payload: { email, password },
    });
    return (res.json() as { accessToken: string }).accessToken;
  }

  it("accepts a decision before Publish and refuses one after Publish with 409, leaving the finding unchanged", async () => {
    const lab = await repo.createLab({
      classId: DEMO_CLASSES.CLASS_A.id,
      title: "sort-merge-locked",
      statementMd: "Implement merge sort.",
      opensAt: new Date("2026-11-28T00:00:00.000Z"),
      dueAt: new Date("2026-11-30T23:59:59.000Z"),
      cpuTimeLimitSeconds: 1,
      memoryLimitMb: 256,
      testCases: [{ orderIndex: 0, input: "1\n1\n", expectedOutput: "1\n", isSample: true }],
      constraints: [
        {
          code: "C1",
          type: "FORBIDDEN_LIST",
          description: "Do not call `std::sort`.",
          deduction: 3,
        },
      ],
    });
    const sub = await repo.createCountedSubmission({
      labId: lab.id,
      studentId: DEMO_ACCOUNTS[3].id,
      idempotencyKey: "66666666-6666-4666-8666-666666666661",
      sourceCode: "int main() { std::sort(a, a+n); }\n",
      codeSha256: "sha-locked",
      codeByteLength: 35,
      receivedAt: new Date("2026-11-29T10:00:00.000Z"),
    });
    await repo.saveJudgeResultOnce({
      submissionId: sub.id,
      labId: lab.id,
      overallVerdict: "AC",
      testResults: [
        {
          testCaseId: lab.testCases![0]!.testCaseId,
          orderIndex: 0,
          verdict: "AC",
          cpuTimeMs: 5,
          memoryKb: 1024,
        },
      ],
      completedAt: new Date("2026-11-29T10:00:02.000Z").toISOString(),
    });
    const [finding] = await repo.saveReviewQueueFindings([
      {
        labId: lab.id,
        submissionId: sub.id,
        studentId: sub.studentId,
        constraintId: "C1",
        source: "HARD_RULE",
        verdict: "violation",
        evidence: [{ line: 1, text: "int main() { std::sort(a, a+n); }" }],
        reason: "Calls std::sort",
        model: "hard-rule",
        promptVersion: "v1",
        isSampledPass: false,
        taDecision: "PENDING",
      },
    ]);

    const app = await buildApp({ authRepo, repo, clock: () => now, jwtSecret: JWT_SECRET });
    const ta1Token = await login(app, DEMO_ACCOUNTS[1].email, DEMO_ACCOUNTS[1].password);
    const ta2Token = await login(app, DEMO_ACCOUNTS[2].email, DEMO_ACCOUNTS[2].password);
    const studentToken = await login(app, DEMO_ACCOUNTS[3].email, DEMO_ACCOUNTS[3].password);

    // Before Publish: the class TA's decision is accepted as today.
    const before = await app.inject({
      method: "POST",
      url: `/api/v1/findings/${finding!.id}/decision`,
      headers: { authorization: `Bearer ${ta1Token}` },
      payload: { decision: "APPROVED_VIOLATION" },
    });
    expect(before.statusCode).toBe(200);

    const pub = await app.inject({
      method: "POST",
      url: `/api/v1/labs/${lab.id}/publish`,
      headers: { authorization: `Bearer ${ta1Token}` },
    });
    expect(pub.statusCode).toBe(200);
    const snapshot = structuredClone(await repo.findReviewFindingById(finding!.id));
    expect(snapshot?.taDecision).toBe("APPROVED_VIOLATION");

    // After Publish: the same TA is refused with 409 and the finding stays as published.
    const after = await app.inject({
      method: "POST",
      url: `/api/v1/findings/${finding!.id}/decision`,
      headers: { authorization: `Bearer ${ta1Token}` },
      payload: { decision: "REJECTED" },
    });
    expect(after.statusCode).toBe(409);
    expect(after.headers["content-type"]).toContain("application/problem+json");
    const problem = ProblemDetailsSchema.parse(after.json());
    expect(problem.code).toBe("REVIEW_LOCKED_AFTER_PUBLISH");
    expect(problem.type).toContain("review-locked-after-publish");
    expect(await repo.findReviewFindingById(finding!.id)).toEqual(snapshot);

    // Role and class checks still answer first: student and other-class TA get 403.
    const studentAfter = await app.inject({
      method: "POST",
      url: `/api/v1/findings/${finding!.id}/decision`,
      headers: { authorization: `Bearer ${studentToken}` },
      payload: { decision: "REJECTED" },
    });
    expect(studentAfter.statusCode).toBe(403);
    const ta2After = await app.inject({
      method: "POST",
      url: `/api/v1/findings/${finding!.id}/decision`,
      headers: { authorization: `Bearer ${ta2Token}` },
      payload: { decision: "REJECTED" },
    });
    expect(ta2After.statusCode).toBe(403);
    expect(ProblemDetailsSchema.parse(ta2After.json()).code).toBe("NOT_CLASS_TA");
    expect(await repo.findReviewFindingById(finding!.id)).toEqual(snapshot);
  });

  it("still lets the class TA clear a late finding of a superseded submission after Publish", async () => {
    const lab = await repo.createLab({
      classId: DEMO_CLASSES.CLASS_A.id,
      title: "sort-merge-superseded",
      statementMd: "Implement merge sort.",
      opensAt: new Date("2026-11-28T00:00:00.000Z"),
      dueAt: new Date("2026-11-30T23:59:59.000Z"),
      cpuTimeLimitSeconds: 1,
      memoryLimitMb: 256,
      testCases: [{ orderIndex: 0, input: "1\n1\n", expectedOutput: "1\n", isSample: true }],
      constraints: [
        {
          code: "C1",
          type: "FORBIDDEN_LIST",
          description: "Do not call `std::sort`.",
          deduction: 3,
        },
      ],
    });
    const submit = async (key: string, receivedAt: string) => {
      const sub = await repo.createCountedSubmission({
        labId: lab.id,
        studentId: DEMO_ACCOUNTS[3].id,
        idempotencyKey: key,
        sourceCode: "int main() { std::sort(a, a+n); }\n",
        codeSha256: `sha-${key}`,
        codeByteLength: 35,
        receivedAt: new Date(receivedAt),
      });
      await repo.saveJudgeResultOnce({
        submissionId: sub.id,
        labId: lab.id,
        overallVerdict: "AC",
        testResults: [
          {
            testCaseId: lab.testCases![0]!.testCaseId,
            orderIndex: 0,
            verdict: "AC",
            cpuTimeMs: 5,
            memoryKb: 1024,
          },
        ],
        completedAt: new Date(receivedAt).toISOString(),
      });
      return sub;
    };
    const finding = (submissionId: string) => ({
      labId: lab.id,
      submissionId,
      studentId: DEMO_ACCOUNTS[3].id,
      constraintId: "C1",
      source: "HARD_RULE" as const,
      verdict: "violation" as const,
      evidence: [{ line: 1, text: "int main() { std::sort(a, a+n); }" }],
      reason: "Calls std::sort",
      model: "hard-rule",
      promptVersion: "v1",
      isSampledPass: false,
      taDecision: "PENDING" as const,
    });
    const oldSub = await submit("66666666-6666-4666-8666-666666666671", "2026-11-29T09:00:00.000Z");
    const countedSub = await submit(
      "66666666-6666-4666-8666-666666666672",
      "2026-11-29T10:00:00.000Z",
    );
    const [countedFinding] = await repo.saveReviewQueueFindings([finding(countedSub.id)]);

    const app = await buildApp({ authRepo, repo, clock: () => now, jwtSecret: JWT_SECRET });
    const ta1Token = await login(app, DEMO_ACCOUNTS[1].email, DEMO_ACCOUNTS[1].password);
    const decide = (id: string) =>
      app.inject({
        method: "POST",
        url: `/api/v1/findings/${id}/decision`,
        headers: { authorization: `Bearer ${ta1Token}` },
        payload: { decision: "REJECTED" },
      });

    expect((await decide(countedFinding!.id)).statusCode).toBe(200);
    const pub = await app.inject({
      method: "POST",
      url: `/api/v1/labs/${lab.id}/publish`,
      headers: { authorization: `Bearer ${ta1Token}` },
    });
    expect(pub.statusCode).toBe(200);

    // The checker job of the superseded submission lands after Publish.
    const [lateFinding] = await repo.saveReviewQueueFindings([finding(oldSub.id)]);
    expect((await decide(lateFinding!.id)).statusCode).toBe(200);
    expect((await repo.findReviewFindingById(lateFinding!.id))?.taDecision).toBe("REJECTED");

    // The counted submission's finding stays locked.
    expect((await decide(countedFinding!.id)).statusCode).toBe(409);
  });
});
