import { afterEach, describe, expect, it } from "vitest";
import type { JudgeJobPayload } from "@leetkob/contracts";
import { installTestTelemetry, traceparentOf, withSpan } from "@leetkob/telemetry";
import { buildSafeDockerClientEnv } from "./docker-sandbox.js";
import { InMemoryWorkerQueueClient, JudgeQueueRunner } from "./queue-runner.js";
import type { SandboxExecutor } from "./worker.js";

const JOB: Omit<JudgeJobPayload, "traceparent"> = {
  jobId: "10000000-0000-4000-8000-000000000001",
  submissionId: "20000000-0000-4000-8000-000000000002",
  labId: "30000000-0000-4000-8000-000000000003",
  sourceCode: "int main(){}",
  cpuTimeLimitSeconds: 1,
  memoryLimitMb: 256,
  enqueuedAt: "2026-11-29T07:00:00.000Z",
  testCases: [0, 1].map((i) => ({
    testCaseId: `tc-${i}`,
    orderIndex: i,
    input: "",
    expectedOutput: "",
    isSample: false,
  })),
};
const executor: SandboxExecutor = {
  compile: async () => ({ ok: true }),
  runTestCase: async () => ({ verdict: "AC", cpuTimeMs: 1, memoryKb: 1 }),
};

describe("PA#5 judge telemetry", () => {
  let tt: ReturnType<typeof installTestTelemetry> | undefined;
  afterEach(async () => tt?.shutdown());

  it("continues the API trace: judge.job > compile, test x N, result_enqueue; result carries traceparent", async () => {
    tt = installTestTelemetry();
    let apiTp: string | undefined;
    await withSpan("api.request", {}, () => {
      apiTp = traceparentOf();
    });
    const queue = new InMemoryWorkerQueueClient();
    queue.enqueueRaw(JSON.stringify({ ...JOB, traceparent: apiTp }));
    await new JudgeQueueRunner(queue, executor).processOne();

    const spans = tt.spans.getFinishedSpans();
    const by = (n: string) => spans.filter((s) => s.name === n);
    const job = by("judge.job")[0]!;
    expect(job.spanContext().traceId).toBe(by("api.request")[0]!.spanContext().traceId);
    expect(by("judge.compile")).toHaveLength(1);
    expect(by("judge.test")).toHaveLength(2);
    for (const n of ["judge.compile", "judge.test", "judge.result_enqueue"]) {
      for (const s of by(n)) expect(s.parentSpanContext?.spanId).toBe(job.spanContext().spanId);
    }
    expect(queue.results[0]!.traceparent).toContain(job.spanContext().spanId);
    expect(job.attributes["leetkob.queue_wait_ms"]).toBeGreaterThan(0);

    const pts = await tt.collectMetrics();
    expect(pts).toContainEqual({
      name: "leetkob.judge.jobs",
      attributes: { verdict: "AC" },
      value: 1,
    });
    expect(pts.some((p) => p.name === "leetkob.judge.duration")).toBe(true);
  });

  it("never hands telemetry credentials to the docker client (and so the sandbox)", () => {
    const env = buildSafeDockerClientEnv({
      PATH: "/bin",
      OTEL_EXPORTER_OTLP_HEADERS: "Authorization=Basic secret",
      OTEL_EXPORTER_OTLP_ENDPOINT: "https://otlp.example",
    });
    expect(Object.keys(env).filter((k) => k.startsWith("OTEL_"))).toEqual([]);
  });
});
