import Fastify, { type FastifyInstance } from "fastify";
import cors from "@fastify/cors";
import type { VersionResponse } from "@leetkob/contracts";
import { MetricsRegistry } from "./common/metrics.js";
import { problemErrorHandler } from "./common/problem-error.js";
import { buildFastifyLoggerOptions, OtlpTraceExporter } from "./common/telemetry.js";
import { resolveVersionInfo } from "./common/version.js";
import { InMemoryAuthRepository, type AuthRepository } from "./modules/auth/auth.repository.js";
import { registerAppealRoutes } from "./modules/appeals/appeals.routes.js";
import { registerAuthRoutes } from "./modules/auth/auth.routes.js";
import { seedInMemoryDemoAccounts } from "./modules/auth/test-accounts.js";
import { registerLabRoutes } from "./modules/labs/labs.routes.js";
import { registerReviewRoutes } from "./modules/review/review.routes.js";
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
  logger?: boolean;
  passSampleRng?: () => number;
  ssePollIntervalMs?: number;
  sseMaxDurationMs?: number;
  versionInfo?: Partial<VersionResponse>;
  metrics?: MetricsRegistry;
  tracer?: OtlpTraceExporter;
  onMetricsScrape?: () => Promise<void>;
}

export async function buildApp(options: BuildAppOptions = {}): Promise<FastifyInstance> {
  const app = Fastify({
    logger: buildFastifyLoggerOptions(options.logger ?? false),
    bodyLimit: 256 * 1024, // Allow JSON wrapper around >64KB code so our route returns clean RFC 9457 413
  });

  const metrics = options.metrics ?? new MetricsRegistry();
  const tracer =
    options.tracer ??
    new OtlpTraceExporter({
      serviceName: "leetkob-api",
    });

  // Track HTTP request rate, errors, and duration (excluding /metrics scrapes)
  const reqStartTimes = new WeakMap<object, number>();
  app.addHook("onRequest", async (request) => {
    reqStartTimes.set(request, performance.now());
  });
  app.addHook("onResponse", async (request, reply) => {
    const route = request.routeOptions?.url ?? request.url.split("?")[0] ?? "unknown";
    if (route === "/metrics") return;
    const start = reqStartTimes.get(request);
    const durationSeconds = start !== undefined ? (performance.now() - start) / 1000 : 0;
    metrics.recordHttpRequest({
      method: request.method,
      route,
      statusCode: reply.statusCode,
      durationSeconds,
    });
  });

  await app.register(cors, {
    origin: process.env.CORS_ORIGIN ?? "http://localhost:5173",
  });

  app.setErrorHandler(problemErrorHandler);

  const clock = options.clock ?? (() => new Date());
  const versionPayload = resolveVersionInfo(process.env, clock, options.versionInfo);

  app.get("/health", async () => ({
    status: "ok",
    service: "leetkob-api",
    timestamp: clock().toISOString(),
  }));

  app.get("/api/v1/version", async (_request, reply) => {
    reply.header("Cache-Control", "no-store");
    return versionPayload;
  });

  app.get("/version", async (_request, reply) => {
    reply.header("Cache-Control", "no-store");
    return versionPayload;
  });

  // Internal Prometheus scrape endpoint (NOT proxied publicly by Caddyfile)
  app.get("/metrics", async (_request, reply) => {
    if (options.onMetricsScrape) {
      await options.onMetricsScrape();
    }
    reply.header("Content-Type", "text/plain; version=0.0.4; charset=utf-8");
    return reply.send(metrics.renderPrometheus());
  });

  const defaultSubRepo = options.repo ? null : new InMemorySubmissionsRepository();
  const repo = options.repo ?? defaultSubRepo!;
  let authRepo = options.authRepo;
  if (!authRepo) {
    const inMemAuth = new InMemoryAuthRepository();
    seedInMemoryDemoAccounts(inMemAuth, defaultSubRepo ?? undefined);
    authRepo = inMemAuth;
  }

  const queue: JudgeQueueEnqueuer = options.queue ?? {
    async enqueueSubmission() {
      // Default no-op in standalone dev; production wires Redis stream / BullMQ producer
    },
  };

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
    tracer,
  });

  return app;
}
