import { describe, expect, it } from "vitest";
import type { JudgeJobPayload } from "@leetkob/contracts";
import { InMemoryWorkerQueueClient, JudgeQueueRunner } from "./queue-runner.js";
import type { SandboxExecutor } from "./worker.js";

const JOB_A: JudgeJobPayload = {
  jobId: "11111111-1111-4111-8111-111111111111",
  submissionId: "22222222-2222-4222-8222-222222222222",
  labId: "33333333-3333-4333-8333-333333333333",
  sourceCode: "int main() { return 0; }",
  cpuTimeLimitSeconds: 1,
  memoryLimitMb: 256,
  testCases: [{ testCaseId: "tc-1", orderIndex: 0, input: "", expectedOutput: "", isSample: true }],
};

describe("PA#3 T06 — Judge Worker Crash Recovery & Duplicate Job Idempotency", () => {
  it("reclaims stranded in-flight jobs after crash and avoids double execution on duplicate queue deliveries", async () => {
    const queue = new InMemoryWorkerQueueClient();
    let compileCalls = 0;

    const executor: SandboxExecutor = {
      async compile() {
        compileCalls++;
        return { ok: true };
      },
      async runTestCase() {
        return { verdict: "AC", cpuTimeMs: 4.2, memoryKb: 1800 };
      },
    };

    // Simulate job left stranded in `processing` because a previous worker crashed mid-run
    queue.processing.push(JSON.stringify(JOB_A));
    // And suppose a retry producer also enqueued a duplicate copy of the exact same submissionId
    queue.enqueueRaw(JSON.stringify(JOB_A));

    const restartedWorker = new JudgeQueueRunner(queue, executor);
    const recovered = await restartedWorker.recoverOnStartup();
    expect(recovered).toBe(1);
    expect(queue.jobs).toHaveLength(2);

    // Process both queued messages -> worker executes sandbox ONCE and publishes ONCE
    while (await restartedWorker.processOne()) {
      // drain
    }

    expect(compileCalls).toBe(1);
    expect(queue.results).toHaveLength(1);
    expect(queue.processing).toHaveLength(0);
  });
});
