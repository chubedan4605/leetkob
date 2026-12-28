import { beforeEach, describe, expect, it } from "vitest";
import { ProblemDetailsSchema, SubmissionResponseSchema } from "@leetkob/contracts";
import { buildApp } from "../../app.js";
import { InMemorySubmissionsRepository } from "./submissions.repository.js";

const CLASS_ID = "11111111-1111-4111-8111-111111111111";
const LAB_ID = "22222222-2222-4222-8222-222222222222";
const ENROLLED_STUDENT_ID = "33333333-3333-4333-8333-333333333333";
const OTHER_STUDENT_ID = "44444444-4444-4444-8444-444444444444";
const CLASS_TA_ID = "55555555-5555-4555-8555-555555555555";
const IDEM_KEY_1 = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const IDEM_KEY_2 = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

describe("Contract: POST /api/v1/labs/:labId/submissions & Publish Gate", () => {
  let repo: InMemorySubmissionsRepository;
  let currentTime: Date;
  let enqueuedJobs: string[];

  beforeEach(() => {
    repo = new InMemorySubmissionsRepository();
    currentTime = new Date("2026-11-25T14:30:00.000Z");
    enqueuedJobs = [];

    repo.seedLab({
      id: LAB_ID,
      classId: CLASS_ID,
      title: "Lab 01 — Merge Sort",
      opensAt: new Date("2026-11-20T00:00:00.000Z"),
      dueAt: new Date("2026-11-25T15:00:00.000Z"),
      publishedAt: null,
      cpuTimeLimitSeconds: 1,
      memoryLimitMb: 256,
    });
    repo.seedMember(CLASS_ID, ENROLLED_STUDENT_ID, "STUDENT");
    repo.seedMember(CLASS_ID, CLASS_TA_ID, "TA");
  });

  it("creates counted submission (201), replays idempotently (200), and updates isCounted on resubmit (FAQ-02, D1)", async () => {
    const app = await buildApp({
      repo,
      clock: () => currentTime,
      queue: {
        async enqueueSubmission(job) {
          enqueuedJobs.push(job.submissionId);
        },
      },
    });

    const codeV1 = "#include <iostream>\nint main() { return 0; }";
    const res1 = await app.inject({
      method: "POST",
      url: `/api/v1/labs/${LAB_ID}/submissions`,
      headers: {
        authorization: `Bearer STUDENT:${ENROLLED_STUDENT_ID}`,
        "idempotency-key": IDEM_KEY_1,
      },
      payload: { sourceCode: codeV1, language: "cpp17" },
    });

    expect(res1.statusCode).toBe(201);
    const body1 = SubmissionResponseSchema.parse(res1.json());
    expect(body1.isCounted).toBe(true);
    expect(body1.idempotentReplay).toBe(false);
    expect(enqueuedJobs).toHaveLength(1);

    // Exact retry with same Idempotency-Key -> 200 OK, no duplicate job enqueued
    const replay = await app.inject({
      method: "POST",
      url: `/api/v1/labs/${LAB_ID}/submissions`,
      headers: {
        authorization: `Bearer STUDENT:${ENROLLED_STUDENT_ID}`,
        "idempotency-key": IDEM_KEY_1,
      },
      payload: { sourceCode: codeV1, language: "cpp17" },
    });
    expect(replay.statusCode).toBe(200);
    const replayBody = SubmissionResponseSchema.parse(replay.json());
    expect(replayBody.submissionId).toBe(body1.submissionId);
    expect(replayBody.idempotentReplay).toBe(true);
    expect(enqueuedJobs).toHaveLength(1);

    // Resubmit new code before deadline -> previous submission becomes isCounted = false (FAQ-02)
    const res2 = await app.inject({
      method: "POST",
      url: `/api/v1/labs/${LAB_ID}/submissions`,
      headers: {
        authorization: `Bearer STUDENT:${ENROLLED_STUDENT_ID}`,
        "idempotency-key": IDEM_KEY_2,
      },
      payload: { sourceCode: "int main() { return 1; }", language: "cpp17" },
    });
    expect(res2.statusCode).toBe(201);
    const prevRecord = await repo.findSubmissionById(body1.submissionId);
    expect(prevRecord?.isCounted).toBe(false);
  });

  it("rejects student from another class with RFC 9457 403 Problem Details (FAQ-01)", async () => {
    const app = await buildApp({ repo, clock: () => currentTime });

    const res = await app.inject({
      method: "POST",
      url: `/api/v1/labs/${LAB_ID}/submissions`,
      headers: {
        authorization: `Bearer STUDENT:${OTHER_STUDENT_ID}`,
        "idempotency-key": IDEM_KEY_1,
      },
      payload: { sourceCode: "int main() {}", language: "cpp17" },
    });

    expect(res.statusCode).toBe(403);
    expect(res.headers["content-type"]).toContain("application/problem+json");
    const problem = ProblemDetailsSchema.parse(res.json());
    expect(problem.code).toBe("NOT_CLASS_MEMBER");
  });

  it("rejects submissions after server deadline with RFC 9457 409 (FAQ-03)", async () => {
    currentTime = new Date("2026-11-25T15:00:01.000Z"); // 1 second past dueAt
    const app = await buildApp({ repo, clock: () => currentTime });

    const res = await app.inject({
      method: "POST",
      url: `/api/v1/labs/${LAB_ID}/submissions`,
      headers: {
        authorization: `Bearer STUDENT:${ENROLLED_STUDENT_ID}`,
        "idempotency-key": IDEM_KEY_1,
      },
      payload: { sourceCode: "int main() {}", language: "cpp17" },
    });

    expect(res.statusCode).toBe(409);
    const problem = ProblemDetailsSchema.parse(res.json());
    expect(problem.code).toBe("DEADLINE_PASSED");
  });

  it("rejects source code > 64 KB with 413 without creating a submission (FAQ-05)", async () => {
    const app = await buildApp({ repo, clock: () => currentTime });
    const hugeCode = "a".repeat(65537);

    const res = await app.inject({
      method: "POST",
      url: `/api/v1/labs/${LAB_ID}/submissions`,
      headers: {
        authorization: `Bearer STUDENT:${ENROLLED_STUDENT_ID}`,
        "idempotency-key": IDEM_KEY_1,
      },
      payload: { sourceCode: hugeCode, language: "cpp17" },
    });

    expect(res.statusCode).toBe(413);
    const problem = ProblemDetailsSchema.parse(res.json());
    expect(problem.code).toBe("SOURCE_CODE_TOO_LARGE");
    expect(repo.submissions.size).toBe(0);
  });

  it("blocks Publish while review queue is non-empty and makes Publish idempotent (FAQ-12)", async () => {
    currentTime = new Date("2026-11-25T16:00:00.000Z"); // after deadline
    repo.setPendingReviews(LAB_ID, 2);
    const app = await buildApp({ repo, clock: () => currentTime });

    const blocked = await app.inject({
      method: "POST",
      url: `/api/v1/labs/${LAB_ID}/publish`,
      headers: { authorization: `Bearer TA:${CLASS_TA_ID}` },
    });
    expect(blocked.statusCode).toBe(409);
    expect(ProblemDetailsSchema.parse(blocked.json()).code).toBe("REVIEW_QUEUE_NOT_EMPTY");

    // Clear queue -> first publish succeeds, second publish is idempotent
    repo.setPendingReviews(LAB_ID, 0);
    const pub1 = await app.inject({
      method: "POST",
      url: `/api/v1/labs/${LAB_ID}/publish`,
      headers: { authorization: `Bearer TA:${CLASS_TA_ID}` },
    });
    expect(pub1.statusCode).toBe(200);
    expect(pub1.json().idempotentReplay).toBe(false);

    const pub2 = await app.inject({
      method: "POST",
      url: `/api/v1/labs/${LAB_ID}/publish`,
      headers: { authorization: `Bearer TA:${CLASS_TA_ID}` },
    });
    expect(pub2.statusCode).toBe(200);
    expect(pub2.json().idempotentReplay).toBe(true);
  });

  it("streams SSE verdict transitions from PENDING to final AC without reload and hides test I/O (PA5-T05, FAQ-02)", async () => {
    const app = await buildApp({
      repo,
      clock: () => currentTime,
      ssePollIntervalMs: 20,
      sseMaxDurationMs: 2000,
    });

    const created = await repo.createCountedSubmission({
      labId: LAB_ID,
      studentId: ENROLLED_STUDENT_ID,
      idempotencyKey: IDEM_KEY_1,
      sourceCode: "int main() { return 0; }",
      codeSha256: "sha-sse",
      codeByteLength: 24,
      receivedAt: currentTime,
    });

    // Schedule Judge verdict transition while SSE stream is open
    const transitionTimer = setTimeout(() => {
      void repo.saveJudgeResultOnce({
        submissionId: created.id,
        labId: LAB_ID,
        overallVerdict: "AC",
        testResults: [
          {
            testCaseId: "tc-1",
            orderIndex: 0,
            verdict: "AC",
            cpuTimeMs: 7,
            memoryKb: 1024,
          },
        ],
        completedAt: new Date("2026-11-25T14:30:02.000Z").toISOString(),
      });
    }, 50);

    try {
      const res = await app.inject({
        method: "GET",
        url: `/api/v1/submissions/${created.id}/events`,
        headers: {
          authorization: `Bearer STUDENT:${ENROLLED_STUDENT_ID}`,
        },
      });

      expect(res.statusCode).toBe(200);
      expect(res.headers["content-type"]).toContain("text/event-stream");
      const events = res.body
        .split("\n\n")
        .filter((block) => block.includes("event: verdict"))
        .map((block) => {
          const dataLine = block.split("\n").find((l) => l.startsWith("data: "));
          return JSON.parse(dataLine!.slice("data: ".length)) as {
            overallVerdict: string;
            passedTests: number;
            totalTests: number;
          };
        });

      expect(events.length).toBeGreaterThanOrEqual(2);
      expect(events[0]?.overallVerdict).toBe("PENDING");
      expect(events[events.length - 1]?.overallVerdict).toBe("AC");
      expect(events[events.length - 1]?.passedTests).toBe(1);
      expect(events[events.length - 1]?.totalTests).toBe(1);
      expect(res.body).not.toContain("expectedOutput");
    } finally {
      clearTimeout(transitionTimer);
    }
  });
});

describe("Contract: same-key retry racing the first request (unique index)", () => {
  const code = "#include <iostream>\nint main() { return 0; }";
  const makeRepo = () => {
    // The racing first request commits between our idempotency lookup and our insert, so the insert hits
    // the unique (labId, studentId, idempotencyKey) index and Prisma throws P2002.
    class RacingRepo extends InMemorySubmissionsRepository {
      override async createCountedSubmission(
        input: Parameters<InMemorySubmissionsRepository["createCountedSubmission"]>[0],
      ): Promise<never> {
        await super.createCountedSubmission(input);
        throw Object.assign(new Error("Unique constraint failed"), {
          code: "P2002",
          meta: { target: ["labId", "studentId", "idempotencyKey"] },
        });
      }
    }
    const repo = new RacingRepo();
    repo.seedLab({
      id: LAB_ID,
      classId: CLASS_ID,
      title: "Lab",
      opensAt: new Date("2026-11-20T00:00:00.000Z"),
      dueAt: new Date("2026-11-25T15:00:00.000Z"),
      publishedAt: null,
      cpuTimeLimitSeconds: 1,
      memoryLimitMb: 256,
    });
    repo.seedMember(CLASS_ID, ENROLLED_STUDENT_ID, "STUDENT");
    return repo;
  };
  const post = (app: Awaited<ReturnType<typeof buildApp>>, sourceCode = code) =>
    app.inject({
      method: "POST",
      url: `/api/v1/labs/${LAB_ID}/submissions`,
      headers: {
        authorization: `Bearer STUDENT:${ENROLLED_STUDENT_ID}`,
        "idempotency-key": IDEM_KEY_1,
      },
      payload: { sourceCode, language: "cpp17" },
    });

  it("answers an idempotent replay (200) instead of a 500 and enqueues nothing", async () => {
    const repo = makeRepo();
    const enqueued: string[] = [];
    const app = await buildApp({
      repo,
      clock: () => new Date("2026-11-25T14:30:00.000Z"),
      queue: {
        async enqueueSubmission(job) {
          enqueued.push(job.submissionId);
        },
      },
    });
    const res = await post(app);
    expect(res.statusCode).toBe(200);
    const body = SubmissionResponseSchema.parse(res.json());
    expect(body.idempotentReplay).toBe(true);
    expect(await repo.listSubmissionsByLab(LAB_ID)).toHaveLength(1);
    expect(enqueued).toHaveLength(0);
  });
});

describe("Contract: Publish waits for every counted submission to finish (PA#6 F8, FAQ-12)", () => {
  const afterDeadline = new Date("2026-11-25T16:00:00.000Z");
  const publish = (app: Awaited<ReturnType<typeof buildApp>>) =>
    app.inject({
      method: "POST",
      url: `/api/v1/labs/${LAB_ID}/publish`,
      headers: { authorization: `Bearer TA:${CLASS_TA_ID}` },
    });
  const seed = (
    constraints?: Parameters<InMemorySubmissionsRepository["seedLab"]>[0]["constraints"],
  ) => {
    const repo = new InMemorySubmissionsRepository();
    repo.seedLab({
      id: LAB_ID,
      classId: CLASS_ID,
      title: "Lab 01 — Merge Sort",
      opensAt: new Date("2026-11-20T00:00:00.000Z"),
      dueAt: new Date("2026-11-25T15:00:00.000Z"),
      publishedAt: null,
      cpuTimeLimitSeconds: 1,
      memoryLimitMb: 256,
      constraints,
    });
    repo.seedMember(CLASS_ID, ENROLLED_STUDENT_ID, "STUDENT");
    repo.seedMember(CLASS_ID, CLASS_TA_ID, "TA");
    return repo;
  };
  const submit = (repo: InMemorySubmissionsRepository) =>
    repo.createCountedSubmission({
      labId: LAB_ID,
      studentId: ENROLLED_STUDENT_ID,
      idempotencyKey: IDEM_KEY_1,
      sourceCode: "int main() { return 0; }",
      codeSha256: "sha",
      codeByteLength: 24,
      receivedAt: new Date("2026-11-25T14:00:00.000Z"),
    });
  const judge = (repo: InMemorySubmissionsRepository, submissionId: string, verdict: "AC" | "WA") =>
    repo.saveJudgeResultOnce({
      submissionId,
      labId: LAB_ID,
      overallVerdict: verdict,
      testResults: [{ testCaseId: "t0", orderIndex: 0, verdict, cpuTimeMs: 3, memoryKb: 512 }],
      completedAt: new Date("2026-11-25T14:00:05.000Z").toISOString(),
    });

  it("refuses Publish with 409 while a counted submission is still queued, and publishes once it is judged", async () => {
    const repo = seed();
    const sub = await submit(repo);
    const app = await buildApp({ repo, clock: () => afterDeadline });

    const blocked = await publish(app);
    expect(blocked.statusCode).toBe(409);
    const problem = ProblemDetailsSchema.parse(blocked.json());
    expect(problem.code).toBe("SUBMISSIONS_NOT_FINISHED");
    expect(problem.type).toContain("submissions-not-finished");
    expect(problem.detail).toContain("1");
    expect((await repo.findLabById(LAB_ID))?.publishedAt).toBeNull();
    expect(repo.grades.size).toBe(0);

    await judge(repo, sub.id, "WA");
    const ok = await publish(app);
    expect(ok.statusCode).toBe(200);
    expect(ok.json().idempotentReplay).toBe(false);
  });

  it("refuses Publish while an Accepted submission has no checker findings yet, then publishes and replays idempotently", async () => {
    const repo = seed([
      { id: "C1", code: "C1", type: "FORBIDDEN_LIST", description: "No std::sort.", deduction: 3 },
    ]);
    const sub = await submit(repo);
    await judge(repo, sub.id, "AC");
    const app = await buildApp({ repo, clock: () => afterDeadline });

    const blocked = await publish(app);
    expect(blocked.statusCode).toBe(409);
    expect(ProblemDetailsSchema.parse(blocked.json()).code).toBe("SUBMISSIONS_NOT_FINISHED");

    // The checker result lands (already decided by the TA, so the review queue is empty).
    await repo.saveReviewQueueFindings([
      {
        labId: LAB_ID,
        submissionId: sub.id,
        studentId: ENROLLED_STUDENT_ID,
        constraintId: "C1",
        source: "HARD_RULE",
        verdict: "violation",
        evidence: [{ line: 1, text: "int main() { return 0; }" }],
        reason: "Suspected violation",
        model: "hard-rule",
        promptVersion: "v1",
        isSampledPass: false,
        taDecision: "REJECTED",
      },
    ]);
    const ok = await publish(app);
    expect(ok.statusCode).toBe(200);
    expect(ok.json().idempotentReplay).toBe(false);

    // A later replay on the published lab stays 200 even if an unfinished row appears.
    await repo.createCountedSubmission({
      labId: LAB_ID,
      studentId: ENROLLED_STUDENT_ID,
      idempotencyKey: IDEM_KEY_2,
      sourceCode: "int main() { return 1; }",
      codeSha256: "sha2",
      codeByteLength: 24,
      receivedAt: new Date("2026-11-25T14:10:00.000Z"),
    });
    const replay = await publish(app);
    expect(replay.statusCode).toBe(200);
    expect(replay.json().idempotentReplay).toBe(true);
  });
});
