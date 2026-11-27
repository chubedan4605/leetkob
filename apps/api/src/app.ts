import Fastify, { type FastifyInstance } from "fastify";
import cors from "@fastify/cors";
import { problemErrorHandler } from "./common/problem-error.js";
import {
  InMemorySubmissionsRepository,
  type SubmissionsRepository,
} from "./modules/submissions/submissions.repository.js";
import {
  registerSubmissionRoutes,
  type JudgeQueueEnqueuer,
} from "./modules/submissions/submissions.routes.js";

export interface BuildAppOptions {
  repo?: SubmissionsRepository;
  clock?: () => Date;
  queue?: JudgeQueueEnqueuer;
  logger?: boolean;
}

export async function buildApp(options: BuildAppOptions = {}): Promise<FastifyInstance> {
  const app = Fastify({
    logger: options.logger ?? false,
    bodyLimit: 256 * 1024, // Allow JSON wrapper around >64KB code so our route returns clean RFC 9457 413
  });

  await app.register(cors, {
    origin: process.env.CORS_ORIGIN ?? "http://localhost:5173",
  });

  app.setErrorHandler(problemErrorHandler);

  app.get("/health", async () => ({
    status: "ok",
    service: "leetkob-api",
    timestamp: (options.clock ?? (() => new Date()))().toISOString(),
  }));

  const repo = options.repo ?? new InMemorySubmissionsRepository();
  const clock = options.clock ?? (() => new Date());
  const queue: JudgeQueueEnqueuer = options.queue ?? {
    async enqueueSubmission() {
      // Default no-op in standalone dev; production wires Redis stream / BullMQ producer
    },
  };

  registerSubmissionRoutes(app, { repo, clock, queue });

  return app;
}
