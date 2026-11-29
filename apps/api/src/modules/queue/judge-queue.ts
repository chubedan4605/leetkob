import type { Redis } from "ioredis";
import {
  JudgeJobPayloadSchema,
  JudgeResultPayloadSchema,
  QUEUE_KEYS,
  type JudgeJobPayload,
  type JudgeResultPayload,
} from "@leetkob/contracts";
import type { JudgeQueueEnqueuer } from "../submissions/submissions.routes.js";

/**
 * Durable Queue Transport abstraction shared between Core API and tests (PA#3 T05).
 * Production uses Redis Lists with atomic `LMOVE` processing queue; tests use InMemoryQueueTransport.
 */
export interface JudgeQueueTransport {
  enqueueJob(rawPayload: string): Promise<void>;
  popResult(): Promise<string | null>;
  pushResult(rawPayload: string): Promise<void>;
  getQueueStats(): Promise<{ jobs: number; processing: number; results: number; dlq: number }>;
}

export class RedisJudgeQueueTransport implements JudgeQueueTransport {
  constructor(private readonly redis: Redis) {}

  async enqueueJob(rawPayload: string): Promise<void> {
    await this.redis.lpush(QUEUE_KEYS.JUDGE_JOBS, rawPayload);
  }

  async popResult(): Promise<string | null> {
    return this.redis.rpop(QUEUE_KEYS.JUDGE_RESULTS);
  }

  async pushResult(rawPayload: string): Promise<void> {
    await this.redis.lpush(QUEUE_KEYS.JUDGE_RESULTS, rawPayload);
  }

  async getQueueStats(): Promise<{
    jobs: number;
    processing: number;
    results: number;
    dlq: number;
  }> {
    const [jobs, processing, results, dlq] = await Promise.all([
      this.redis.llen(QUEUE_KEYS.JUDGE_JOBS),
      this.redis.llen(QUEUE_KEYS.JUDGE_PROCESSING),
      this.redis.llen(QUEUE_KEYS.JUDGE_RESULTS),
      this.redis.llen(QUEUE_KEYS.JUDGE_DLQ),
    ]);
    return { jobs, processing, results, dlq };
  }
}

export class InMemoryJudgeQueueTransport implements JudgeQueueTransport {
  public readonly jobs: string[] = [];
  public readonly processing: string[] = [];
  public readonly results: string[] = [];
  public readonly dlq: string[] = [];

  async enqueueJob(rawPayload: string): Promise<void> {
    this.jobs.unshift(rawPayload);
  }

  async popJobToProcessing(): Promise<string | null> {
    const next = this.jobs.pop();
    if (next === undefined) return null;
    this.processing.unshift(next);
    return next;
  }

  async ackProcessingJob(rawPayload: string): Promise<void> {
    const idx = this.processing.indexOf(rawPayload);
    if (idx !== -1) this.processing.splice(idx, 1);
  }

  async requeueAllProcessingJobs(): Promise<number> {
    let count = 0;
    while (this.processing.length > 0) {
      const item = this.processing.pop();
      if (item !== undefined) {
        this.jobs.push(item);
        count++;
      }
    }
    return count;
  }

  async pushDeadLetter(rawPayload: string): Promise<void> {
    this.dlq.unshift(rawPayload);
  }

  async pushResult(rawPayload: string): Promise<void> {
    this.results.unshift(rawPayload);
  }

  async popResult(): Promise<string | null> {
    const next = this.results.pop();
    return next ?? null;
  }

  async getQueueStats(): Promise<{
    jobs: number;
    processing: number;
    results: number;
    dlq: number;
  }> {
    return {
      jobs: this.jobs.length,
      processing: this.processing.length,
      results: this.results.length,
      dlq: this.dlq.length,
    };
  }
}

/**
 * Core API enqueuer: validates payload against `@leetkob/contracts` and pushes to Queue ONLY.
 * Never compiles or runs student C++ inside the HTTP request handler (PA#3 T05).
 */
export class QueueBasedJudgeEnqueuer implements JudgeQueueEnqueuer {
  constructor(private readonly transport: JudgeQueueTransport) {}

  async enqueueSubmission(payload: JudgeJobPayload): Promise<void> {
    const validated = JudgeJobPayloadSchema.parse(payload);
    await this.transport.enqueueJob(JSON.stringify(validated));
  }
}

export function parseJudgeResultMessage(raw: string): JudgeResultPayload {
  return JudgeResultPayloadSchema.parse(JSON.parse(raw));
}
