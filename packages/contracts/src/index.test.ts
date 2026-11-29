import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  CheckerJobPayloadSchema,
  CheckerResultPayloadSchema,
  CreateSubmissionBodySchema,
  ProblemDetailsSchema,
  SANDBOX_DEFAULTS,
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
});
