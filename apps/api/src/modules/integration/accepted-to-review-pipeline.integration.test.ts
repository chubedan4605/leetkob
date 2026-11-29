import { describe, expect, it } from "vitest";
import type { JudgeResultPayload } from "@leetkob/contracts";
import { ProblemDetailsSchema } from "@leetkob/contracts";
import { buildApp } from "../../app.js";
import { InMemoryJudgeQueueTransport, QueueBasedJudgeEnqueuer } from "../queue/judge-queue.js";
import { InMemorySubmissionsRepository } from "../submissions/submissions.repository.js";
import { createAcceptedToReviewConsumer } from "./accepted-to-review-pipeline.js";
import { PythonSubprocessCheckerClient, type ConstraintCheckerClient } from "./checker-client.js";

const CLASS_A_ID = "11111111-1111-4111-8111-111111111111";
const LAB_ID = "22222222-2222-4222-8222-222222222222";
const STUDENT_1_ID = "33333333-3333-4333-8333-333333333333";
const TA_CLASS_A_ID = "55555555-5555-4555-8555-555555555555";
const TA_CLASS_B_ID = "66666666-6666-4666-8666-666666666666";
const IDEM_KEY_AC = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const IDEM_KEY_WA = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";

describe("PA#3 T17 — End-to-End Accepted -> Python Checker (MODEL_OFF=1) -> TA Review Queue", () => {
  it("routes Accepted submission through real Python AST checker into TA Review Queue, blocks Publish, and enforces class TA RBAC", async () => {
    const repo = new InMemorySubmissionsRepository();
    const transport = new InMemoryJudgeQueueTransport();
    let currentTime = new Date("2026-11-25T14:30:00.000Z");

    repo.seedLab({
      id: LAB_ID,
      classId: CLASS_A_ID,
      title: "Lab 01 — Sort Merge",
      statementMd: "Sort n integers using merge sort.",
      opensAt: new Date("2026-11-20T00:00:00.000Z"),
      dueAt: new Date("2026-11-25T15:00:00.000Z"),
      publishedAt: null,
      cpuTimeLimitSeconds: 1,
      memoryLimitMb: 256,
      constraints: [
        {
          id: "C1",
          description:
            "Do not call a library sort function: `std::sort`, `std::stable_sort`, `qsort`.",
          deduction: 3.0,
        },
        {
          id: "C2",
          description: "Sort with a merge sort you wrote yourself.",
          deduction: 4.0,
        },
      ],
    });
    repo.seedMember(CLASS_A_ID, STUDENT_1_ID, "STUDENT");
    repo.seedMember(CLASS_A_ID, TA_CLASS_A_ID, "TA");

    const app = await buildApp({
      repo,
      clock: () => currentTime,
      queue: new QueueBasedJudgeEnqueuer(transport),
    });

    const violatingCpp = [
      "// Student: Nguyen Van A - MSSV: 23120999",
      "#include <algorithm>",
      "#include <vector>",
      "int main() {",
      "    std::vector<int> a = {3, 1, 2};",
      "    std::sort(a.begin(), a.end());",
      "    return 0;",
      "}",
    ].join("\n");

    // 1. Student submits violating C++ code -> queued only
    const subRes = await app.inject({
      method: "POST",
      url: `/api/v1/labs/${LAB_ID}/submissions`,
      headers: {
        authorization: `Bearer STUDENT:${STUDENT_1_ID}`,
        "idempotency-key": IDEM_KEY_AC,
      },
      payload: { sourceCode: violatingCpp, language: "cpp17" },
    });
    expect(subRes.statusCode).toBe(201);
    const { submissionId } = subRes.json() as { submissionId: string };

    // 2. Judge Worker finishes sandbox execution with `AC` and pushes to results queue
    const acResult: JudgeResultPayload = {
      submissionId,
      labId: LAB_ID,
      overallVerdict: "AC",
      testResults: [
        { testCaseId: "tc-1", orderIndex: 0, verdict: "AC", cpuTimeMs: 9.1, memoryKb: 2400 },
      ],
      completedAt: new Date("2026-11-25T14:30:04.000Z").toISOString(),
    };
    await transport.pushResult(JSON.stringify(acResult));

    // 3. Integration consumer invokes REAL Python `tree-sitter-cpp` Checker with MODEL_OFF=1 (zero network!)
    const checker = new PythonSubprocessCheckerClient({ modelOff: true });
    const consumer = createAcceptedToReviewConsumer({ transport, repo, checker });
    await consumer.drainAll();

    // 4. Class TA sees C1 (HARD_RULE violation with exact line 6 evidence) & C2 (LLM unsure) in Review Queue
    const taQueueRes = await app.inject({
      method: "GET",
      url: `/api/v1/labs/${LAB_ID}/review-queue`,
      headers: { authorization: `Bearer TA:${TA_CLASS_A_ID}` },
    });
    expect(taQueueRes.statusCode).toBe(200);
    const queueBody = taQueueRes.json() as {
      pendingCount: number;
      items: Array<{
        constraintId: string;
        source: string;
        verdict: string;
        evidence: Array<{ line: number; text: string }>;
        taDecision: string;
      }>;
    };
    expect(queueBody.pendingCount).toBe(2);

    const c1 = queueBody.items.find((i) => i.constraintId === "C1")!;
    expect(c1.source).toBe("HARD_RULE");
    expect(c1.verdict).toBe("violation");
    expect(c1.evidence[0]).toEqual({ line: 6, text: "std::sort(a.begin(), a.end());" });
    expect(c1.taDecision).toBe("PENDING");

    const c2 = queueBody.items.find((i) => i.constraintId === "C2")!;
    expect(c2.source).toBe("LLM");
    expect(c2.verdict).toBe("unsure");
    expect(c2.taDecision).toBe("PENDING");

    // 5. Syllabus Rule 40pt guard: Publish MUST stay blocked until TA reviews pending items
    currentTime = new Date("2026-11-25T16:00:00.000Z"); // after deadline
    const publishBlocked = await app.inject({
      method: "POST",
      url: `/api/v1/labs/${LAB_ID}/publish`,
      headers: { authorization: `Bearer TA:${TA_CLASS_A_ID}` },
    });
    expect(publishBlocked.statusCode).toBe(409);
    expect(ProblemDetailsSchema.parse(publishBlocked.json()).code).toBe("REVIEW_QUEUE_NOT_EMPTY");

    // 6. RBAC: TA from Class B & Student MUST be rejected with RFC 9457 403 Forbidden (FAQ-01 & FAQ-08)
    const taOtherClassRes = await app.inject({
      method: "GET",
      url: `/api/v1/labs/${LAB_ID}/review-queue`,
      headers: { authorization: `Bearer TA:${TA_CLASS_B_ID}` },
    });
    expect(taOtherClassRes.statusCode).toBe(403);
    expect(ProblemDetailsSchema.parse(taOtherClassRes.json()).code).toBe("NOT_CLASS_TA");

    const studentForbiddenRes = await app.inject({
      method: "GET",
      url: `/api/v1/labs/${LAB_ID}/review-queue`,
      headers: { authorization: `Bearer STUDENT:${STUDENT_1_ID}` },
    });
    expect(studentForbiddenRes.statusCode).toBe(403);
  });

  it("does NOT invoke constraint checker for non-Accepted (WA) submissions (FAQ-04)", async () => {
    const repo = new InMemorySubmissionsRepository();
    const transport = new InMemoryJudgeQueueTransport();
    const now = new Date("2026-11-25T14:30:00.000Z");

    repo.seedLab({
      id: LAB_ID,
      classId: CLASS_A_ID,
      title: "Lab 01",
      opensAt: new Date("2026-11-20T00:00:00.000Z"),
      dueAt: new Date("2026-11-25T15:00:00.000Z"),
      publishedAt: null,
      cpuTimeLimitSeconds: 1,
      memoryLimitMb: 256,
      constraints: [{ id: "C1", description: "Do not call `std::sort`", deduction: 3 }],
    });
    repo.seedMember(CLASS_A_ID, STUDENT_1_ID, "STUDENT");

    const app = await buildApp({
      repo,
      clock: () => now,
      queue: new QueueBasedJudgeEnqueuer(transport),
    });

    const subRes = await app.inject({
      method: "POST",
      url: `/api/v1/labs/${LAB_ID}/submissions`,
      headers: {
        authorization: `Bearer STUDENT:${STUDENT_1_ID}`,
        "idempotency-key": IDEM_KEY_WA,
      },
      payload: { sourceCode: "int main() { return 0; }", language: "cpp17" },
    });
    const { submissionId } = subRes.json() as { submissionId: string };

    const waResult: JudgeResultPayload = {
      submissionId,
      labId: LAB_ID,
      overallVerdict: "WA",
      testResults: [
        { testCaseId: "tc-1", orderIndex: 0, verdict: "WA", cpuTimeMs: 5.0, memoryKb: 2048 },
      ],
      completedAt: now.toISOString(),
    };
    await transport.pushResult(JSON.stringify(waResult));

    let checkerCalls = 0;
    const spyChecker: ConstraintCheckerClient = {
      async checkAcceptedSubmission() {
        checkerCalls++;
        return { model: "spy", promptVersion: "v1", results: [] };
      },
    };

    const consumer = createAcceptedToReviewConsumer({ transport, repo, checker: spyChecker });
    await consumer.drainAll();

    expect(checkerCalls).toBe(0);
    expect(await repo.listReviewQueueByLab(LAB_ID)).toHaveLength(0);
  });
});
