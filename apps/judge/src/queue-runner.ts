import type { Redis } from "ioredis";
import { JudgeJobPayloadSchema, QUEUE_KEYS, type JudgeResultPayload } from "@leetkob/contracts";
import { instruments, setSpanAttributes, traceparentOf, withSpan } from "@leetkob/telemetry";
import { judgeLogger } from "./logger.js";
import { processJudgeJob, type SandboxExecutor } from "./worker.js";

/**
 * Durable Queue Client consumed by the standalone Judge Worker process (PA#3 T05 & T06).
 * Uses atomic jobs -> processing queue transition so worker crashes never drop submissions.
 */
export interface WorkerQueueClient {
  claimNextJob(blockTimeoutSeconds?: number): Promise<string | null>;
  ackJob(rawPayload: string): Promise<void>;
  requeueInFlightJobs(): Promise<number>;
  pushDeadLetter(rawPayload: string, errorMessage: string): Promise<void>;
  publishResult(result: JudgeResultPayload): Promise<void>;
}

export class RedisWorkerQueueClient implements WorkerQueueClient {
  constructor(private readonly redis: Redis) {}

  async claimNextJob(blockTimeoutSeconds = 2): Promise<string | null> {
    if (blockTimeoutSeconds > 0) {
      return this.redis.brpoplpush(
        QUEUE_KEYS.JUDGE_JOBS,
        QUEUE_KEYS.JUDGE_PROCESSING,
        blockTimeoutSeconds,
      );
    }
    return this.redis.rpoplpush(QUEUE_KEYS.JUDGE_JOBS, QUEUE_KEYS.JUDGE_PROCESSING);
  }

  async ackJob(rawPayload: string): Promise<void> {
    await this.redis.lrem(QUEUE_KEYS.JUDGE_PROCESSING, 1, rawPayload);
  }

  async requeueInFlightJobs(): Promise<number> {
    let moved = 0;
    while (true) {
      const item = await this.redis.rpoplpush(QUEUE_KEYS.JUDGE_PROCESSING, QUEUE_KEYS.JUDGE_JOBS);
      if (!item) break;
      moved++;
    }
    return moved;
  }

  async pushDeadLetter(rawPayload: string, errorMessage: string): Promise<void> {
    await this.redis.lpush(
      QUEUE_KEYS.JUDGE_DLQ,
      JSON.stringify({ rawPayload, errorMessage, failedAt: new Date().toISOString() }),
    );
  }

  async publishResult(result: JudgeResultPayload): Promise<void> {
    await this.redis.lpush(QUEUE_KEYS.JUDGE_RESULTS, JSON.stringify(result));
  }
}

export class InMemoryWorkerQueueClient implements WorkerQueueClient {
  public readonly jobs: string[] = [];
  public readonly processing: string[] = [];
  public readonly results: JudgeResultPayload[] = [];
  public readonly dlq: Array<{ rawPayload: string; errorMessage: string }> = [];

  enqueueRaw(rawPayload: string): void {
    this.jobs.unshift(rawPayload);
  }

  async claimNextJob(): Promise<string | null> {
    const next = this.jobs.pop();
    if (next === undefined) return null;
    this.processing.unshift(next);
    return next;
  }

  async ackJob(rawPayload: string): Promise<void> {
    const idx = this.processing.indexOf(rawPayload);
    if (idx !== -1) this.processing.splice(idx, 1);
  }

  async requeueInFlightJobs(): Promise<number> {
    let moved = 0;
    while (this.processing.length > 0) {
      const item = this.processing.pop();
      if (item !== undefined) {
        this.jobs.push(item);
        moved++;
      }
    }
    return moved;
  }

  async pushDeadLetter(rawPayload: string, errorMessage: string): Promise<void> {
    this.dlq.push({ rawPayload, errorMessage });
  }

  async publishResult(result: JudgeResultPayload): Promise<void> {
    this.results.push(result);
  }
}

export const MAX_JUDGE_CONCURRENCY = 16;

/**
 * Resolves `JUDGE_CONCURRENCY` safely for parallel sandbox slots (PA5-T15).
 * Defaults to 1 when unset or invalid; clamped to [1..MAX_JUDGE_CONCURRENCY].
 */
export function resolveJudgeConcurrency(env: NodeJS.ProcessEnv = process.env): number {
  const raw = env.JUDGE_CONCURRENCY?.trim();
  if (!raw || !/^\d+$/.test(raw)) return 1;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed) || parsed < 1) return 1;
  return Math.min(MAX_JUDGE_CONCURRENCY, parsed);
}

export type SandboxExecutorProvider = SandboxExecutor | (() => SandboxExecutor);

export interface JudgeRunLoopOptions {
  blockTimeoutSeconds?: number;
  concurrency?: number;
  /** Creates a dedicated blocking Redis queue client for slots > 0 (e.g., via `redis.duplicate()`). */
  createSlotQueue?: (slotIndex: number) => WorkerQueueClient;
}

export class JudgeQueueRunner {
  private running = false;
  private readonly inFlightSubmissionIds = new Set<string>();
  private readonly defaultExecutor: SandboxExecutor | null;

  constructor(
    private readonly queue: WorkerQueueClient,
    private readonly executorOrFactory: SandboxExecutorProvider,
    private readonly completedSubmissionIds: Set<string> = new Set(),
  ) {
    this.defaultExecutor = typeof executorOrFactory === "function" ? null : executorOrFactory;
  }

  private createSlotExecutor(): SandboxExecutor {
    if (typeof this.executorOrFactory === "function") {
      return this.executorOrFactory();
    }
    return this.defaultExecutor!;
  }

  /**
   * Reclaims any jobs left in `processing` from a prior crashed worker instance (PA#3 T06).
   */
  async recoverOnStartup(): Promise<number> {
    return this.queue.requeueInFlightJobs();
  }

  /**
   * Claims and processes exactly one job from the queue. Returns true if a job was handled.
   */
  async processOne(
    blockTimeoutSeconds = 0,
    slotQueue: WorkerQueueClient = this.queue,
    slotExecutor: SandboxExecutor = this.createSlotExecutor(),
  ): Promise<boolean> {
    const raw = await slotQueue.claimNextJob(blockTimeoutSeconds);
    if (!raw) return false;

    let parsed;
    try {
      parsed = JudgeJobPayloadSchema.parse(JSON.parse(raw));
    } catch (err) {
      judgeLogger.warn({ err }, "invalid judge job moved to dead-letter queue");
      await slotQueue.pushDeadLetter(
        raw,
        err instanceof Error ? err.message : "Invalid JudgeJobPayload JSON",
      );
      await slotQueue.ackJob(raw);
      return true;
    }

    // Worker-level dedup guard across all concurrent slots:
    // skip re-executing if already completed OR currently in-flight on a sibling slot.
    if (
      this.completedSubmissionIds.has(parsed.submissionId) ||
      this.inFlightSubmissionIds.has(parsed.submissionId)
    ) {
      await slotQueue.ackJob(raw);
      return true;
    }

    this.inFlightSubmissionIds.add(parsed.submissionId);
    const ids = { submissionId: parsed.submissionId, labId: parsed.labId, jobId: parsed.jobId };
    const log = judgeLogger.child(ids);
    const startedAt = Date.now();
    const queueWaitMs = parsed.enqueuedAt ? startedAt - Date.parse(parsed.enqueuedAt) : undefined;

    try {
      // judge.job continues the API request's trace; its traceparent travels back in the result.
      await withSpan(
        "judge.job",
        {
          parentTraceparent: parsed.traceparent ?? null,
          attributes: {
            ...ids,
            ...(queueWaitMs !== undefined ? { "leetkob.queue_wait_ms": queueWaitMs } : {}),
          },
        },
        async (span) => {
          log.info({ queueWaitMs, testCases: parsed.testCases.length }, "judge job started");
          const r = await processJudgeJob(parsed, slotExecutor);
          const withTrace = { ...r, traceparent: traceparentOf(span) };
          setSpanAttributes(span, { "leetkob.verdict": r.overallVerdict });
          await withSpan("judge.result_enqueue", { attributes: ids }, () =>
            slotQueue.publishResult(withTrace),
          );
          const seconds = (Date.now() - startedAt) / 1000;
          instruments().judgeDuration.record(seconds, { verdict: r.overallVerdict });
          instruments().judgeJobs.add(1, { verdict: r.overallVerdict });
          log.info(
            { verdict: r.overallVerdict, durationMs: Date.now() - startedAt },
            "judge job finished",
          );
          return withTrace;
        },
      );
      this.completedSubmissionIds.add(parsed.submissionId);
      await slotQueue.ackJob(raw);
      return true;
    } finally {
      this.inFlightSubmissionIds.delete(parsed.submissionId);
    }
  }

  async runLoop(opts: JudgeRunLoopOptions = {}): Promise<void> {
    this.running = true;
    await this.recoverOnStartup();

    const slotCount = Math.max(
      1,
      Math.min(MAX_JUDGE_CONCURRENCY, Math.floor(opts.concurrency ?? 1)),
    );
    const blockTimeoutSeconds = opts.blockTimeoutSeconds ?? 2;

    const runSlot = async (slotIndex: number): Promise<void> => {
      const slotQueue =
        slotIndex === 0 ? this.queue : (opts.createSlotQueue?.(slotIndex) ?? this.queue);
      const slotExecutor = this.createSlotExecutor();

      while (this.running) {
        const handled = await this.processOne(blockTimeoutSeconds, slotQueue, slotExecutor);
        if (!handled && blockTimeoutSeconds === 0 && this.running) {
          await new Promise<void>((resolve) => setImmediate(resolve));
        }
      }
    };

    await Promise.all(Array.from({ length: slotCount }, (_, idx) => runSlot(idx)));
  }

  stop(): void {
    this.running = false;
  }
}
