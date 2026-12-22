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

export class JudgeQueueRunner {
  private running = false;

  constructor(
    private readonly queue: WorkerQueueClient,
    private readonly executor: SandboxExecutor,
    private readonly completedSubmissionIds: Set<string> = new Set(),
  ) {}

  /**
   * Reclaims any jobs left in `processing` from a prior crashed worker instance (PA#3 T06).
   */
  async recoverOnStartup(): Promise<number> {
    return this.queue.requeueInFlightJobs();
  }

  /**
   * Claims and processes exactly one job from the queue. Returns true if a job was handled.
   */
  async processOne(blockTimeoutSeconds = 0): Promise<boolean> {
    const raw = await this.queue.claimNextJob(blockTimeoutSeconds);
    if (!raw) return false;

    let parsed;
    try {
      parsed = JudgeJobPayloadSchema.parse(JSON.parse(raw));
    } catch (err) {
      judgeLogger.warn({ err }, "invalid judge job moved to dead-letter queue");
      await this.queue.pushDeadLetter(
        raw,
        err instanceof Error ? err.message : "Invalid JudgeJobPayload JSON",
      );
      await this.queue.ackJob(raw);
      return true;
    }

    // Worker-level dedup guard: skip re-executing already completed submissionId in this worker
    if (this.completedSubmissionIds.has(parsed.submissionId)) {
      await this.queue.ackJob(raw);
      return true;
    }

    const ids = { submissionId: parsed.submissionId, labId: parsed.labId, jobId: parsed.jobId };
    const log = judgeLogger.child(ids);
    const startedAt = Date.now();
    const queueWaitMs = parsed.enqueuedAt ? startedAt - Date.parse(parsed.enqueuedAt) : undefined;

    // judge.job continues the API request's trace; its traceparent travels back in the result.
    const result = await withSpan(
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
        const r = await processJudgeJob(parsed, this.executor);
        const withTrace = { ...r, traceparent: traceparentOf(span) };
        setSpanAttributes(span, { "leetkob.verdict": r.overallVerdict });
        await withSpan("judge.result_enqueue", { attributes: ids }, () =>
          this.queue.publishResult(withTrace),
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
    void result;
    this.completedSubmissionIds.add(parsed.submissionId);
    await this.queue.ackJob(raw);
    return true;
  }

  async runLoop(opts: { blockTimeoutSeconds?: number } = {}): Promise<void> {
    this.running = true;
    await this.recoverOnStartup();
    while (this.running) {
      await this.processOne(opts.blockTimeoutSeconds ?? 2);
    }
  }

  stop(): void {
    this.running = false;
  }
}
