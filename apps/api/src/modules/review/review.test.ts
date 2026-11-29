import { beforeEach, describe, expect, it } from "vitest";
import { ProblemDetailsSchema } from "@leetkob/contracts";
import { buildApp } from "../../app.js";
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
});
