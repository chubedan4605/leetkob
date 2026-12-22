import { afterEach, describe, expect, it } from "vitest";
import {
  CheckerJobPayloadSchema,
  JudgeJobPayloadSchema,
  type JudgeResultPayload,
} from "@leetkob/contracts";
import {
  fastifyLoggerOptions,
  installTestTelemetry,
  traceparentOf,
  withSpan,
} from "@leetkob/telemetry";
import { buildApp } from "../../app.js";
import { InMemoryAuthRepository } from "../auth/auth.repository.js";
import { DEMO_ACCOUNTS, DEMO_CLASSES, seedInMemoryDemoAccounts } from "../auth/test-accounts.js";
import {
  CheckerResultConsumer,
  InMemoryCheckerQueueTransport,
  createAcceptedToRedisCheckerConsumer,
} from "../integration/checker-redis-bridge.js";
import { InMemoryJudgeQueueTransport, QueueBasedJudgeEnqueuer } from "../queue/judge-queue.js";
import { InMemorySubmissionsRepository } from "../submissions/submissions.repository.js";
import { oldestJobAgeSeconds } from "./queue-gauges.js";

const FAKE_KEY = "AIzaSyD-FAKEFAKEFAKEFAKEFAKEFAKEFAKE123";
const STUDENT_CODE = "int main() { /* Nguyen Van A 21127123 */ return 0; }";
const now = new Date("2026-11-29T07:00:00.000Z");

async function setup(logLines?: string[]) {
  const authRepo = new InMemoryAuthRepository();
  const repo = new InMemorySubmissionsRepository();
  const judgeTransport = new InMemoryJudgeQueueTransport();
  const checkerTransport = new InMemoryCheckerQueueTransport();
  seedInMemoryDemoAccounts(authRepo, repo);
  const lab = await repo.createLab({
    classId: DEMO_CLASSES.CLASS_A.id,
    title: "sort-merge",
    statementMd: "Implement merge sort.",
    opensAt: new Date("2026-11-28T00:00:00.000Z"),
    dueAt: new Date("2026-12-05T23:59:59.000Z"),
    cpuTimeLimitSeconds: 1,
    memoryLimitMb: 256,
    maxCostUsd: 1.0,
    testCases: [{ orderIndex: 0, input: "1\n", expectedOutput: "1\n", isSample: true }],
    constraints: [{ code: "C2", type: "SEMANTIC", description: "Use merge sort.", deduction: 4 }],
  });
  const app = await buildApp({
    authRepo,
    repo,
    clock: () => now,
    queue: new QueueBasedJudgeEnqueuer(judgeTransport),
    jwtSecret: "obs-test-jwt-secret-32-chars-minimum!!",
    logger: logLines
      ? {
          ...fastifyLoggerOptions("leetkob-api", {}),
          level: "info",
          stream: { write: (l: string) => void logLines.push(l) },
        }
      : false,
  });
  const login = await app.inject({
    method: "POST",
    url: "/api/v1/auth/login",
    payload: { email: DEMO_ACCOUNTS[3].email, password: DEMO_ACCOUNTS[3].password },
  });
  const token = (login.json() as { accessToken: string }).accessToken;
  return { app, repo, lab, judgeTransport, checkerTransport, token };
}

describe("PA#5 telemetry in the API", () => {
  let tt: ReturnType<typeof installTestTelemetry> | undefined;
  afterEach(async () => tt?.shutdown());

  it("one trace runs from the HTTP request through judge and checker to the stored findings", async () => {
    tt = installTestTelemetry();
    const { app, repo, lab, judgeTransport, checkerTransport, token } = await setup();

    const res = await app.inject({
      method: "POST",
      url: `/api/v1/labs/${lab.id}/submissions`,
      headers: {
        authorization: `Bearer ${token}`,
        "idempotency-key": "11111111-2222-4333-8444-555555555551",
      },
      payload: { sourceCode: STUDENT_CODE, language: "cpp17" },
    });
    expect(res.statusCode).toBe(201);
    const { submissionId } = res.json() as { submissionId: string };

    // Judge process (simulated): continues the trace from the job and returns its own traceparent.
    const job = JudgeJobPayloadSchema.parse(JSON.parse(judgeTransport.jobs[0]!));
    expect(job.traceparent).toMatch(/^00-[0-9a-f]{32}-[0-9a-f]{16}-0[01]$/);
    expect(job.enqueuedAt).toBe(now.toISOString());
    let judgeTp: string | undefined;
    await withSpan("judge.job", { parentTraceparent: job.traceparent }, () => {
      judgeTp = traceparentOf();
    });
    const result: JudgeResultPayload = {
      submissionId,
      labId: lab.id,
      overallVerdict: "AC",
      testResults: [
        {
          testCaseId: lab.testCases![0]!.testCaseId,
          orderIndex: 0,
          verdict: "AC",
          cpuTimeMs: 1,
          memoryKb: 1,
        },
      ],
      completedAt: now.toISOString(),
      traceparent: judgeTp,
    };
    await judgeTransport.pushResult(JSON.stringify(result));
    await createAcceptedToRedisCheckerConsumer({
      judgeTransport,
      checkerTransport,
      repo,
      clock: () => now,
    }).drainAll();

    // Checker process (simulated).
    const cjob = CheckerJobPayloadSchema.parse(JSON.parse(checkerTransport.jobs[0]!));
    let checkerTp: string | undefined;
    await withSpan("checker.job", { parentTraceparent: cjob.traceparent }, () => {
      checkerTp = traceparentOf();
    });
    await checkerTransport.pushCheckerResult(
      JSON.stringify({
        jobId: cjob.jobId,
        submissionId,
        labId: lab.id,
        model: "gemini-3.1-flash-lite",
        costUsd: 0.002,
        traceparent: checkerTp,
        results: [
          {
            constraintId: "C2",
            source: "LLM",
            verdict: "unsure",
            evidence: [],
            reason: "x",
            unsureReason: "TIMEOUT",
          },
        ],
        checkedAt: now.toISOString(),
      }),
    );
    await new CheckerResultConsumer(checkerTransport, repo).drainAll();

    const spans = tt.spans.getFinishedSpans().filter((s) => !s.name.includes("/auth/"));
    const names = spans.map((s) => s.name);
    for (const n of [
      "POST /api/v1/labs/:labId/submissions",
      "judge.enqueue",
      "judge.job",
      "verdict.store",
      "checker.enqueue",
      "checker.job",
      "findings.store",
    ]) {
      expect(names, n).toContain(n);
    }
    expect(new Set(spans.map((s) => s.spanContext().traceId)).size).toBe(1);
    const by = (n: string) => spans.find((s) => s.name === n)!;
    expect(by("judge.job").parentSpanContext?.spanId).toBe(
      by("judge.enqueue").spanContext().spanId,
    );
    expect(by("verdict.store").parentSpanContext?.spanId).toBe(
      by("judge.job").spanContext().spanId,
    );
    expect(by("checker.job").parentSpanContext?.spanId).toBe(
      by("checker.enqueue").spanContext().spanId,
    );
    expect(by("findings.store").parentSpanContext?.spanId).toBe(
      by("checker.job").spanContext().spanId,
    );

    const dump = JSON.stringify(spans.map((s) => [s.attributes, s.events]));
    expect(dump).not.toContain("21127123");
    expect(dump).not.toContain("Nguyen");

    const pts = await tt.collectMetrics();
    expect(pts).toContainEqual({
      name: "leetkob.findings",
      attributes: { verdict: "unsure", source: "LLM" },
      value: 1,
    });
    expect(
      pts.some(
        (p) =>
          p.name === "http.server.request.duration" &&
          p.attributes["http.response.status_code"] === 201,
      ),
    ).toBe(true);
  });

  it("request logs are JSON with service/time/level/submissionId and never carry tokens or source", async () => {
    tt = installTestTelemetry();
    const lines: string[] = [];
    const { app, lab, token } = await setup(lines);
    const post = await app.inject({
      method: "POST",
      url: `/api/v1/labs/${lab.id}/submissions`,
      headers: {
        authorization: `Bearer ${token}`,
        "idempotency-key": "11111111-2222-4333-8444-555555555552",
      },
      payload: { sourceCode: STUDENT_CODE, language: "cpp17" },
    });
    const { submissionId } = post.json() as { submissionId: string };
    await app.inject({
      method: "GET",
      url: `/api/v1/labs/${lab.id}/submissions?key=${FAKE_KEY}`,
      headers: { authorization: `Bearer ${token}`, cookie: "sid=secretcookie" },
    });
    const recs = lines.map((l) => JSON.parse(l) as Record<string, unknown>);
    expect(recs.length).toBeGreaterThan(2);
    for (const r of recs) {
      expect(r).toMatchObject({ service: "leetkob-api" });
      expect(typeof r.level).toBe("string");
      expect(new Date(String(r.time)).toISOString()).toBe(r.time);
    }
    const accepted = recs.find((r) => r.msg === "submission accepted and queued for judging")!;
    expect(accepted.submissionId).toBe(submissionId);
    expect(accepted.traceId).toMatch(/^[0-9a-f]{32}$/);
    const all = lines.join("\n");
    expect(all).not.toContain(token);
    expect(all).not.toContain(FAKE_KEY);
    expect(all).not.toContain("secretcookie");
    expect(all).not.toContain("21127123");
  });

  it("measures the age of the oldest queued job from enqueuedAt", async () => {
    const redis = {
      llen: async () => 2,
      lindex: async () => JSON.stringify({ enqueuedAt: "2026-11-29T06:59:30.000Z" }),
    };
    expect(await oldestJobAgeSeconds(redis, "k", () => now.getTime())).toBe(30);
    expect(await oldestJobAgeSeconds({ ...redis, lindex: async () => null }, "k")).toBe(0);
  });
});
