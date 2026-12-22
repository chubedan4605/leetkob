import { describe, expect, it } from "vitest";
import type { JudgeJobPayload } from "@leetkob/contracts";
import { processJudgeJob, type SandboxExecutor } from "./worker.js";
import { JudgeMetricsRegistry, JudgeOtlpExporter } from "./telemetry.js";

describe("PA5-T11 — Judge Structured Logs, W3C Trace Spans & Metrics", () => {
  it("propagates traceparent onto JudgeResultPayload and emits compile + test spans & structured logs without source code", async () => {
    const exportedSpans: Array<{ name: string; traceId: string; parentSpanId?: string }> = [];
    const tracer = new JudgeOtlpExporter({
      endpoint: "http://tempo.local:4318",
      fetchFn: async (_url, init) => {
        const parsed = JSON.parse(String(init?.body ?? "{}")) as {
          resourceSpans: Array<{
            scopeSpans: Array<{
              spans: Array<{ name: string; traceId: string; parentSpanId?: string }>;
            }>;
          }>;
        };
        for (const rs of parsed.resourceSpans) {
          for (const ss of rs.scopeSpans) {
            exportedSpans.push(...ss.spans);
          }
        }
        return new Response("{}", { status: 200 });
      },
    });

    const logLines: string[] = [];
    const metrics = new JudgeMetricsRegistry();
    const executor: SandboxExecutor = {
      async compile() {
        return { ok: true };
      },
      async runTestCase() {
        return { verdict: "AC", cpuTimeMs: 18, memoryKb: 4096 };
      },
    };

    const traceId = "1234567890abcdef1234567890abcdef";
    const job: JudgeJobPayload = {
      jobId: "11111111-1111-4111-8111-111111111111",
      submissionId: "22222222-2222-4222-8222-222222222222",
      labId: "33333333-3333-4333-8333-333333333333",
      sourceCode: "// SECRET_STUDENT_NAME_NGUYEN_VAN_A\nint main(){return 0;}",
      cpuTimeLimitSeconds: 1,
      memoryLimitMb: 256,
      testCases: [
        { testCaseId: "tc-1", orderIndex: 0, input: "1 2", expectedOutput: "3", isSample: true },
        { testCaseId: "tc-2", orderIndex: 1, input: "3 4", expectedOutput: "7", isSample: false },
      ],
      traceparent: `00-${traceId}-abcdef0123456789-01`,
      enqueuedAt: new Date(Date.now() - 2500).toISOString(),
    };

    const result = await processJudgeJob(job, executor, {
      tracer,
      metrics,
      logSink: (line) => logLines.push(line),
    });

    expect(result.overallVerdict).toBe("AC");
    expect(result.traceparent).toMatch(new RegExp(`^00-${traceId}-[0-9a-f]{16}-01$`));

    // Must emit compile + 2 run_test + parent judge.process_job spans all sharing the exact traceId
    const spanNames = exportedSpans.map((s) => s.name);
    expect(spanNames).toContain("judge.compile");
    expect(spanNames.filter((n) => n === "judge.run_test")).toHaveLength(2);
    expect(spanNames).toContain("judge.process_job");
    for (const s of exportedSpans) {
      expect(s.traceId).toBe(traceId);
    }

    // Structured JSON logs must carry service, level, time, submissionId, traceId and NEVER leak sourceCode
    expect(logLines.length).toBeGreaterThanOrEqual(2);
    for (const line of logLines) {
      const obj = JSON.parse(line) as Record<string, unknown>;
      expect(obj.service).toBe("leetkob-judge");
      expect(obj.submissionId).toBe(job.submissionId);
      expect(obj.traceId).toBe(traceId);
      expect(typeof obj.level).toBe("string");
      expect(typeof obj.time).toBe("string");
      expect(line).not.toContain("SECRET_STUDENT_NAME_NGUYEN_VAN_A");
    }

    const promText = metrics.renderPrometheus();
    expect(promText).toContain('leetkob_judge_jobs_total{verdict="AC"} 1');
    expect(promText).toContain("leetkob_judge_compile_duration_seconds_count 1");
    expect(promText).toContain("leetkob_judge_run_duration_seconds_count 2");
  });
});
