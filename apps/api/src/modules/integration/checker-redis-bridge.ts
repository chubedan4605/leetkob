import crypto from "node:crypto";
import type { Redis } from "ioredis";
import { instruments, traceparentOf, withSpan } from "@leetkob/telemetry";
import { labSpend } from "../observability/lab-spend.js";
import { apiLogger } from "../../common/logger.js";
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
    modelCalls: parsedRaw.modelCalls ?? parsedRaw.model_calls,
    traceparent: parsedRaw.traceparent,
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
export function createAcceptedToRedisCheckerConsumer(deps: {
  judgeTransport: JudgeQueueTransport;
  checkerTransport: CheckerQueueTransport;
  repo: SubmissionsRepository;
  clock?: () => Date;
}): VerdictResultConsumer {
  const clock = deps.clock ?? (() => new Date());

  return new VerdictResultConsumer(
    deps.judgeTransport,
    deps.repo,
    async (result: JudgeResultPayload) => {
      if (result.overallVerdict !== "AC") {
        return;
      }

      const submission = await deps.repo.findSubmissionById(result.submissionId);
      if (!submission) return;

      const lab = await deps.repo.findLabById(result.labId);
      if (!lab || !lab.constraints || lab.constraints.length === 0) {
        return;
      }

      const jobId = crypto.randomUUID();
      const job: CheckerJobPayload = CheckerJobPayloadSchema.parse({
        jobId,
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
      });

      await withSpan(
        "checker.enqueue",
        { attributes: { submissionId: submission.id, labId: lab.id, jobId } },
        async () => {
          // Taken inside the span so checker.job becomes its child.
          const traced = { ...job, traceparent: traceparentOf() };
          await deps.checkerTransport.enqueueCheckerJob(JSON.stringify(traced));
        },
      );
      apiLogger.info({ submissionId: submission.id, labId: lab.id, jobId }, "checker job queued");
    },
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
  ) {
    void _randomFn;
  }

  /**
   * Returns null when the queue is empty and "dead-lettered" when the popped message did not
   * match the contract; such a message is moved to the dead list with the error, never dropped.
   */
  async consumeOne(): Promise<ConsumedCheckerEvent | "dead-lettered" | null> {
    const raw = await this.checkerTransport.popCheckerResult();
    if (!raw) return null;

    let payload: CheckerResultPayload;
    try {
      payload = parseCheckerResultMessage(raw);
    } catch (err) {
      await this.checkerTransport.deadLetterCheckerResult(
        raw,
        err instanceof Error ? err.message : String(err),
      );
      return "dead-lettered";
    }
    const ids = { submissionId: payload.submissionId, labId: payload.labId };
    return withSpan(
      "findings.store",
      {
        parentTraceparent: payload.traceparent ?? null,
        attributes: {
          ...ids,
          jobId: payload.jobId,
          "gen_ai.request.model": payload.model,
          "leetkob.cost_usd": payload.costUsd,
        },
      },
      async () => {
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

        const verdicts: Record<string, number> = {};
        for (const item of payload.results) {
          verdicts[item.verdict] = (verdicts[item.verdict] ?? 0) + 1;
          instruments().findings.add(1, { verdict: item.verdict, source: item.source });
        }
        const lab = await this.repo.findLabById(payload.labId);
        if (lab) {
          labSpend.set(lab.id, { spentUsd: lab.spentCostUsd ?? 0, maxUsd: lab.maxCostUsd ?? 0 });
        }
        apiLogger.info(
          {
            ...ids,
            jobId: payload.jobId,
            verdicts,
            costUsd: payload.costUsd,
            model: payload.model,
          },
          "checker findings stored",
        );
        return { payload, savedFindings };
      },
    );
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
