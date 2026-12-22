import type { Redis } from "ioredis";
import {
  CHECKER_QUEUE_KEYS,
  QUEUE_KEYS,
  type CheckerResultPayload,
  type JudgeResultPayload,
} from "@leetkob/contracts";
import type { CheckerQueueKeysConfig } from "../modules/integration/checker-redis-bridge.js";

/**
 * Dependency-free Prometheus Exposition Format 0.0.4 Metrics Registry (PA5-T11 / Criterion 3).
 * Covers all 6 required PA#5 Rubric Dashboard groups:
 *   1. Request rate & errors (`leetkob_http_requests_total`, `leetkob_http_request_duration_seconds`)
 *   2. Queue depth & age of the oldest job (`leetkob_queue_depth`, `leetkob_queue_oldest_job_age_seconds`)
 *   3. Judge time & verdicts (`leetkob_submission_judge_e2e_seconds`, `leetkob_judge_verdicts_total`)
 *   4. Model calls (count, latency, errors, timeouts, tokens)
 *   5. Share of `unsure` (`leetkob_checker_findings_total`)
 *   6. Model spend vs. cap (`leetkob_model_spend_usd_total`, `leetkob_lab_model_spend_usd`, `leetkob_lab_model_cap_usd`)
 */

const HTTP_DURATION_BUCKETS = [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10];
const JUDGE_E2E_BUCKETS = [0.5, 1, 2, 5, 10, 20, 30, 45, 60, 90, 120, 300, 600];
const MODEL_DURATION_BUCKETS = [0.1, 0.25, 0.5, 1, 2.5, 5, 10, 15, 30];

interface HistogramState {
  buckets: number[];
  counts: number[];
  sum: number;
  count: number;
}

function createHistogram(buckets: number[]): HistogramState {
  return {
    buckets: [...buckets],
    counts: new Array<number>(buckets.length).fill(0),
    sum: 0,
    count: 0,
  };
}

function observeHistogram(hist: HistogramState, valueSeconds: number): void {
  const safeVal = Number.isFinite(valueSeconds) && valueSeconds >= 0 ? valueSeconds : 0;
  hist.sum += safeVal;
  hist.count += 1;
  for (let i = 0; i < hist.buckets.length; i++) {
    if (safeVal <= hist.buckets[i]!) {
      hist.counts[i] = hist.counts[i]! + 1;
    }
  }
}

function escapeLabelValue(raw: string): string {
  return raw.replace(/\\/g, "\\\\").replace(/\n/g, "\\n").replace(/"/g, '\\"');
}

function formatLabels(labels: Record<string, string>): string {
  const keys = Object.keys(labels).sort();
  if (keys.length === 0) return "";
  return `{${keys.map((k) => `${k}="${escapeLabelValue(labels[k]!)}"`).join(",")}}`;
}

function labelKey(labels: Record<string, string>): string {
  return formatLabels(labels);
}

/**
 * Computes age in seconds of the oldest job at the tail of a Redis FIFO list
 * (`LPUSH` head / `BRPOPLPUSH`/`BLMOVE` tail) from its ISO `enqueuedAt` timestamp.
 */
export function computeOldestJobAgeSeconds(
  rawTailPayload: string | null | undefined,
  nowMs: number = Date.now(),
): number {
  if (!rawTailPayload) return 0;
  try {
    const parsed = JSON.parse(rawTailPayload) as { enqueuedAt?: unknown; enqueued_at?: unknown };
    const ts =
      typeof parsed.enqueuedAt === "string"
        ? parsed.enqueuedAt
        : typeof parsed.enqueued_at === "string"
          ? parsed.enqueued_at
          : null;
    if (!ts) return 0;
    const parsedMs = Date.parse(ts);
    if (!Number.isFinite(parsedMs)) return 0;
    return Number(Math.max(0, (nowMs - parsedMs) / 1000).toFixed(3));
  } catch {
    return 0;
  }
}

export function classifyModelOutcome(
  payload: CheckerResultPayload,
): "ok" | "error" | "timeout" | "invalid_schema" | "cost_cap" | "model_off" {
  const llmItems = payload.results.filter((r) => r.source === "LLM");
  if (llmItems.length === 0) return "ok";
  const reasons = new Set(llmItems.map((r) => r.unsureReason).filter(Boolean));
  if (reasons.has("MODEL_OFF")) return "model_off";
  if (reasons.has("COST_BUDGET_EXCEEDED")) return "cost_cap";
  if (reasons.has("TIMEOUT")) return "timeout";
  if (reasons.has("PROVIDER_ERROR")) return "error";
  if (reasons.has("INVALID_SCHEMA") || reasons.has("EVIDENCE_LINE_MISMATCH")) {
    return "invalid_schema";
  }
  return "ok";
}

export class MetricsRegistry {
  private readonly httpRequests = new Map<string, number>();
  private readonly httpDuration = createHistogram(HTTP_DURATION_BUCKETS);

  private readonly queueDepth = new Map<string, number>();
  private readonly queueOldestAge = new Map<string, number>();

  private readonly judgeE2eDuration = createHistogram(JUDGE_E2E_BUCKETS);
  private readonly judgeVerdicts = new Map<string, number>();

  private readonly modelCalls = new Map<string, number>();
  private readonly modelDuration = createHistogram(MODEL_DURATION_BUCKETS);
  private readonly modelTokens = new Map<string, number>();
  private readonly modelSpendUsd = new Map<string, number>();

  private readonly checkerFindings = new Map<string, number>();
  private readonly labSpendUsd = new Map<string, number>();
  private readonly labCapUsd = new Map<string, number>();

  private inc(map: Map<string, number>, labels: Record<string, string>, delta = 1): void {
    const key = labelKey(labels);
    map.set(key, (map.get(key) ?? 0) + delta);
  }

  recordHttpRequest(opts: {
    method: string;
    route: string;
    statusCode: number;
    durationSeconds: number;
  }): void {
    const statusClass = `${Math.floor(opts.statusCode / 100)}xx`;
    this.inc(this.httpRequests, {
      method: opts.method.toUpperCase(),
      route: opts.route,
      status_class: statusClass,
    });
    observeHistogram(this.httpDuration, opts.durationSeconds);
  }

  setQueueMetrics(queue: string, depth: number, oldestAgeSeconds?: number): void {
    this.queueDepth.set(labelKey({ queue }), Math.max(0, depth));
    if (oldestAgeSeconds !== undefined) {
      this.queueOldestAge.set(labelKey({ queue }), Math.max(0, oldestAgeSeconds));
    }
  }

  recordJudgeResult(result: JudgeResultPayload, submittedAt?: Date): void {
    this.inc(this.judgeVerdicts, { verdict: result.overallVerdict });
    if (submittedAt) {
      const completedMs = Date.parse(result.completedAt);
      if (Number.isFinite(completedMs)) {
        const e2eSeconds = Math.max(0, (completedMs - submittedAt.getTime()) / 1000);
        observeHistogram(this.judgeE2eDuration, e2eSeconds);
      }
    }
  }

  recordCheckerResult(
    payload: CheckerResultPayload,
    opts?: { labSpentUsd?: number; labMaxCostUsd?: number },
  ): void {
    const model = payload.model || "unknown";
    const llmItems = payload.results.filter((r) => r.source === "LLM");

    if (llmItems.length > 0 || (payload.latencyMs ?? 0) > 0 || (payload.costUsd ?? 0) > 0) {
      const outcome = classifyModelOutcome(payload);
      this.inc(this.modelCalls, { model, outcome });
      if (payload.latencyMs !== undefined && payload.latencyMs >= 0) {
        observeHistogram(this.modelDuration, payload.latencyMs / 1000);
      }
      if (payload.inputTokens && payload.inputTokens > 0) {
        this.inc(this.modelTokens, { model, direction: "input" }, payload.inputTokens);
      }
      if (payload.outputTokens && payload.outputTokens > 0) {
        this.inc(this.modelTokens, { model, direction: "output" }, payload.outputTokens);
      }
      if (payload.costUsd && payload.costUsd > 0) {
        this.inc(this.modelSpendUsd, { model }, payload.costUsd);
      }
    }

    for (const item of payload.results) {
      this.inc(this.checkerFindings, {
        source: item.source,
        verdict: item.verdict,
        unsure_reason: item.unsureReason ?? "none",
      });
    }

    if (opts?.labSpentUsd !== undefined) {
      this.labSpendUsd.set(
        labelKey({ lab_id: payload.labId }),
        Number(opts.labSpentUsd.toFixed(6)),
      );
    }
    if (opts?.labMaxCostUsd !== undefined) {
      this.labCapUsd.set(
        labelKey({ lab_id: payload.labId }),
        Number(opts.labMaxCostUsd.toFixed(6)),
      );
    }
  }

  renderPrometheus(): string {
    const lines: string[] = [];

    const writeMap = (
      name: string,
      help: string,
      type: "counter" | "gauge",
      map: Map<string, number>,
    ) => {
      lines.push(`# HELP ${name} ${help}`);
      lines.push(`# TYPE ${name} ${type}`);
      for (const [lbls, val] of map.entries()) {
        lines.push(`${name}${lbls} ${val}`);
      }
    };

    const writeHistogram = (name: string, help: string, hist: HistogramState) => {
      lines.push(`# HELP ${name} ${help}`);
      lines.push(`# TYPE ${name} histogram`);
      for (let i = 0; i < hist.buckets.length; i++) {
        lines.push(`${name}_bucket{le="${hist.buckets[i]}"} ${hist.counts[i]}`);
      }
      lines.push(`${name}_bucket{le="+Inf"} ${hist.count}`);
      lines.push(`${name}_sum ${Number(hist.sum.toFixed(6))}`);
      lines.push(`${name}_count ${hist.count}`);
    };

    writeMap(
      "leetkob_http_requests_total",
      "Total HTTP requests handled by leetkob-api partitioned by method, route, and status class.",
      "counter",
      this.httpRequests,
    );
    writeHistogram(
      "leetkob_http_request_duration_seconds",
      "HTTP request latency in seconds.",
      this.httpDuration,
    );
    writeMap(
      "leetkob_queue_depth",
      "Current number of items in each Redis queue list.",
      "gauge",
      this.queueDepth,
    );
    writeMap(
      "leetkob_queue_oldest_job_age_seconds",
      "Age in seconds of the oldest waiting job in Redis FIFO queues (used by SLO alert).",
      "gauge",
      this.queueOldestAge,
    );
    writeHistogram(
      "leetkob_submission_judge_e2e_seconds",
      "End-to-end latency from submission receipt to persisted Judge verdict in seconds.",
      this.judgeE2eDuration,
    );
    writeMap(
      "leetkob_judge_verdicts_total",
      "Total Judge verdicts persisted by overall verdict.",
      "counter",
      this.judgeVerdicts,
    );
    writeMap(
      "leetkob_model_calls_total",
      "Total semantic LLM checker calls partitioned by model and outcome.",
      "counter",
      this.modelCalls,
    );
    writeHistogram(
      "leetkob_model_call_duration_seconds",
      "Semantic LLM checker call latency in seconds.",
      this.modelDuration,
    );
    writeMap(
      "leetkob_model_tokens_total",
      "Total tokens consumed by semantic LLM checker calls.",
      "counter",
      this.modelTokens,
    );
    writeMap(
      "leetkob_checker_findings_total",
      "Total constraint findings partitioned by source, verdict, and unsure reason.",
      "counter",
      this.checkerFindings,
    );
    writeMap(
      "leetkob_model_spend_usd_total",
      "Cumulative semantic LLM spend in USD.",
      "counter",
      this.modelSpendUsd,
    );
    writeMap(
      "leetkob_lab_model_spend_usd",
      "Current accumulated model spend per lab in USD.",
      "gauge",
      this.labSpendUsd,
    );
    writeMap(
      "leetkob_lab_model_cap_usd",
      "Configured per-lab model cost cap in USD.",
      "gauge",
      this.labCapUsd,
    );

    return `${lines.join("\n")}\n`;
  }
}

/**
 * Refreshes live Redis queue depths and oldest-job ages into MetricsRegistry.
 * Safe to invoke on every Prometheus `/metrics` scrape and background tick.
 */
export async function refreshRedisQueueMetrics(
  redis: Redis,
  metrics: MetricsRegistry,
  checkerKeys: CheckerQueueKeysConfig = {
    jobsKey: CHECKER_QUEUE_KEYS.jobs,
    resultsKey: CHECKER_QUEUE_KEYS.results,
    deadKey: CHECKER_QUEUE_KEYS.dead,
  },
  nowMs: number = Date.now(),
): Promise<void> {
  const [
    judgeJobsLen,
    judgeProcLen,
    judgeResLen,
    judgeDlqLen,
    checkerJobsLen,
    checkerProcLen,
    checkerResLen,
    checkerDeadLen,
    oldestJudgeRaw,
    oldestCheckerRaw,
  ] = await Promise.all([
    redis.llen(QUEUE_KEYS.JUDGE_JOBS),
    redis.llen(QUEUE_KEYS.JUDGE_PROCESSING),
    redis.llen(QUEUE_KEYS.JUDGE_RESULTS),
    redis.llen(QUEUE_KEYS.JUDGE_DLQ),
    redis.llen(checkerKeys.jobsKey),
    redis.llen(CHECKER_QUEUE_KEYS.processing),
    redis.llen(checkerKeys.resultsKey),
    redis.llen(checkerKeys.deadKey),
    redis.lindex(QUEUE_KEYS.JUDGE_JOBS, -1),
    redis.lindex(checkerKeys.jobsKey, -1),
  ]);

  metrics.setQueueMetrics(
    "judge_jobs",
    judgeJobsLen,
    computeOldestJobAgeSeconds(oldestJudgeRaw, nowMs),
  );
  metrics.setQueueMetrics("judge_processing", judgeProcLen);
  metrics.setQueueMetrics("judge_results", judgeResLen);
  metrics.setQueueMetrics("judge_dlq", judgeDlqLen);

  metrics.setQueueMetrics(
    "checker_jobs",
    checkerJobsLen,
    computeOldestJobAgeSeconds(oldestCheckerRaw, nowMs),
  );
  metrics.setQueueMetrics("checker_processing", checkerProcLen);
  metrics.setQueueMetrics("checker_results", checkerResLen);
  metrics.setQueueMetrics("checker_dead", checkerDeadLen);
}
