import { pathToFileURL } from "node:url";
import { Redis } from "ioredis";
import type { JudgeJobPayload, JudgeResultPayload, JudgeTestCaseVerdict } from "@leetkob/contracts";
import { initTelemetry, setSpanAttributes, withSpan } from "@leetkob/telemetry";
import { judgeLogger } from "./logger.js";
import { DockerSandboxExecutor } from "./docker-sandbox.js";
import { assertZeroSecretsInJudgeEnv } from "./sandbox.js";
import {
  JudgeQueueRunner,
  RedisWorkerQueueClient,
  resolveJudgeConcurrency,
  type SandboxExecutorProvider,
} from "./queue-runner.js";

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

/**
 * Processes a single JudgeJobPayload idempotently.
 * Returns only verdicts & resource metrics — NEVER includes test input/output (FAQ-02).
 */
export async function processJudgeJob(
  job: JudgeJobPayload,
  executor: SandboxExecutor,
): Promise<JudgeResultPayload> {
  const ids = { submissionId: job.submissionId, labId: job.labId, jobId: job.jobId };
  const compileRes = await withSpan("judge.compile", { attributes: ids }, async (span) => {
    const r = await executor.compile(job.sourceCode);
    setSpanAttributes(span, { "leetkob.compile_ok": r.ok });
    return r;
  });
  if (!compileRes.ok) {
    return {
      submissionId: job.submissionId,
      labId: job.labId,
      overallVerdict: "CE",
      compileMessage: compileRes.message.slice(0, 4096),
      testResults: [],
      completedAt: new Date().toISOString(),
    };
  }

  const testResults: JudgeTestCaseVerdict[] = [];
  let overallVerdict: JudgeResultPayload["overallVerdict"] = "AC";

  for (const tc of job.testCases) {
    const run = await withSpan(
      "judge.test",
      { attributes: { ...ids, "leetkob.test_order": tc.orderIndex } },
      async (span) => {
        const r = await executor.runTestCase({
          stdin: tc.input,
          expectedOutput: tc.expectedOutput,
          cpuTimeLimitSeconds: job.cpuTimeLimitSeconds,
          memoryLimitMb: job.memoryLimitMb,
        });
        setSpanAttributes(span, {
          "leetkob.verdict": r.verdict,
          "leetkob.cpu_time_ms": r.cpuTimeMs,
          "leetkob.memory_kb": r.memoryKb,
        });
        return r;
      },
    );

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

  return {
    submissionId: job.submissionId,
    labId: job.labId,
    overallVerdict,
    testResults,
    completedAt: new Date().toISOString(),
  };
}

export async function startStandaloneJudgeWorker(
  executorOrFactory: SandboxExecutorProvider = () => new DockerSandboxExecutor(),
): Promise<void> {
  // MUST validate zero secrets BEFORE opening Redis connection (Chuẩn 9)
  assertZeroSecretsInJudgeEnv(process.env);
  const telemetry = initTelemetry({ defaultServiceName: "leetkob-judge" });
  const redisUrl = process.env.JUDGE_REDIS_URL ?? "redis://localhost:6379";
  const concurrency = resolveJudgeConcurrency(process.env);

  const primaryRedis = new Redis(redisUrl);
  const slotRedisClients: Redis[] = [primaryRedis];
  const primaryQueueClient = new RedisWorkerQueueClient(primaryRedis);
  const runner = new JudgeQueueRunner(primaryQueueClient, executorOrFactory);

  let shuttingDown = false;
  const shutdown = async () => {
    if (shuttingDown) return;
    shuttingDown = true;
    runner.stop();
    await Promise.allSettled(slotRedisClients.map((client) => client.quit()));
    await telemetry.shutdown();
    process.exit(0);
  };
  process.on("SIGINT", () => void shutdown());
  process.on("SIGTERM", () => void shutdown());

  judgeLogger.info(
    { telemetry: telemetry.enabled, concurrency },
    "standalone worker started (zero secrets verified), listening on Redis queue",
  );
  await runner.runLoop({
    blockTimeoutSeconds: 2,
    concurrency,
    createSlotQueue: () => {
      const dup = primaryRedis.duplicate();
      slotRedisClients.push(dup);
      return new RedisWorkerQueueClient(dup);
    },
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  void startStandaloneJudgeWorker();
}
