import crypto from "node:crypto";
import type { Redis } from "ioredis";
import {
  CHECKER_QUEUE_KEYS,
  CheckerJobPayloadSchema,
  CheckerResultPayloadSchema,
  QUEUE_KEYS,
  type CheckerJobPayload,
  type CheckerProposalItem,
  type CheckerResultPayload,
  type JudgeResultPayload,
} from "@leetkob/contracts";
import type { MetricsRegistry } from "../../common/metrics.js";
import { resolveOrCreateTraceContext, type OtlpTraceExporter } from "../../common/telemetry.js";
import type { JudgeQueueTransport } from "../queue/judge-queue.js";
import type {
  ReviewQueueFindingRecord,
  SubmissionsRepository,
} from "../submissions/submissions.repository.js";
import { VerdictResultConsumer } from "../submissions/verdict-consumer.js";

export interface CheckerQueueKeysConfig {
  jobsKey: string;
  resultsKey: string;
  deadKey: string;
}

export function resolveCheckerQueueKeys(
  env: NodeJS.ProcessEnv = process.env,
): CheckerQueueKeysConfig {
  return {
    jobsKey: env.CHECKER_JOBS_QUEUE?.trim() || QUEUE_KEYS.CHECKER_JOBS,
    resultsKey: env.CHECKER_RESULTS_QUEUE?.trim() || QUEUE_KEYS.CHECKER_RESULTS,
    deadKey: env.CHECKER_DEAD_QUEUE?.trim() || CHECKER_QUEUE_KEYS.dead,
  };
}

export interface CheckerQueueTransport {
  enqueueCheckerJob(rawPayload: string): Promise<void>;
  popCheckerResult(): Promise<string | null>;
  pushCheckerResult(rawPayload: string): Promise<void>;
  /** Keeps a result the API could not ingest, with the reason, instead of dropping it. */
  deadLetterCheckerResult(rawPayload: string, error: string): Promise<void>;
}

export class RedisCheckerQueueTransport implements CheckerQueueTransport {
  private readonly keys: CheckerQueueKeysConfig;

  constructor(
    private readonly redis: Redis,
    keys: CheckerQueueKeysConfig = resolveCheckerQueueKeys(),
  ) {
    this.keys = keys;
  }

  async enqueueCheckerJob(rawPayload: string): Promise<void> {
    await this.redis.lpush(this.keys.jobsKey, rawPayload);
  }

  async popCheckerResult(): Promise<string | null> {
    return this.redis.rpop(this.keys.resultsKey);
  }

  async pushCheckerResult(rawPayload: string): Promise<void> {
    await this.redis.lpush(this.keys.resultsKey, rawPayload);
  }

  async deadLetterCheckerResult(rawPayload: string, error: string): Promise<void> {
    await this.redis.lpush(this.keys.deadKey, deadLetterEntry(rawPayload, error));
  }
}

function deadLetterEntry(rawPayload: string, error: string): string {
  return JSON.stringify({ raw: rawPayload, error, source: "api", at: new Date().toISOString() });
}

export class InMemoryCheckerQueueTransport implements CheckerQueueTransport {
  public readonly jobs: string[] = [];
  public readonly results: string[] = [];
  public readonly dead: string[] = [];

  async enqueueCheckerJob(rawPayload: string): Promise<void> {
    this.jobs.unshift(rawPayload);
  }

  async popCheckerJob(): Promise<string | null> {
    const next = this.jobs.pop();
    return next ?? null;
  }

  async popCheckerResult(): Promise<string | null> {
    const next = this.results.pop();
    return next ?? null;
  }

  async pushCheckerResult(rawPayload: string): Promise<void> {
    this.results.unshift(rawPayload);
  }

  async deadLetterCheckerResult(rawPayload: string, error: string): Promise<void> {
    this.dead.unshift(deadLetterEntry(rawPayload, error));
  }
}

/**
 * Normalizes both camelCase (`@leetkob/contracts`) and Python snake_case (`apps/checker`)
 * payloads read from Redis `checker:results` so API & TV3 worker interoperate seamlessly.
 */
export function parseCheckerResultMessage(raw: string): CheckerResultPayload {
  const parsedRaw = JSON.parse(raw) as Record<string, unknown>;
  const rawItems = Array.isArray(parsedRaw.results) ? parsedRaw.results : [];

  const normalizedItems = rawItems.map((entry) => {
    const obj = (entry ?? {}) as Record<string, unknown>;
    return {
      constraintId: obj.constraintId ?? obj.constraint,
      source: obj.source ?? "LLM",
      verdict: obj.verdict,
      evidence: Array.isArray(obj.evidence) ? obj.evidence : [],
      reason: typeof obj.reason === "string" ? obj.reason : "",
      ...(obj.unsureReason || obj.unsure_reason
        ? { unsureReason: obj.unsureReason ?? obj.unsure_reason }
        : {}),
    };
  });

  const normalized = {
    jobId: parsedRaw.jobId ?? parsedRaw.job_id,
    submissionId: parsedRaw.submissionId ?? parsedRaw.submission_id,
    labId: parsedRaw.labId ?? parsedRaw.lab_id,
    model: parsedRaw.model ?? "unknown",
    promptVersion: parsedRaw.promptVersion ?? parsedRaw.prompt_version ?? "v1",
    results: normalizedItems,
    checkedAt: parsedRaw.checkedAt ?? parsedRaw.checked_at ?? new Date().toISOString(),
    costUsd: parsedRaw.costUsd ?? parsedRaw.cost_usd ?? parsedRaw.estimatedCostUsd ?? 0,
    inputTokens: parsedRaw.inputTokens ?? parsedRaw.input_tokens,
    outputTokens: parsedRaw.outputTokens ?? parsedRaw.output_tokens,
    latencyMs: parsedRaw.latencyMs ?? parsedRaw.latency_ms,
    sanitizedSource: parsedRaw.sanitizedSource ?? parsedRaw.sanitized_source,
    rawResponseJson: parsedRaw.rawResponseJson ?? parsedRaw.raw_response_json ?? parsedRaw,
  };

  return CheckerResultPayloadSchema.parse(normalized);
}

/**
 * PA#3 TV3 Bridge Part 1:
 * Consumes `judge:results`. When a submission is judged `AC`, pushes a validated
 * `CheckerJobPayload` (including lab spend & hard cost cap) onto Redis `checker:jobs`.
 * Non-Accepted submissions (`WA`, `TLE`, `MLE`, `RE`, `CE`) NEVER invoke the checker (FAQ-04).
 */
export interface BridgeLogger {
  info(obj: Record<string, unknown>, msg: string): void;
  warn?(obj: Record<string, unknown>, msg: string): void;
}

export function createAcceptedToRedisCheckerConsumer(deps: {
  judgeTransport: JudgeQueueTransport;
  checkerTransport: CheckerQueueTransport;
  repo: SubmissionsRepository;
  clock?: () => Date;
  metrics?: MetricsRegistry;
  tracer?: OtlpTraceExporter;
  logger?: BridgeLogger;
}): VerdictResultConsumer {
  const clock = deps.clock ?? (() => new Date());

  return new VerdictResultConsumer(
    deps.judgeTransport,
    deps.repo,
    async (result: JudgeResultPayload) => {
      const startTimeMs = Date.now();
      const traceCtx = resolveOrCreateTraceContext(result.traceparent);
      const submission = await deps.repo.findSubmissionById(result.submissionId);
      deps.metrics?.recordJudgeResult(result, submission?.receivedAt);

      deps.logger?.info(
        {
          service: "leetkob-api",
          submissionId: result.submissionId,
          labId: result.labId,
          traceId: traceCtx.traceId,
          verdict: result.overallVerdict,
        },
        "judge.result.persisted",
      );

      if (result.overallVerdict !== "AC") {
        if (deps.tracer) {
          void deps.tracer.exportSpan({
            traceId: traceCtx.traceId,
            spanId: traceCtx.spanId,
            parentSpanId: traceCtx.parentSpanId,
            name: "api.judge_result_ingested",
            kind: 5,
            startTimeMs,
            endTimeMs: Date.now(),
            attributes: {
              "submission.id": result.submissionId,
              "lab.id": result.labId,
              "judge.verdict": result.overallVerdict,
            },
          });
        }
        return;
      }

      if (!submission) return;

      const lab = await deps.repo.findLabById(result.labId);
      if (!lab || !lab.constraints || lab.constraints.length === 0) {
        return;
      }

      const job: CheckerJobPayload = CheckerJobPayloadSchema.parse({
        jobId: crypto.randomUUID(),
        submissionId: submission.id,
        labId: lab.id,
        statementMd: lab.statementMd ?? lab.title,
        sourceCode: submission.sourceCode,
        constraints: lab.constraints.map((c) => ({
          id: c.code ?? c.id,
          description: c.description,
          deduction: c.deduction,
        })),
        labSpentUsd: lab.spentCostUsd ?? 0,
        labMaxCostUsd: lab.maxCostUsd ?? Number(process.env.LAB_MAX_COST_USD ?? 1.0),
        enqueuedAt: clock().toISOString(),
        traceparent: traceCtx.traceparent,
      });

      await deps.checkerTransport.enqueueCheckerJob(JSON.stringify(job));

      deps.logger?.info(
        {
          service: "leetkob-api",
          submissionId: submission.id,
          labId: lab.id,
          jobId: job.jobId,
          traceId: traceCtx.traceId,
          constraintCount: job.constraints.length,
        },
        "checker.job.enqueued",
      );

      if (deps.tracer) {
        void deps.tracer.exportSpan({
          traceId: traceCtx.traceId,
          spanId: traceCtx.spanId,
          parentSpanId: traceCtx.parentSpanId,
          name: "api.enqueue_checker_job",
          kind: 4,
          startTimeMs,
          endTimeMs: Date.now(),
          attributes: {
            "submission.id": submission.id,
            "lab.id": lab.id,
            "checker.job_id": job.jobId,
            "judge.verdict": result.overallVerdict,
          },
        });
      }
    },
    { invokeOnAllVerdicts: true },
  );
}

export interface ConsumedCheckerEvent {
  payload: CheckerResultPayload;
  savedFindings: ReviewQueueFindingRecord[];
}

/**
 * PA#3 TV3 Bridge Part 2:
 * Consumes `checker:results` from Redis, persists `CheckRun` + lab cost spend, and writes
 * every constraint verdict into `Finding` for the TA Review Queue (including A5).
 *
 * SYLLABUS RULE GUARD:
 * - Findings NEVER mutate student marks and NEVER reach students before TA reviews & publishes.
 * - Every `violation` and `unsure` enters as `PENDING`; `pass` verdicts are stored with
 *   deterministic 10% audit sampling (`isSampledPass`, FAQ-10) so TAs can see all verdicts.
 */
export class CheckerResultConsumer {
  constructor(
    private readonly checkerTransport: CheckerQueueTransport,
    private readonly repo: SubmissionsRepository,
    _randomFn?: () => number,
    private readonly telemetry?: {
      metrics?: MetricsRegistry;
      tracer?: OtlpTraceExporter;
      logger?: BridgeLogger;
    },
  ) {
    void _randomFn;
  }

  /**
   * Returns null when the queue is empty and "dead-lettered" when the popped message did not
   * match the contract; such a message is moved to the dead list with the error, never dropped.
   */
  async consumeOne(): Promise<ConsumedCheckerEvent | "dead-lettered" | null> {
    const startTimeMs = Date.now();
    const raw = await this.checkerTransport.popCheckerResult();
    if (!raw) return null;

    let payload: CheckerResultPayload;
    let incomingTraceparent: string | undefined;
    try {
      const parsedObj = JSON.parse(raw) as Record<string, unknown>;
      if (typeof parsedObj.traceparent === "string") {
        incomingTraceparent = parsedObj.traceparent;
      }
      payload = parseCheckerResultMessage(raw);
    } catch (err) {
      await this.checkerTransport.deadLetterCheckerResult(
        raw,
        err instanceof Error ? err.message : String(err),
      );
      return "dead-lettered";
    }
    const submission = await this.repo.findSubmissionById(payload.submissionId);
    if (!submission) {
      return null;
    }

    await this.repo.recordCheckRunAndSpend({
      submissionId: payload.submissionId,
      labId: payload.labId,
      model: payload.model,
      promptVersion: payload.promptVersion,
      sanitizedSource: payload.sanitizedSource ?? "",
      rawResponseJson: payload.rawResponseJson ?? payload,
      inputTokens: payload.inputTokens ?? 0,
      outputTokens: payload.outputTokens ?? 0,
      costUsd: payload.costUsd ?? 0,
      latencyMs: payload.latencyMs ?? 0,
    });

    const labAfterSpend = await this.repo.findLabById(payload.labId);
    this.telemetry?.metrics?.recordCheckerResult(payload, {
      labSpentUsd: labAfterSpend?.spentCostUsd,
      labMaxCostUsd: labAfterSpend?.maxCostUsd,
    });

    const findingsToStore: Array<Omit<ReviewQueueFindingRecord, "id" | "createdAt">> =
      payload.results.map((item: CheckerProposalItem) => {
        // Theo Brief Sec. 3, FAQ-10 & PA#4 Criterion 4:
        // `pass` verdicts enter unsampled first; the server draws an exact random ceil(10%)
        // sample across the lab via `ensurePassSamplingForLab` (never per-item Bernoulli).
        const requiresReview = item.verdict === "violation" || item.verdict === "unsure";
        return {
          ...item,
          labId: payload.labId,
          submissionId: payload.submissionId,
          studentId: submission.studentId,
          model: payload.model,
          promptVersion: payload.promptVersion,
          isSampledPass: false,
          taDecision: requiresReview ? "PENDING" : "APPROVED_PASS",
        };
      });

    const savedFindings = await this.repo.saveReviewQueueFindings(findingsToStore);

    const traceCtx = resolveOrCreateTraceContext(incomingTraceparent);
    const unsureCount = payload.results.filter((r) => r.verdict === "unsure").length;
    this.telemetry?.logger?.info(
      {
        service: "leetkob-api",
        submissionId: payload.submissionId,
        labId: payload.labId,
        jobId: payload.jobId,
        traceId: traceCtx.traceId,
        model: payload.model,
        costUsd: payload.costUsd,
        findingsCount: savedFindings.length,
        unsureCount,
      },
      "checker.verdicts.stored",
    );

    if (this.telemetry?.tracer) {
      void this.telemetry.tracer.exportSpan({
        traceId: traceCtx.traceId,
        spanId: traceCtx.spanId,
        parentSpanId: traceCtx.parentSpanId,
        name: "api.store_verdicts",
        kind: 5,
        startTimeMs,
        endTimeMs: Date.now(),
        attributes: {
          "submission.id": payload.submissionId,
          "lab.id": payload.labId,
          "gen_ai.request.model": payload.model,
          "leetkob.cost_usd": payload.costUsd,
          "leetkob.findings_count": savedFindings.length,
          "leetkob.unsure_count": unsureCount,
        },
      });
    }

    return { payload, savedFindings };
  }

  async drainAll(): Promise<ConsumedCheckerEvent[]> {
    const events: ConsumedCheckerEvent[] = [];
    while (true) {
      const ev = await this.consumeOne();
      if (!ev) break;
      if (ev !== "dead-lettered") events.push(ev);
    }
    return events;
  }
}
