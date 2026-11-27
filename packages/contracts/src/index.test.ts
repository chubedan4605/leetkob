import { describe, expect, it } from "vitest";
import { CreateSubmissionBodySchema, ProblemDetailsSchema, SANDBOX_DEFAULTS } from "./index.js";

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
});
