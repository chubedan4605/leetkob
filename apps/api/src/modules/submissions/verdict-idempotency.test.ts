import { describe, expect, it } from "vitest";
import type { JudgeJobPayload, JudgeResultPayload } from "@leetkob/contracts";
import { buildApp } from "../../app.js";
import { InMemoryJudgeQueueTransport, QueueBasedJudgeEnqueuer } from "../queue/judge-queue.js";
import { InMemorySubmissionsRepository } from "./submissions.repository.js";
import { VerdictResultConsumer } from "./verdict-consumer.js";

const CLASS_ID = "11111111-1111-4111-8111-111111111111";
const LAB_ID = "22222222-2222-4222-8222-222222222222";
const STUDENT_ID = "33333333-3333-4333-8333-333333333333";
const IDEM_KEY = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";

describe("PA#3 T06 — Exactly-Once Verdict Idempotency (Worker OFF -> Submit -> Worker ON)", () => {
  it("queues submission while worker is stopped, then stores exactly 1 verdict set after worker boots and even on duplicate result delivery", async () => {
    const repo = new InMemorySubmissionsRepository();
    const transport = new InMemoryJudgeQueueTransport();
    const now = new Date("2026-11-25T14:00:00.000Z");

    repo.seedLab({
      id: LAB_ID,
      classId: CLASS_ID,
      title: "Lab 01 — Merge Sort",
      opensAt: new Date("2026-11-20T00:00:00.000Z"),
      dueAt: new Date("2026-11-25T15:00:00.000Z"),
      publishedAt: null,
      cpuTimeLimitSeconds: 1,
      memoryLimitMb: 256,
      testCases: [
        {
          testCaseId: "tc-1",
          orderIndex: 0,
          input: "3\n3 1 2\n",
          expectedOutput: "1 2 3\n",
          isSample: true,
        },
        {
          testCaseId: "tc-2",
          orderIndex: 1,
          input: "1\n9\n",
          expectedOutput: "9\n",
          isSample: false,
        },
      ],
    });
    repo.seedMember(CLASS_ID, STUDENT_ID, "STUDENT");

    const app = await buildApp({
      repo,
      clock: () => now,
      queue: new QueueBasedJudgeEnqueuer(transport),
    });

    // Step 1: Worker is OFF — student submits code via HTTP
    const res = await app.inject({
      method: "POST",
      url: `/api/v1/labs/${LAB_ID}/submissions`,
      headers: {
        authorization: `Bearer STUDENT:${STUDENT_ID}`,
        "idempotency-key": IDEM_KEY,
      },
      payload: { sourceCode: "int main() { return 0; }", language: "cpp17" },
    });

    expect(res.statusCode).toBe(201);
    const { submissionId } = res.json() as { submissionId: string };
    expect((await transport.getQueueStats()).jobs).toBe(1);
    expect(await repo.findSavedJudgeResult(submissionId)).toBeNull();

    // Step 2: Worker boots -> claims job -> crashes BEFORE ack -> restarts & reclaims job
    const rawJobBeforeCrash = await transport.popJobToProcessing();
    expect(rawJobBeforeCrash).not.toBeNull();
    expect((await transport.getQueueStats()).processing).toBe(1);

    // Simulate worker restart recovery
    const recoveredCount = await transport.requeueAllProcessingJobs();
    expect(recoveredCount).toBe(1);

    const rawJobAfterRestart = await transport.popJobToProcessing();
    expect(rawJobAfterRestart).not.toBeNull();
    const job = JSON.parse(rawJobAfterRestart!) as JudgeJobPayload;

    const judgeResult: JudgeResultPayload = {
      submissionId: job.submissionId,
      labId: job.labId,
      overallVerdict: "AC",
      testResults: job.testCases.map((tc) => ({
        testCaseId: tc.testCaseId,
        orderIndex: tc.orderIndex,
        verdict: "AC",
        cpuTimeMs: 11.2,
        memoryKb: 2800,
      })),
      completedAt: new Date("2026-11-25T14:00:05.000Z").toISOString(),
    };

    // Simulate at-least-once duplicate result publication (delivered twice!)
    await transport.pushResult(JSON.stringify(judgeResult));
    await transport.pushResult(JSON.stringify(judgeResult));
    await transport.ackProcessingJob(rawJobAfterRestart!);

    // Step 3: Verdict consumer drains both deliveries -> MUST persist exactly 1 verdict set
    let acceptedCallbackCount = 0;
    const consumer = new VerdictResultConsumer(transport, repo, async () => {
      acceptedCallbackCount++;
    });
    const events = await consumer.drainAll();

    expect(events).toHaveLength(2);
    expect(events[0]?.inserted).toBe(true);
    expect(events[1]?.inserted).toBe(false);
    expect(acceptedCallbackCount).toBe(1);
    expect(repo.verdictWriteCounts.get(submissionId)).toBe(1);

    const saved = await repo.findSavedJudgeResult(submissionId);
    expect(saved?.overallVerdict).toBe("AC");
    expect(saved?.testResults).toHaveLength(2);

    const updatedSubmission = await repo.findSubmissionById(submissionId);
    expect(updatedSubmission?.verdict).toBe("AC");
  });
});
