import { PrismaClient } from "@prisma/client";
import { Redis } from "ioredis";
import { buildApp } from "./app.js";
import { MetricsRegistry, refreshRedisQueueMetrics } from "./common/metrics.js";
import { OtlpTraceExporter } from "./common/telemetry.js";
import { PrismaAuthRepository } from "./modules/auth/auth.repository.js";
import { createAcceptedToReviewConsumer } from "./modules/integration/accepted-to-review-pipeline.js";
import { PythonSubprocessCheckerClient } from "./modules/integration/checker-client.js";
import {
  CheckerResultConsumer,
  RedisCheckerQueueTransport,
  createAcceptedToRedisCheckerConsumer,
  resolveCheckerQueueKeys,
} from "./modules/integration/checker-redis-bridge.js";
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

  const metrics = new MetricsRegistry();
  const tracer = new OtlpTraceExporter({ serviceName: "leetkob-api" });
  const checkerKeys = resolveCheckerQueueKeys();

  const app = await buildApp({
    logger: true,
    authRepo,
    repo,
    queue,
    metrics,
    tracer,
    onMetricsScrape: redis
      ? async () => {
          try {
            await refreshRedisQueueMetrics(redis, metrics, checkerKeys);
          } catch {
            // Keep /metrics available even if Redis briefly blips
          }
        }
      : undefined,
  });

  // Start background consumers when both DB and Redis are wired:
  // 1) Drain `judge:results` -> save Judge verdict once -> on `AC`, enqueue `checker:jobs` (or run subprocess)
  // 2) Drain `checker:results` -> persist `CheckRun` (cost cap tracking) + `Finding` for TA Review Queue
  let pollTimer: NodeJS.Timeout | undefined;
  if (redis && judgeTransport && repo) {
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
            metrics,
            tracer,
            logger: app.log,
          });

    const checkerResultConsumer = new CheckerResultConsumer(checkerTransport, repo, undefined, {
      metrics,
      tracer,
      logger: app.log,
    });

    let polling = false;
    pollTimer = setInterval(() => {
      if (polling) return;
      polling = true;
      void (async () => {
        try {
          await judgeConsumer.drainAll();
          await checkerResultConsumer.drainAll();
          await refreshRedisQueueMetrics(redis, metrics, checkerKeys);
        } catch (err) {
          app.log.error({ err }, "[leetkob-api] Background queue consumer error");
        } finally {
          polling = false;
        }
      })();
    }, 300);

    app.log.info(
      { checkerMode, checkerKeys, otlpEnabled: tracer.enabled },
      "[leetkob-api] Background Judge & Checker Redis consumers started.",
    );
  }

  const shutdown = async () => {
    if (pollTimer) clearInterval(pollTimer);
    await app.close();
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
