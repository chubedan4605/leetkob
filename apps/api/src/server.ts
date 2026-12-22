import { telemetry } from "./telemetry.js";
import { PrismaClient } from "@prisma/client";
import { Redis } from "ioredis";
import { fastifyLoggerOptions } from "@leetkob/telemetry";
import { buildApp } from "./app.js";
import { PrismaAuthRepository } from "./modules/auth/auth.repository.js";
import { createAcceptedToReviewConsumer } from "./modules/integration/accepted-to-review-pipeline.js";
import { PythonSubprocessCheckerClient } from "./modules/integration/checker-client.js";
import {
  CheckerResultConsumer,
  RedisCheckerQueueTransport,
  createAcceptedToRedisCheckerConsumer,
  resolveCheckerQueueKeys,
} from "./modules/integration/checker-redis-bridge.js";
import { registerQueueAndSpendGauges } from "./modules/observability/queue-gauges.js";
import { QueueBasedJudgeEnqueuer, RedisJudgeQueueTransport } from "./modules/queue/judge-queue.js";
import { PrismaSubmissionsRepository } from "./modules/submissions/prisma-submissions.repository.js";

async function start(): Promise<void> {
  const port = Number(process.env.PORT ?? 3001);
  const databaseUrl = process.env.DATABASE_URL;
  const redisUrl = process.env.REDIS_URL;
  const checkerMode = process.env.CHECKER_MODE ?? "redis"; // "redis" (TV3 worker) or "subprocess"

  const prisma = databaseUrl ? new PrismaClient() : undefined;
  const authRepo = prisma ? new PrismaAuthRepository(prisma) : undefined;
  const repo = prisma ? new PrismaSubmissionsRepository(prisma) : undefined;

  const redis = redisUrl ? new Redis(redisUrl) : undefined;
  const judgeTransport = redis ? new RedisJudgeQueueTransport(redis) : undefined;
  const queue = judgeTransport ? new QueueBasedJudgeEnqueuer(judgeTransport) : undefined;

  const app = await buildApp({
    logger: fastifyLoggerOptions("leetkob-api"),
    authRepo,
    repo,
    queue,
  });

  // Start background consumers when both DB and Redis are wired:
  // 1) Drain `judge:results` -> save Judge verdict once -> on `AC`, enqueue `checker:jobs` (or run subprocess)
  // 2) Drain `checker:results` -> persist `CheckRun` (cost cap tracking) + `Finding` for TA Review Queue
  let pollTimer: NodeJS.Timeout | undefined;
  if (redis && judgeTransport && repo) {
    const checkerKeys = resolveCheckerQueueKeys();
    const checkerTransport = new RedisCheckerQueueTransport(redis, checkerKeys);

    const judgeConsumer =
      checkerMode === "subprocess"
        ? createAcceptedToReviewConsumer({
            transport: judgeTransport,
            repo,
            checker: new PythonSubprocessCheckerClient(),
          })
        : createAcceptedToRedisCheckerConsumer({
            judgeTransport,
            checkerTransport,
            repo,
          });

    registerQueueAndSpendGauges(redis, {
      checkerJobs: checkerKeys.jobsKey,
      checkerProcessing: "checker:processing",
    });

    const checkerResultConsumer = new CheckerResultConsumer(checkerTransport, repo);

    let polling = false;
    pollTimer = setInterval(() => {
      if (polling) return;
      polling = true;
      void (async () => {
        try {
          await judgeConsumer.drainAll();
          await checkerResultConsumer.drainAll();
        } catch (err) {
          app.log.error({ err }, "[leetkob-api] Background queue consumer error");
        } finally {
          polling = false;
        }
      })();
    }, 300);

    app.log.info(
      { checkerMode, checkerKeys },
      "[leetkob-api] Background Judge & Checker Redis consumers started.",
    );
  }

  const shutdown = async () => {
    if (pollTimer) clearInterval(pollTimer);
    await app.close();
    await telemetry.shutdown();
    if (redis) await redis.quit();
    if (prisma) await prisma.$disconnect();
    process.exit(0);
  };
  process.on("SIGINT", () => void shutdown());
  process.on("SIGTERM", () => void shutdown());

  try {
    await app.listen({ port, host: "0.0.0.0" });
  } catch (err) {
    app.log.error(err);
    if (pollTimer) clearInterval(pollTimer);
    if (redis) await redis.quit();
    if (prisma) await prisma.$disconnect();
    process.exit(1);
  }
}

void start();
