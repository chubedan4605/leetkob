import { Redis } from "ioredis";
import { buildApp } from "./app.js";
import { QueueBasedJudgeEnqueuer, RedisJudgeQueueTransport } from "./modules/queue/judge-queue.js";

async function start(): Promise<void> {
  const port = Number(process.env.PORT ?? 3001);
  const redisUrl = process.env.REDIS_URL;

  const redis = redisUrl ? new Redis(redisUrl) : undefined;
  const queue = redis
    ? new QueueBasedJudgeEnqueuer(new RedisJudgeQueueTransport(redis))
    : undefined;

  const app = await buildApp({ logger: true, queue });

  const shutdown = async () => {
    await app.close();
    if (redis) await redis.quit();
    process.exit(0);
  };
  process.on("SIGINT", () => void shutdown());
  process.on("SIGTERM", () => void shutdown());

  try {
    await app.listen({ port, host: "0.0.0.0" });
  } catch (err) {
    app.log.error(err);
    if (redis) await redis.quit();
    process.exit(1);
  }
}

void start();
