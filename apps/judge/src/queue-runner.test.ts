import { describe, expect, it } from "vitest";
import type { JudgeJobPayload } from "@leetkob/contracts";
import {
  InMemoryWorkerQueueClient,
  JudgeQueueRunner,
  resolveJudgeConcurrency,
} from "./queue-runner.js";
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

describe("PA5-T15 — Parallel Judge Worker (JUDGE_CONCURRENCY) & Per-Slot Isolation", () => {
  it("parses and clamps JUDGE_CONCURRENCY safely (default 1, range [1..16])", () => {
    expect(resolveJudgeConcurrency({})).toBe(1);
    expect(resolveJudgeConcurrency({ JUDGE_CONCURRENCY: "3" })).toBe(3);
    expect(resolveJudgeConcurrency({ JUDGE_CONCURRENCY: "0" })).toBe(1);
    expect(resolveJudgeConcurrency({ JUDGE_CONCURRENCY: "-4" })).toBe(1);
    expect(resolveJudgeConcurrency({ JUDGE_CONCURRENCY: "abc" })).toBe(1);
    expect(resolveJudgeConcurrency({ JUDGE_CONCURRENCY: "64" })).toBe(16);
  });

  it("executes jobs in parallel across N slots with isolated per-slot SandboxExecutor instances (no binary race)", async () => {
    const queue = new InMemoryWorkerQueueClient();
    const totalJobs = 6;
    for (let i = 0; i < totalJobs; i++) {
      const idx = String(i + 1).padStart(2, "0");
      queue.enqueueRaw(
        JSON.stringify({
          ...SAMPLE_JOB,
          jobId: `10000000-0000-4000-8000-0000000000${idx}`,
          submissionId: `20000000-0000-4000-8000-0000000000${idx}`,
          sourceCode: `// code-${idx}`,
          testCases: [
            {
              testCaseId: `tc-${idx}`,
              orderIndex: 0,
              input: "",
              expectedOutput: `// code-${idx}`,
              isSample: true,
            },
          ],
        }),
      );
    }

    let active = 0;
    let maxConcurrent = 0;
    let slotInstancesCreated = 0;

    // Mimics DockerSandboxExecutor storing `compiledBinary` on `this` —
    // proves each concurrent slot gets its own isolated executor with zero cross-job corruption.
    const executorFactory = (): SandboxExecutor => {
      slotInstancesCreated++;
      let compiledSource: string | null = null;
      return {
        async compile(sourceCode: string) {
          active++;
          maxConcurrent = Math.max(maxConcurrent, active);
          compiledSource = sourceCode;
          await new Promise((r) => setTimeout(r, 35));
          return { ok: true };
        },
        async runTestCase(input) {
          await new Promise((r) => setTimeout(r, 35));
          const matched = compiledSource === input.expectedOutput;
          active--;
          return { verdict: matched ? "AC" : "WA", cpuTimeMs: 10, memoryKb: 2048 };
        },
      };
    };

    const runner = new JudgeQueueRunner(queue, executorFactory);
    const stopWhenDrained = setInterval(() => {
      if (queue.results.length >= totalJobs && queue.processing.length === 0) {
        runner.stop();
      }
    }, 10);

    try {
      await runner.runLoop({ concurrency: 3, blockTimeoutSeconds: 0 });
    } finally {
      clearInterval(stopWhenDrained);
    }

    expect(slotInstancesCreated).toBe(3);
    expect(maxConcurrent).toBeGreaterThanOrEqual(2);
    expect(queue.results).toHaveLength(totalJobs);
    expect(queue.jobs).toHaveLength(0);
    expect(queue.processing).toHaveLength(0);
    for (const res of queue.results) {
      expect(res.overallVerdict).toBe("AC");
    }
  });

  it("prevents duplicate concurrent execution when the same submissionId arrives twice across slots", async () => {
    const queue = new InMemoryWorkerQueueClient();
    queue.enqueueRaw(JSON.stringify(SAMPLE_JOB));
    queue.enqueueRaw(JSON.stringify(SAMPLE_JOB));

    let compileCalls = 0;
    const executorFactory = (): SandboxExecutor => ({
      async compile() {
        compileCalls++;
        await new Promise((r) => setTimeout(r, 40));
        return { ok: true };
      },
      async runTestCase() {
        return { verdict: "AC", cpuTimeMs: 5, memoryKb: 1024 };
      },
    });

    const runner = new JudgeQueueRunner(queue, executorFactory);
    const timer = setInterval(() => {
      if (queue.jobs.length === 0 && queue.processing.length === 0) {
        runner.stop();
      }
    }, 10);

    try {
      await runner.runLoop({ concurrency: 2, blockTimeoutSeconds: 0 });
    } finally {
      clearInterval(timer);
    }

    expect(compileCalls).toBe(1);
    expect(queue.results).toHaveLength(1);
    expect(queue.processing).toHaveLength(0);
  });
});
