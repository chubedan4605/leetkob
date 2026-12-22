import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  APPEAL_ERROR_CODES,
  AppealStatusSchema,
  CheckerJobPayloadSchema,
  CheckerResultPayloadSchema,
  CreateAppealBodySchema,
  CreateSubmissionBodySchema,
  JudgeJobPayloadSchema,
  JudgeResultPayloadSchema,
  ManualGradeOverrideBodySchema,
  ProblemDetailsSchema,
  ResolveAppealBodySchema,
  SANDBOX_DEFAULTS,
  VersionResponseSchema,
} from "./index.js";

function readFixture(name: string): Record<string, unknown> {
  const url = new URL(`../fixtures/${name}`, import.meta.url);
  return JSON.parse(readFileSync(url, "utf8")) as Record<string, unknown>;
}

describe("@leetkob/contracts", () => {
  it("enforces FAQ-05 default sandbox limits", () => {
    expect(SANDBOX_DEFAULTS.COMPILER_CMD).toBe("g++ -std=c++17 -O2");
    expect(SANDBOX_DEFAULTS.MAX_SOURCE_BYTES).toBe(65536);
    expect(SANDBOX_DEFAULTS.MAX_PROCESSES).toBe(16);
  });

  it("validates CreateSubmissionBody and defaults language to cpp17", () => {
    const parsed = CreateSubmissionBodySchema.parse({ sourceCode: "int main() { return 0; }" });
    expect(parsed.language).toBe("cpp17");
  });

  it("validates RFC 9457 ProblemDetails payload", () => {
    const problem = ProblemDetailsSchema.parse({
      type: "https://leetkob.dev/problems/deadline-passed",
      title: "Lab submission deadline has passed",
      status: 409,
      detail: "Server received submission after 2026-11-25T15:00:00Z.",
      instance: "/api/v1/labs/00000000-0000-0000-0000-000000000001/submissions",
    });
    expect(problem.status).toBe(409);
  });

  it("parses the checker job fixture and rejects empty constraints", () => {
    const job = readFixture("checker-job.json");
    expect(CheckerJobPayloadSchema.parse(job).constraints).toHaveLength(2);
    expect(CheckerJobPayloadSchema.safeParse({ ...job, constraints: [] }).success).toBe(false);
  });

  it("parses the checker result fixture and accepts the new unsure reasons", () => {
    const result = readFixture("checker-result.json");
    expect(CheckerResultPayloadSchema.parse(result).results).toHaveLength(2);

    const items = result.results as Record<string, unknown>[];
    for (const unsureReason of ["MODEL_OFF", "PROVIDER_ERROR"]) {
      const withReason = { ...result, results: [{ ...items[1], unsureReason }] };
      expect(CheckerResultPayloadSchema.safeParse(withReason).success).toBe(true);
    }
  });

  it("requires jobId and costUsd on the checker result", () => {
    const result = readFixture("checker-result.json");
    const hardRuleOnly: Record<string, unknown> = {
      ...result,
      results: [(result.results as unknown[])[0]],
    };
    const { jobId: _jobId, ...withoutJobId } = hardRuleOnly;
    const { costUsd: _costUsd, ...withoutCost } = hardRuleOnly;
    expect(CheckerResultPayloadSchema.safeParse(hardRuleOnly).success).toBe(true);
    expect(CheckerResultPayloadSchema.safeParse(withoutJobId).success).toBe(false);
    expect(CheckerResultPayloadSchema.safeParse(withoutCost).success).toBe(false);
  });

  it("supports optional traceparent and enqueuedAt on queue payloads while staying backward-compatible", () => {
    const traceparent = "00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01";
    const enqueuedAt = "2026-12-22T02:00:00.000Z";

    const judgeJob = JudgeJobPayloadSchema.parse({
      jobId: "11111111-1111-4111-8111-111111111111",
      submissionId: "22222222-2222-4222-8222-222222222222",
      labId: "33333333-3333-4333-8333-333333333333",
      sourceCode: "int main() { return 0; }",
      testCases: [],
      traceparent,
      enqueuedAt,
    });
    expect(judgeJob.traceparent).toBe(traceparent);
    expect(judgeJob.enqueuedAt).toBe(enqueuedAt);

    const judgeRes = JudgeResultPayloadSchema.parse({
      submissionId: "22222222-2222-4222-8222-222222222222",
      labId: "33333333-3333-4333-8333-333333333333",
      overallVerdict: "AC",
      testResults: [],
      completedAt: "2026-12-22T02:00:02.000Z",
      traceparent,
    });
    expect(judgeRes.traceparent).toBe(traceparent);

    const checkerJob = CheckerJobPayloadSchema.parse({
      ...readFixture("checker-job.json"),
      traceparent,
    });
    expect(checkerJob.traceparent).toBe(traceparent);
  });

  it("validates PA#5 Version, Appeals, and ManualGradeOverride contracts", () => {
    const ver = VersionResponseSchema.parse({
      service: "leetkob-api",
      commit: "ccc39831234567890abcdef1234567890abcdef1",
      shortCommit: "ccc3983",
      tag: "pa5",
      builtAt: "2026-12-22T02:00:00.000Z",
    });
    expect(ver.tag).toBe("pa5");

    expect(AppealStatusSchema.parse("PENDING")).toBe("PENDING");
    expect(
      CreateAppealBodySchema.parse({
        constraintCode: "C1",
        reason: "I implemented merge sort without std::sort.",
      }).constraintCode,
    ).toBe("C1");

    expect(
      ResolveAppealBodySchema.parse({
        decision: "ACCEPTED",
        reason: "Verified custom merge sort implementation.",
      }).decision,
    ).toBe("ACCEPTED");

    expect(
      ManualGradeOverrideBodySchema.parse({
        finalScore: 8.5,
        reason: "Re-evaluated after TA review per FAQ-12.",
      }).finalScore,
    ).toBe(8.5);

    expect(
      ManualGradeOverrideBodySchema.safeParse({
        finalScore: 11,
        reason: "Too high",
      }).success,
    ).toBe(false);

    expect(APPEAL_ERROR_CODES.NOT_SUBMISSION_OWNER).toBe("NOT_SUBMISSION_OWNER");
    expect(APPEAL_ERROR_CODES.GRADES_NOT_PUBLISHED).toBe("GRADES_NOT_PUBLISHED");
    expect(APPEAL_ERROR_CODES.APPEAL_ALREADY_EXISTS).toBe("APPEAL_ALREADY_EXISTS");
  });
});
