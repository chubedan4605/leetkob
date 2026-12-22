import { describe, expect, it } from "vitest";
import {
  JudgeJobPayloadSchema,
  type JudgeJobPayload,
  type JudgeResultPayload,
} from "@leetkob/contracts";
import { buildApp } from "../app.js";
import { MetricsRegistry, computeOldestJobAgeSeconds } from "./metrics.js";
import {
  OtlpTraceExporter,
  buildTraceparent,
  parseTraceparent,
  redactSensitiveText,
} from "./telemetry.js";
import {
  CheckerResultConsumer,
  InMemoryCheckerQueueTransport,
  createAcceptedToRedisCheckerConsumer,
} from "../modules/integration/checker-redis-bridge.js";
import { InMemoryJudgeQueueTransport } from "../modules/queue/judge-queue.js";
import { InMemorySubmissionsRepository } from "../modules/submissions/submissions.repository.js";
import { DEMO_ACCOUNTS, DEMO_CLASSES } from "../modules/auth/test-accounts.js";

describe("PA5-T11 — Structured Logs, W3C Trace Propagation & Prometheus /metrics", () => {
  it("parses and builds valid W3C traceparent headers and redacts API keys/tokens", () => {
    const traceId = "4bf92f3577b34da6a3ce929d0e0e4736";
    const spanId = "00f067aa0ba902b7";
    const tp = buildTraceparent(traceId, spanId);
    expect(tp).toBe(`00-${traceId}-${spanId}-01`);

    const parsed = parseTraceparent(tp);
    expect(parsed).toEqual({ traceId, parentSpanId: spanId, sampled: true });
    expect(parseTraceparent("invalid")).toBeNull();
    expect(parseTraceparent("00-00000000000000000000000000000000-00f067aa0ba902b7-01")).toBeNull();

    const scrubbed = redactSensitiveText(
      "Authorization: Bearer eyJhbGciOi.abc.def key=AIzaSyA1234567890123456789012345 db=postgresql://user:secret@postgres:5432/db",
    );
    expect(scrubbed).not.toContain("eyJhbGciOi");
    expect(scrubbed).not.toContain("AIzaSyA1234567890123456789012345");
    expect(scrubbed).not.toContain("user:secret");
    expect(scrubbed).toContain("[REDACTED]");
  });

  it("propagates W3C traceparent and enqueuedAt from POST /submissions -> JudgeJobPayload -> CheckerJobPayload and exports OTLP spans", async () => {
    const exportedPayloads: unknown[] = [];
    const tracer = new OtlpTraceExporter({
      serviceName: "leetkob-api",
      endpoint: "http://tempo.local:4318",
      fetchFn: async (_url, init) => {
        exportedPayloads.push(JSON.parse(String(init?.body ?? "{}")));
        return new Response("{}", { status: 200 });
      },
    });
    const metrics = new MetricsRegistry();
    const repo = new InMemorySubmissionsRepository();
    const labId = "22222222-2222-4222-8222-222222222222";
    const student = DEMO_ACCOUNTS[3];
    repo.seedMember(DEMO_CLASSES.CLASS_A.id, student.id, "STUDENT");
    repo.seedLab({
      id: labId,
      classId: DEMO_CLASSES.CLASS_A.id,
      title: "PA5 Trace Lab",
      statementMd: "Print A+B",
      opensAt: new Date("2026-12-01T00:00:00Z"),
      dueAt: new Date("2026-12-30T00:00:00Z"),
      publishedAt: null,
      cpuTimeLimitSeconds: 1,
      memoryLimitMb: 256,
      maxCostUsd: 0.5,
      spentCostUsd: 0,
      testCases: [
        { testCaseId: "tc-1", orderIndex: 0, input: "1 2", expectedOutput: "3", isSample: true },
      ],
      constraints: [
        { id: "C1", code: "C1", type: "SEMANTIC", description: "Use recursion", deduction: 3 },
      ],
    });

    const enqueuedJobs: JudgeJobPayload[] = [];
    const now = new Date("2026-12-22T07:30:00.000Z");
    const app = await buildApp({
      repo,
      clock: () => now,
      metrics,
      tracer,
      queue: {
        async enqueueSubmission(payload) {
          enqueuedJobs.push(JudgeJobPayloadSchema.parse(payload));
        },
      },
    });

    const incomingTraceId = "abcdef0123456789abcdef0123456789";
    const incomingTp = `00-${incomingTraceId}-1122334455667788-01`;
    const loginRes = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      payload: { email: student.email, password: student.password },
    });
    expect(loginRes.statusCode).toBe(200);
    const token = (loginRes.json() as { accessToken: string }).accessToken;

    const submitRes = await app.inject({
      method: "POST",
      url: `/api/v1/labs/${labId}/submissions`,
      headers: {
        authorization: `Bearer ${token}`,
        "idempotency-key": "55555555-5555-4555-8555-555555555555",
        traceparent: incomingTp,
      },
      payload: { sourceCode: "#include <iostream>\nint main(){return 0;}\n", language: "cpp17" },
    });

    expect(submitRes.statusCode).toBe(201);
    expect(submitRes.headers.traceparent).toMatch(
      new RegExp(`^00-${incomingTraceId}-[0-9a-f]{16}-01$`),
    );
    expect(enqueuedJobs).toHaveLength(1);
    expect(enqueuedJobs[0]!.traceparent).toMatch(
      new RegExp(`^00-${incomingTraceId}-[0-9a-f]{16}-01$`),
    );
    expect(enqueuedJobs[0]!.enqueuedAt).toBe(now.toISOString());

    // Now simulate JudgeResult arriving with the same traceparent -> triggers CheckerJob with same traceId
    const judgeTransport = new InMemoryJudgeQueueTransport();
    const checkerTransport = new InMemoryCheckerQueueTransport();
    const judgeConsumer = createAcceptedToRedisCheckerConsumer({
      judgeTransport,
      checkerTransport,
      repo,
      metrics,
      tracer,
      clock: () => new Date("2026-12-22T07:30:05.000Z"),
    });

    const judgeResult: JudgeResultPayload = {
      submissionId: enqueuedJobs[0]!.submissionId,
      labId,
      overallVerdict: "AC",
      testResults: [
        { testCaseId: "tc-1", orderIndex: 0, verdict: "AC", cpuTimeMs: 12, memoryKb: 2048 },
      ],
      completedAt: "2026-12-22T07:30:04.500Z",
      traceparent: enqueuedJobs[0]!.traceparent,
    };
    await judgeTransport.pushResult(JSON.stringify(judgeResult));
    await judgeConsumer.drainAll();

    const checkerRaw = await checkerTransport.popCheckerJob();
    expect(checkerRaw).not.toBeNull();
    const checkerJob = JSON.parse(checkerRaw!) as { traceparent?: string; enqueuedAt?: string };
    expect(checkerJob.traceparent).toMatch(new RegExp(`^00-${incomingTraceId}-[0-9a-f]{16}-01$`));
    expect(checkerJob.enqueuedAt).toBe("2026-12-22T07:30:05.000Z");

    // Simulate CheckerResult arriving -> updates model calls, unsure share, and spend vs cap metrics
    const checkerConsumer = new CheckerResultConsumer(checkerTransport, repo, undefined, {
      metrics,
      tracer,
    });
    await checkerTransport.pushCheckerResult(
      JSON.stringify({
        jobId: "66666666-6666-4666-8666-666666666666",
        submissionId: enqueuedJobs[0]!.submissionId,
        labId,
        model: "gemini-3.1-flash-lite",
        promptVersion: "v1.1.0",
        results: [
          {
            constraintId: "C1",
            source: "LLM",
            verdict: "unsure",
            evidence: [],
            reason: "Timeout",
            unsureReason: "TIMEOUT",
          },
        ],
        checkedAt: "2026-12-22T07:30:08.000Z",
        costUsd: 0.0025,
        inputTokens: 450,
        outputTokens: 60,
        latencyMs: 1250,
      }),
    );
    await checkerConsumer.drainAll();

    // Verify /metrics renders all 6 required Prometheus metric groups
    const oldestAge = computeOldestJobAgeSeconds(
      JSON.stringify({ enqueuedAt: "2026-12-22T07:29:00.000Z" }),
      new Date("2026-12-22T07:30:15.000Z").getTime(),
    );
    expect(oldestAge).toBe(75);
    metrics.setQueueMetrics("judge_jobs", 12, oldestAge);

    const metricsRes = await app.inject({ method: "GET", url: "/metrics" });
    expect(metricsRes.statusCode).toBe(200);
    expect(metricsRes.headers["content-type"]).toContain("text/plain");
    const body = metricsRes.body;

    expect(body).toContain("leetkob_http_requests_total");
    expect(body).toContain("leetkob_queue_depth");
    expect(body).toContain('leetkob_queue_oldest_job_age_seconds{queue="judge_jobs"} 75');
    expect(body).toContain("leetkob_submission_judge_e2e_seconds_count 1");
    expect(body).toContain('leetkob_judge_verdicts_total{verdict="AC"} 1');
    expect(body).toContain(
      'leetkob_model_calls_total{model="gemini-3.1-flash-lite",outcome="timeout"} 1',
    );
    expect(body).toContain(
      'leetkob_checker_findings_total{source="LLM",unsure_reason="TIMEOUT",verdict="unsure"} 1',
    );
    expect(body).toContain(`leetkob_lab_model_spend_usd{lab_id="${labId}"} 0.0025`);
    expect(body).toContain(`leetkob_lab_model_cap_usd{lab_id="${labId}"} 0.5`);

    expect(exportedPayloads.length).toBeGreaterThanOrEqual(2);
    await app.close();
  });
});
