import { describe, expect, it } from "vitest";
import type { JudgeJobPayload } from "@leetkob/contracts";
import { InMemoryWorkerQueueClient, JudgeQueueRunner } from "./queue-runner.js";
import type { SandboxExecutor } from "./worker.js";

const SAMPLE_JOB: JudgeJobPayload = {
  jobId: "10000000-0000-4000-8000-000000000001",
  submissionId: "20000000-0000-4000-8000-000000000002",
  labId: "30000000-0000-4000-8000-000000000003",
  sourceCode: "#include <iostream>\nint main(){ std::cout << 42; }",
  cpuTimeLimitSeconds: 1,
  memoryLimitMb: 256,
  testCases: [
    {
      testCaseId: "tc-1",
      orderIndex: 0,
      input: "",
      expectedOutput: "42",
      isSample: true,
    },
  ],
};

describe("PA#3 T05 — Decoupled Queue & Standalone Judge Worker", () => {
  it("consumes queued jobs asynchronously, publishes verdict, and clears processing queue", async () => {
    const queue = new InMemoryWorkerQueueClient();
    const executor: SandboxExecutor = {
      async compile() {
        return { ok: true };
      },
      async runTestCase() {
        return { verdict: "AC", cpuTimeMs: 8.5, memoryKb: 2048 };
      },
    };

    // Enqueue happens before worker picks anything up
    queue.enqueueRaw(JSON.stringify(SAMPLE_JOB));
    expect(queue.jobs).toHaveLength(1);
    expect(queue.results).toHaveLength(0);

    const runner = new JudgeQueueRunner(queue, executor);
    const handled = await runner.processOne();

    expect(handled).toBe(true);
    expect(queue.jobs).toHaveLength(0);
    expect(queue.processing).toHaveLength(0);
    expect(queue.results).toHaveLength(1);
    expect(queue.results[0]?.overallVerdict).toBe("AC");
    expect(queue.results[0]?.submissionId).toBe(SAMPLE_JOB.submissionId);
  });

  it("routes malformed queue messages to Dead Letter Queue (DLQ) without crashing worker", async () => {
    const queue = new InMemoryWorkerQueueClient();
    const executor: SandboxExecutor = {
      async compile() {
        return { ok: true };
      },
      async runTestCase() {
        return { verdict: "AC", cpuTimeMs: 1, memoryKb: 1024 };
      },
    };

    queue.enqueueRaw("{not-valid-json");
    const runner = new JudgeQueueRunner(queue, executor);
    await runner.processOne();

    expect(queue.dlq).toHaveLength(1);
    expect(queue.processing).toHaveLength(0);
    expect(queue.results).toHaveLength(0);
  });
});
