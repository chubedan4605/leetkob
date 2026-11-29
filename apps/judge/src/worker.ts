import { pathToFileURL } from "node:url";
import { Redis } from "ioredis";
import type { JudgeJobPayload, JudgeResultPayload, JudgeTestCaseVerdict } from "@leetkob/contracts";
import { DockerSandboxExecutor } from "./docker-sandbox.js";
import { assertZeroSecretsInJudgeEnv } from "./sandbox.js";
import { JudgeQueueRunner, RedisWorkerQueueClient } from "./queue-runner.js";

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
  const compileRes = await executor.compile(job.sourceCode);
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
    const run = await executor.runTestCase({
      stdin: tc.input,
      expectedOutput: tc.expectedOutput,
      cpuTimeLimitSeconds: job.cpuTimeLimitSeconds,
      memoryLimitMb: job.memoryLimitMb,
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

  return {
    submissionId: job.submissionId,
    labId: job.labId,
    overallVerdict,
    testResults,
    completedAt: new Date().toISOString(),
  };
}

export async function startStandaloneJudgeWorker(
  executor: SandboxExecutor = new DockerSandboxExecutor(),
): Promise<void> {
  // MUST validate zero secrets BEFORE opening Redis connection (Chuẩn 9)
  assertZeroSecretsInJudgeEnv(process.env);
  const redisUrl = process.env.JUDGE_REDIS_URL ?? "redis://localhost:6379";
  const redis = new Redis(redisUrl);
  const queueClient = new RedisWorkerQueueClient(redis);
  const runner = new JudgeQueueRunner(queueClient, executor);

  const shutdown = async () => {
    runner.stop();
    await redis.quit();
    process.exit(0);
  };
  process.on("SIGINT", () => void shutdown());
  process.on("SIGTERM", () => void shutdown());

  console.log(
    "[leetkob-judge] Standalone worker started (zero secrets verified). Listening on Redis queue...",
  );
  await runner.runLoop({ blockTimeoutSeconds: 2 });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  void startStandaloneJudgeWorker();
}
