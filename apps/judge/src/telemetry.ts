import crypto from "node:crypto";
import http from "node:http";

/**
 * Judge Worker Structured JSON Logging, W3C Trace Context Propagation & Prometheus Metrics
 * (PA5-T11 / Criterion 3).
 *
 * SECURITY BOUNDARY:
 * - Zero secrets (assertZeroSecretsInJudgeEnv enforced at startup).
 * - NEVER logs student sourceCode, test stdin, or expectedOutput (FAQ-02 & Rubric Criterion 3).
 */

const TRACEPARENT_RX = /^00-([0-9a-f]{32})-([0-9a-f]{16})-([0-9a-f]{2})$/;
const ALL_ZERO_TRACE = "00000000000000000000000000000000";
const ALL_ZERO_SPAN = "0000000000000000";

export interface JudgeTraceContext {
  traceId: string;
  parentSpanId?: string;
  spanId: string;
  traceparent: string;
}

export function parseTraceparent(
  header?: string | null,
): { traceId: string; parentSpanId: string; sampled: boolean } | null {
  if (!header) return null;
  const m = TRACEPARENT_RX.exec(header.trim().toLowerCase());
  if (!m) return null;
  const traceId = m[1]!;
  const parentSpanId = m[2]!;
  if (traceId === ALL_ZERO_TRACE || parentSpanId === ALL_ZERO_SPAN) return null;
  return { traceId, parentSpanId, sampled: (parseInt(m[3]!, 16) & 1) === 1 };
}

export function buildTraceparent(traceId: string, spanId: string, sampled = true): string {
  return `00-${traceId}-${spanId}-${sampled ? "01" : "00"}`;
}

export function generateSpanId(): string {
  return crypto.randomBytes(8).toString("hex");
}

export function resolveJudgeTraceContext(incoming?: string | null): JudgeTraceContext {
  const parsed = parseTraceparent(incoming);
  const traceId = parsed?.traceId ?? crypto.randomBytes(16).toString("hex");
  const spanId = generateSpanId();
  return {
    traceId,
    ...(parsed?.parentSpanId ? { parentSpanId: parsed.parentSpanId } : {}),
    spanId,
    traceparent: buildTraceparent(traceId, spanId, parsed?.sampled ?? true),
  };
}

export interface JudgeLogEvent {
  level: "info" | "warn" | "error";
  msg: string;
  submissionId?: string;
  labId?: string;
  jobId?: string;
  traceId?: string;
  verdict?: string;
  durationMs?: number;
  queueWaitMs?: number;
  testCount?: number;
  error?: string;
}

export function emitJudgeLog(
  event: JudgeLogEvent,
  sink: (line: string) => void = (line) => console.log(line),
): void {
  const record = {
    level: event.level,
    time: new Date().toISOString(),
    service: "leetkob-judge",
    ...(event.submissionId ? { submissionId: event.submissionId } : {}),
    ...(event.labId ? { labId: event.labId } : {}),
    ...(event.jobId ? { jobId: event.jobId } : {}),
    ...(event.traceId ? { traceId: event.traceId } : {}),
    ...(event.verdict ? { verdict: event.verdict } : {}),
    ...(event.durationMs !== undefined ? { durationMs: event.durationMs } : {}),
    ...(event.queueWaitMs !== undefined ? { queueWaitMs: event.queueWaitMs } : {}),
    ...(event.testCount !== undefined ? { testCount: event.testCount } : {}),
    ...(event.error ? { error: event.error } : {}),
    msg: event.msg,
  };
  sink(JSON.stringify(record));
}

export interface JudgeOtlpSpan {
  traceId: string;
  spanId: string;
  parentSpanId?: string;
  name: string;
  startTimeMs: number;
  endTimeMs: number;
  attributes?: Record<string, string | number | boolean>;
  statusCode?: 0 | 1 | 2;
}

function toOtlpAttr(key: string, value: string | number | boolean) {
  if (typeof value === "string") return { key, value: { stringValue: value } };
  if (typeof value === "boolean") return { key, value: { boolValue: value } };
  if (Number.isInteger(value)) return { key, value: { intValue: String(value) } };
  return { key, value: { doubleValue: value } };
}

function msToNanos(ms: number): string {
  return (BigInt(Math.max(0, Math.round(ms))) * 1_000_000n).toString();
}

export class JudgeOtlpExporter {
  private readonly tracesUrl: string | null;
  private readonly fetchFn: typeof fetch;
  private readonly timeoutMs: number;

  constructor(opts: { endpoint?: string; fetchFn?: typeof fetch; timeoutMs?: number } = {}) {
    const raw = (opts.endpoint ?? process.env.OTEL_EXPORTER_OTLP_ENDPOINT ?? "").trim();
    if (raw.length > 0) {
      const normalized = raw.replace(/\/$/, "");
      this.tracesUrl = normalized.endsWith("/v1/traces") ? normalized : `${normalized}/v1/traces`;
    } else {
      this.tracesUrl = null;
    }
    this.fetchFn = opts.fetchFn ?? fetch;
    this.timeoutMs = opts.timeoutMs ?? 2000;
  }

  async exportSpans(spans: JudgeOtlpSpan[]): Promise<void> {
    if (!this.tracesUrl || spans.length === 0) return;

    const payload = {
      resourceSpans: [
        {
          resource: {
            attributes: [{ key: "service.name", value: { stringValue: "leetkob-judge" } }],
          },
          scopeSpans: [
            {
              scope: { name: "leetkob-judge-otlp", version: "1.0.0" },
              spans: spans.map((s) => ({
                traceId: s.traceId,
                spanId: s.spanId,
                ...(s.parentSpanId ? { parentSpanId: s.parentSpanId } : {}),
                name: s.name,
                kind: 5, // CONSUMER / INTERNAL worker span
                startTimeUnixNano: msToNanos(s.startTimeMs),
                endTimeUnixNano: msToNanos(Math.max(s.endTimeMs, s.startTimeMs)),
                attributes: Object.entries(s.attributes ?? {}).map(([k, v]) => toOtlpAttr(k, v)),
                status: { code: s.statusCode ?? 1 },
              })),
            },
          ],
        },
      ],
    };

    try {
      await this.fetchFn(this.tracesUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch {
      // Never block or fail judging when OTLP collector is unreachable
    }
  }
}

interface Histogram {
  buckets: number[];
  counts: number[];
  sum: number;
  count: number;
}

function makeHist(buckets: number[]): Histogram {
  return { buckets, counts: new Array<number>(buckets.length).fill(0), sum: 0, count: 0 };
}

function observe(h: Histogram, val: number): void {
  const safe = Number.isFinite(val) && val >= 0 ? val : 0;
  h.sum += safe;
  h.count += 1;
  for (let i = 0; i < h.buckets.length; i++) {
    if (safe <= h.buckets[i]!) h.counts[i] = h.counts[i]! + 1;
  }
}

export class JudgeMetricsRegistry {
  private readonly jobsByVerdict = new Map<string, number>();
  private readonly compileDuration = makeHist([0.1, 0.25, 0.5, 1, 2, 5, 10]);
  private readonly runDuration = makeHist([0.05, 0.1, 0.25, 0.5, 1, 2, 5, 15]);
  private readonly queueWait = makeHist([0.1, 0.5, 1, 5, 15, 30, 60, 120, 300]);
  private inFlight = 0;

  incInFlight(): void {
    this.inFlight += 1;
  }

  decInFlight(): void {
    this.inFlight = Math.max(0, this.inFlight - 1);
  }

  recordQueueWaitSeconds(seconds: number): void {
    observe(this.queueWait, seconds);
  }

  recordCompileSeconds(seconds: number): void {
    observe(this.compileDuration, seconds);
  }

  recordRunTestSeconds(seconds: number): void {
    observe(this.runDuration, seconds);
  }

  recordJobCompleted(verdict: string): void {
    this.jobsByVerdict.set(verdict, (this.jobsByVerdict.get(verdict) ?? 0) + 1);
  }

  renderPrometheus(): string {
    const lines: string[] = [];
    const writeHist = (name: string, help: string, h: Histogram) => {
      lines.push(`# HELP ${name} ${help}`);
      lines.push(`# TYPE ${name} histogram`);
      for (let i = 0; i < h.buckets.length; i++) {
        lines.push(`${name}_bucket{le="${h.buckets[i]}"} ${h.counts[i]}`);
      }
      lines.push(`${name}_bucket{le="+Inf"} ${h.count}`);
      lines.push(`${name}_sum ${Number(h.sum.toFixed(6))}`);
      lines.push(`${name}_count ${h.count}`);
    };

    lines.push("# HELP leetkob_judge_jobs_total Total judge jobs completed by overall verdict.");
    lines.push("# TYPE leetkob_judge_jobs_total counter");
    for (const [verdict, count] of this.jobsByVerdict.entries()) {
      lines.push(`leetkob_judge_jobs_total{verdict="${verdict}"} ${count}`);
    }

    lines.push("# HELP leetkob_judge_in_flight_jobs Currently executing sandbox judge jobs.");
    lines.push("# TYPE leetkob_judge_in_flight_jobs gauge");
    lines.push(`leetkob_judge_in_flight_jobs ${this.inFlight}`);

    writeHist(
      "leetkob_judge_queue_wait_seconds",
      "Time spent waiting in Redis judge queue before worker claim.",
      this.queueWait,
    );
    writeHist(
      "leetkob_judge_compile_duration_seconds",
      "Sandbox C++17 compile duration in seconds.",
      this.compileDuration,
    );
    writeHist(
      "leetkob_judge_run_duration_seconds",
      "Per-testcase sandbox execution duration in seconds.",
      this.runDuration,
    );

    return `${lines.join("\n")}\n`;
  }
}

export function startJudgeMetricsServer(
  port: number,
  registry: JudgeMetricsRegistry,
  host = process.env.JUDGE_METRICS_HOST ?? "0.0.0.0",
): http.Server | null {
  if (!Number.isInteger(port) || port <= 0) return null;
  const server = http.createServer((req, res) => {
    if (req.url === "/metrics" && req.method === "GET") {
      res.writeHead(200, { "Content-Type": "text/plain; version=0.0.4; charset=utf-8" });
      res.end(registry.renderPrometheus());
      return;
    }
    if (req.url === "/health" && req.method === "GET") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ status: "ok", service: "leetkob-judge" }));
      return;
    }
    res.writeHead(404);
    res.end("Not Found");
  });
  server.listen(port, host);
  return server;
}
