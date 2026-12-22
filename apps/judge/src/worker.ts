import { pathToFileURL } from "node:url";
import { Redis } from "ioredis";
import type { JudgeJobPayload, JudgeResultPayload, JudgeTestCaseVerdict } from "@leetkob/contracts";
import { DockerSandboxExecutor } from "./docker-sandbox.js";
import { assertZeroSecretsInJudgeEnv } from "./sandbox.js";
import { JudgeQueueRunner, RedisWorkerQueueClient } from "./queue-runner.js";
import {
  emitJudgeLog,
  generateSpanId,
  JudgeMetricsRegistry,
  JudgeOtlpExporter,
  resolveJudgeTraceContext,
  startJudgeMetricsServer,
  type JudgeOtlpSpan,
} from "./telemetry.js";

export interface SandboxExecutor {
  compile(sourceCode: string): Promise<{ ok: true } | { ok: false; message: string }>;
  runTestCase(input: {
    stdin: string;
    expectedOutput: string;
    cpuTimeLimitSeconds: number;
    memoryLimitMb: number;
  }): Promise<{
    verdict: JudgeTestCaseVerdict["verdict"];
    cpuTimeMs: number;
    memoryKb: number;
  }>;
}

export interface ProcessJudgeJobOptions {
  tracer?: JudgeOtlpExporter;
  metrics?: JudgeMetricsRegistry;
  logSink?: (line: string) => void;
}

/**
 * Processes a single JudgeJobPayload idempotently.
 * Returns only verdicts & resource metrics — NEVER includes test input/output (FAQ-02).
 * Emits structured JSON logs (zero sourceCode/stdin) and W3C OTLP spans (`judge.compile`, `judge.run_test`).
 */
export async function processJudgeJob(
  job: JudgeJobPayload,
  executor: SandboxExecutor,
  opts: ProcessJudgeJobOptions = {},
): Promise<JudgeResultPayload> {
  const jobStartMs = Date.now();
  const traceCtx = resolveJudgeTraceContext(job.traceparent);
  const queueWaitMs =
    job.enqueuedAt && Number.isFinite(Date.parse(job.enqueuedAt))
      ? Math.max(0, jobStartMs - Date.parse(job.enqueuedAt))
      : undefined;

  opts.metrics?.incInFlight();
  if (queueWaitMs !== undefined) {
    opts.metrics?.recordQueueWaitSeconds(queueWaitMs / 1000);
  }

  emitJudgeLog(
    {
      level: "info",
      msg: "judge.job.started",
      submissionId: job.submissionId,
      labId: job.labId,
      jobId: job.jobId,
      traceId: traceCtx.traceId,
      queueWaitMs,
      testCount: job.testCases.length,
    },
    opts.logSink,
  );

  const spans: JudgeOtlpSpan[] = [];

  try {
    const compileStartMs = Date.now();
    const compileRes = await executor.compile(job.sourceCode);
    const compileEndMs = Date.now();
    opts.metrics?.recordCompileSeconds((compileEndMs - compileStartMs) / 1000);

    spans.push({
      traceId: traceCtx.traceId,
      spanId: generateSpanId(),
      parentSpanId: traceCtx.spanId,
      name: "judge.compile",
      startTimeMs: compileStartMs,
      endTimeMs: compileEndMs,
      attributes: {
        "submission.id": job.submissionId,
        "sandbox.compile_ok": compileRes.ok,
      },
      statusCode: compileRes.ok ? 1 : 2,
    });

    if (!compileRes.ok) {
      const completedAt = new Date().toISOString();
      const jobEndMs = Date.now();
      opts.metrics?.recordJobCompleted("CE");

      spans.push({
        traceId: traceCtx.traceId,
        spanId: traceCtx.spanId,
        parentSpanId: traceCtx.parentSpanId,
        name: "judge.process_job",
        startTimeMs: jobStartMs,
        endTimeMs: jobEndMs,
        attributes: {
          "submission.id": job.submissionId,
          "lab.id": job.labId,
          "judge.verdict": "CE",
        },
        statusCode: 1,
      });

      await opts.tracer?.exportSpans(spans);

      emitJudgeLog(
        {
          level: "info",
          msg: "judge.job.completed",
          submissionId: job.submissionId,
          labId: job.labId,
          jobId: job.jobId,
          traceId: traceCtx.traceId,
          verdict: "CE",
          durationMs: jobEndMs - jobStartMs,
        },
        opts.logSink,
      );

      return {
        submissionId: job.submissionId,
        labId: job.labId,
        overallVerdict: "CE",
        compileMessage: compileRes.message.slice(0, 4096),
        testResults: [],
        completedAt,
        traceparent: traceCtx.traceparent,
      };
    }

    const testResults: JudgeTestCaseVerdict[] = [];
    let overallVerdict: JudgeResultPayload["overallVerdict"] = "AC";

    for (const tc of job.testCases) {
      const testStartMs = Date.now();
      const run = await executor.runTestCase({
        stdin: tc.input,
        expectedOutput: tc.expectedOutput,
        cpuTimeLimitSeconds: job.cpuTimeLimitSeconds,
        memoryLimitMb: job.memoryLimitMb,
      });
      const testEndMs = Date.now();
      opts.metrics?.recordRunTestSeconds((testEndMs - testStartMs) / 1000);

      spans.push({
        traceId: traceCtx.traceId,
        spanId: generateSpanId(),
        parentSpanId: traceCtx.spanId,
        name: "judge.run_test",
        startTimeMs: testStartMs,
        endTimeMs: testEndMs,
        attributes: {
          "submission.id": job.submissionId,
          "test.order_index": tc.orderIndex,
          "test.verdict": run.verdict,
          "test.cpu_time_ms": run.cpuTimeMs,
          "test.memory_kb": run.memoryKb,
        },
        statusCode: run.verdict === "AC" ? 1 : 2,
      });

      testResults.push({
        testCaseId: tc.testCaseId,
        orderIndex: tc.orderIndex,
        verdict: run.verdict,
        cpuTimeMs: run.cpuTimeMs,
        memoryKb: run.memoryKb,
      });

      if (overallVerdict === "AC" && run.verdict !== "AC") {
        overallVerdict = run.verdict;
      }
    }

    const jobEndMs = Date.now();
    opts.metrics?.recordJobCompleted(overallVerdict);

    spans.push({
      traceId: traceCtx.traceId,
      spanId: traceCtx.spanId,
      parentSpanId: traceCtx.parentSpanId,
      name: "judge.process_job",
      startTimeMs: jobStartMs,
      endTimeMs: jobEndMs,
      attributes: {
        "submission.id": job.submissionId,
        "lab.id": job.labId,
        "judge.verdict": overallVerdict,
        "judge.test_count": testResults.length,
      },
      statusCode: 1,
    });

    await opts.tracer?.exportSpans(spans);

    emitJudgeLog(
      {
        level: "info",
        msg: "judge.job.completed",
        submissionId: job.submissionId,
        labId: job.labId,
        jobId: job.jobId,
        traceId: traceCtx.traceId,
        verdict: overallVerdict,
        durationMs: jobEndMs - jobStartMs,
        testCount: testResults.length,
      },
      opts.logSink,
    );

    return {
      submissionId: job.submissionId,
      labId: job.labId,
      overallVerdict,
      testResults,
      completedAt: new Date().toISOString(),
      traceparent: traceCtx.traceparent,
    };
  } finally {
    opts.metrics?.decInFlight();
  }
}

export async function startStandaloneJudgeWorker(
  executor: SandboxExecutor = new DockerSandboxExecutor(),
): Promise<void> {
  // MUST validate zero secrets BEFORE opening Redis connection (Chuẩn 9)
  assertZeroSecretsInJudgeEnv(process.env);
  const redisUrl = process.env.JUDGE_REDIS_URL ?? "redis://localhost:6379";
  const metricsPort = Number(process.env.JUDGE_METRICS_PORT ?? 9102);

  const redis = new Redis(redisUrl);
  const queueClient = new RedisWorkerQueueClient(redis);
  const metrics = new JudgeMetricsRegistry();
  const tracer = new JudgeOtlpExporter();
  const metricsServer = startJudgeMetricsServer(metricsPort, metrics);
  const runner = new JudgeQueueRunner(queueClient, executor, new Set(), {
    tracer,
    metrics,
  });

  const shutdown = async () => {
    runner.stop();
    if (metricsServer) metricsServer.close();
    await redis.quit();
    process.exit(0);
  };
  process.on("SIGINT", () => void shutdown());
  process.on("SIGTERM", () => void shutdown());

  emitJudgeLog({
    level: "info",
    msg: `judge.worker.started (zero secrets verified, metricsPort=${metricsPort})`,
  });
  await runner.runLoop({ blockTimeoutSeconds: 2 });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  void startStandaloneJudgeWorker();
}
