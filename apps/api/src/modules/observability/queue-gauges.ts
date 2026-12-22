import { metrics } from "@opentelemetry/api";
import { QUEUE_KEYS } from "@leetkob/contracts";
import { labSpend } from "./lab-spend.js";

export interface QueueRedis {
  llen(key: string): Promise<number>;
  lindex(key: string, index: number): Promise<string | null>;
}

/** Age in seconds of the oldest job of a list (producers LPUSH, consumers take from the right). */
export async function oldestJobAgeSeconds(
  redis: QueueRedis,
  key: string,
  now: () => number = Date.now,
): Promise<number> {
  const raw = await redis.lindex(key, -1);
  if (!raw) return 0;
  try {
    const at = Date.parse((JSON.parse(raw) as { enqueuedAt?: string }).enqueuedAt ?? "");
    return Number.isNaN(at) ? 0 : Math.max(0, (now() - at) / 1000);
  } catch {
    return 0;
  }
}

/**
 * Observable gauges read at export time: queue depth and oldest-job age for the judge and checker
 * lists, plus per-lab model spend against the cap.
 */
export function registerQueueAndSpendGauges(
  redis: QueueRedis,
  keys: { checkerJobs: string; checkerProcessing?: string },
  now: () => number = Date.now,
): void {
  const meter = metrics.getMeter("leetkob");
  const queues: Record<string, string> = {
    judge: QUEUE_KEYS.JUDGE_JOBS,
    judge_processing: QUEUE_KEYS.JUDGE_PROCESSING,
    checker: keys.checkerJobs,
    checker_processing: keys.checkerProcessing ?? "checker:processing",
  };
  const depth = meter.createObservableGauge("leetkob.queue.depth", {
    description: "Jobs waiting (or in flight) per queue",
  });
  const age = meter.createObservableGauge("leetkob.queue.oldest_age", {
    unit: "s",
    description: "Age of the oldest waiting job per queue",
  });
  depth.addCallback(async (obs) => {
    for (const [queue, key] of Object.entries(queues)) {
      obs.observe(await redis.llen(key), { queue });
    }
  });
  age.addCallback(async (obs) => {
    for (const [queue, key] of Object.entries(queues)) {
      obs.observe(await oldestJobAgeSeconds(redis, key, now), { queue });
    }
  });

  const spend = meter.createObservableGauge("leetkob.lab.spend_usd", {
    unit: "USD",
    description: "Model spend of a lab so far",
  });
  const cap = meter.createObservableGauge("leetkob.lab.cap_usd", {
    unit: "USD",
    description: "Model spend cap of a lab",
  });
  spend.addCallback((obs) => {
    for (const [lab_id, v] of labSpend) obs.observe(v.spentUsd, { lab_id });
  });
  cap.addCallback((obs) => {
    for (const [lab_id, v] of labSpend) obs.observe(v.maxUsd, { lab_id });
  });
}
