import Fastify, { type FastifyInstance, type FastifyServerOptions } from "fastify";
import cors from "@fastify/cors";
import { registerHttpTelemetry } from "./modules/observability/http-telemetry.js";
import { problemErrorHandler } from "./common/problem-error.js";
import { InMemoryAuthRepository, type AuthRepository } from "./modules/auth/auth.repository.js";
import { registerAppealRoutes } from "./modules/appeals/appeals.routes.js";
import { registerAuthRoutes } from "./modules/auth/auth.routes.js";
import { seedInMemoryDemoAccounts } from "./modules/auth/test-accounts.js";
import { registerLabRoutes } from "./modules/labs/labs.routes.js";
import { registerReviewRoutes } from "./modules/review/review.routes.js";
import { registerVersionRoutes } from "./modules/version/version.routes.js";
import {
  InMemorySubmissionsRepository,
  type SubmissionsRepository,
} from "./modules/submissions/submissions.repository.js";
import {
  registerSubmissionRoutes,
  type JudgeQueueEnqueuer,
} from "./modules/submissions/submissions.routes.js";

export interface BuildAppOptions {
  authRepo?: AuthRepository;
  repo?: SubmissionsRepository;
  clock?: () => Date;
  queue?: JudgeQueueEnqueuer;
  jwtSecret?: string;
  logger?: FastifyServerOptions["logger"];
  passSampleRng?: () => number;
  ssePollIntervalMs?: number;
  sseMaxDurationMs?: number;
}

export async function buildApp(options: BuildAppOptions = {}): Promise<FastifyInstance> {
  const app = Fastify({
    logger: options.logger ?? false,
    bodyLimit: 256 * 1024, // Allow JSON wrapper around >64KB code so our route returns clean RFC 9457 413
  });

  await app.register(cors, {
    origin: process.env.CORS_ORIGIN ?? "http://localhost:5173",
  });

  registerHttpTelemetry(app);
  app.setErrorHandler(problemErrorHandler);

  app.get("/health", async () => ({
    status: "ok",
    service: "leetkob-api",
    timestamp: (options.clock ?? (() => new Date()))().toISOString(),
  }));

  const defaultSubRepo = options.repo ? null : new InMemorySubmissionsRepository();
  const repo = options.repo ?? defaultSubRepo!;
  let authRepo = options.authRepo;
  if (!authRepo) {
    const inMemAuth = new InMemoryAuthRepository();
    seedInMemoryDemoAccounts(inMemAuth, defaultSubRepo ?? undefined);
    authRepo = inMemAuth;
  }

  const clock = options.clock ?? (() => new Date());
  const queue: JudgeQueueEnqueuer = options.queue ?? {
    async enqueueSubmission() {
      // Default no-op in standalone dev; production wires Redis stream / BullMQ producer
    },
  };

  registerVersionRoutes(app);
  registerAuthRoutes(app, { authRepo, clock, jwtSecret: options.jwtSecret });
  registerLabRoutes(app, { authRepo, repo, clock, jwtSecret: options.jwtSecret });
  registerReviewRoutes(app, { repo, clock, jwtSecret: options.jwtSecret });
  registerAppealRoutes(app, { repo, clock, jwtSecret: options.jwtSecret });
  registerSubmissionRoutes(app, {
    repo,
    clock,
    queue,
    jwtSecret: options.jwtSecret,
    passSampleRng: options.passSampleRng,
    ssePollIntervalMs: options.ssePollIntervalMs,
    sseMaxDurationMs: options.sseMaxDurationMs,
  });

  return app;
}
