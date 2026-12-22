import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../app.js";
import { hashPassword } from "../modules/auth/auth.crypto.js";
import { InMemoryAuthRepository } from "../modules/auth/auth.repository.js";
import { InMemorySubmissionsRepository } from "../modules/submissions/submissions.repository.js";
import {
  backoffDelayMs,
  detectDuplicates,
  formatEmail,
  latencyStats,
  parseConfig,
  percentile,
  renderTable,
  run,
  summariseFindings,
} from "../../../../load/run-load-test.mjs";

const CLASS_ID = "11111111-1111-4111-8111-111111111103";
const PASSWORD = "Load-Test-Password-1!";

describe("load script: pure functions", () => {
  it("percentile uses nearest rank", () => {
    const v = Array.from({ length: 80 }, (_, i) => i + 1);
    expect(percentile(v, 50)).toBe(40);
    expect(percentile(v, 95)).toBe(76);
    expect(percentile([5], 95)).toBe(5);
    expect(percentile([], 50)).toBeNull();
    expect(latencyStats([30, 10, 20])).toEqual({ n: 3, p50_ms: 20, p95_ms: 30, max_ms: 30 });
  });

  it("formats student emails from the pattern", () => {
    expect(formatEmail("loadstudent%02d@leetkob.test", 7)).toBe("loadstudent07@leetkob.test");
    expect(formatEmail("s%d@x", 12)).toBe("s12@x");
  });

  it("honours Retry-After before exponential backoff", () => {
    expect(backoffDelayMs(0, "3")).toBe(3000);
    expect(backoffDelayMs(2, null, 0, () => 1)).toBe(1600);
  });

  it("detects a student with two new submissions, ignoring pre-existing ones", () => {
    const r = detectDuplicates([
      { email: "a", ackIds: ["n1"], preexistingIds: new Set(["old"]), listedIds: ["old", "n1"] },
      { email: "b", ackIds: ["m1"], preexistingIds: new Set(), listedIds: ["m1", "m2"] },
      { email: "c", ackIds: ["k1"], preexistingIds: new Set(), listedIds: [] },
    ]);
    expect(r.duplicate_submissions).toBe(1);
    expect(r.students[0].email).toBe("b");
    expect(r.acknowledged_but_not_listed).toBe(1);
  });

  it("counts submissions that reached the model, not those where the model was off", () => {
    const r = summariseFindings([
      { submissionId: "s1", source: "HARD_RULE", verdict: "pass" },
      { submissionId: "s1", source: "LLM", verdict: "pass", model: "m" },
      { submissionId: "s2", source: "LLM", verdict: "unsure", unsureReason: "MODEL_OFF" },
    ]);
    expect(r.submissionsWithFindings).toBe(2);
    expect(r.reachedModel).toBe(1);
    expect(r.models).toEqual(["m"]);
  });

  it("requires BASE_URL and STUDENT_PASSWORD", () => {
    expect(() =>
      parseConfig({ STUDENT_PASSWORD: "x", TA_EMAIL: "a", TA_PASSWORD: "b" }, []),
    ).toThrow(/BASE_URL/);
    expect(() =>
      parseConfig({ BASE_URL: "http://h", TA_EMAIL: "a", TA_PASSWORD: "b" }, []),
    ).toThrow(/STUDENT_PASSWORD/);
    const c = parseConfig(
      { BASE_URL: "http://h/", STUDENT_PASSWORD: "p", TA_EMAIL: "a", TA_PASSWORD: "b" },
      ["--student-count=5"],
    );
    expect(c.baseUrl).toBe("http://h");
    expect(c.studentCount).toBe(5);
    expect(c.studentEmailPattern).toBe("loadstudent%02d@leetkob.test");
  });
});

describe("load script against the in-memory API", () => {
  let app;
  let repo;
  let baseUrl;

  beforeEach(async () => {
    repo = new InMemorySubmissionsRepository();
    const authRepo = new InMemoryAuthRepository();
    authRepo.seedClass({ id: CLASS_ID, code: "CS101-LOAD", name: "Load" });
    const member = (role) => [
      { classId: CLASS_ID, classCode: "CS101-LOAD", className: "Load", role },
    ];
    const addUser = (n, email, role) => {
      const id = `00000000-0000-4000-8000-0000000020${String(n).padStart(2, "0")}`;
      authRepo.seedUser({
        id,
        email,
        passwordHash: hashPassword(PASSWORD),
        fullName: email,
        studentCode: null,
        globalRole: "USER",
        memberships: member(role),
      });
      repo.seedMember(CLASS_ID, id, role);
    };
    addUser(0, "ta-load@leetkob.test", "TA");
    for (let i = 1; i <= 5; i++) addUser(i, `loadstudent0${i}@leetkob.test`, "STUDENT");

    // Fake judge + fake checker: AC after a short delay, then findings and cost for every constraint.
    const queue = {
      async enqueueSubmission(job) {
        setTimeout(async () => {
          await repo.saveJudgeResultOnce({
            submissionId: job.submissionId,
            labId: job.labId,
            overallVerdict: "AC",
            testResults: [],
            completedAt: new Date().toISOString(),
          });
          await repo.recordCheckRunAndSpend({
            submissionId: job.submissionId,
            labId: job.labId,
            model: "fake-model",
            promptVersion: "v1",
            sanitizedSource: "",
            rawResponseJson: {},
            inputTokens: 1,
            outputTokens: 1,
            costUsd: 0.01,
            latencyMs: 1,
          });
          const lab = await repo.findLabById(job.labId);
          await repo.saveReviewQueueFindings(
            lab.constraints.map((c) => ({
              labId: job.labId,
              submissionId: job.submissionId,
              studentId: "x",
              constraintId: c.code,
              source: c.type === "SEMANTIC" ? "LLM" : "HARD_RULE",
              verdict: "pass",
              evidence: [],
              reason: "ok",
              model: "fake-model",
              promptVersion: "v1",
              isSampledPass: false,
              taDecision: "PENDING",
            })),
          );
        }, 50);
      },
    };
    app = await buildApp({
      repo,
      authRepo,
      queue,
      jwtSecret: "load-test-secret-at-least-32-bytes-long",
    });
    await app.listen({ port: 0, host: "127.0.0.1" });
    baseUrl = `http://127.0.0.1:${app.server.address().port}`;
  });

  afterEach(async () => {
    await app.close();
  });

  const config = () =>
    parseConfig(
      {
        BASE_URL: baseUrl,
        STUDENT_PASSWORD: PASSWORD,
        STUDENT_COUNT: "5",
        TA_EMAIL: "ta-load@leetkob.test",
        TA_PASSWORD: PASSWORD,
        POLL_INTERVAL_MS: "50",
        CHECKER_POLL_MS: "50",
        TIMEOUT_SECONDS: "60",
      },
      [],
    );
  const quiet = { log: () => {} };

  it("5 students, 1 submission each, full report", async () => {
    const report = await run(config(), quiet);
    expect(report.errors).toEqual([]);
    expect(report.pass).toBe(true);
    expect(report.sent).toBe(5);
    expect(report.accepted).toBe(5);
    expect(report.failed.total).toBe(0);
    expect(report.duplicates.duplicate_submissions).toBe(0);
    expect(report.reached_final_result).toBe(5);
    expect(report.verdicts).toEqual({ AC: 5 });
    expect(report.submit_to_result.client_observed.n).toBe(5);
    expect(report.queue_drain_ms.judge).toBeGreaterThan(0);
    expect(report.model.submissions_reached_model).toBe(5);
    expect(report.model.cost_usd).toBeCloseTo(0.05, 6);
    expect(await repo.listSubmissionsByLab(report.run.lab_id)).toHaveLength(5);
    expect(renderTable(report)).toContain("PASS");
  });

  it("retries 429 with the same Idempotency-Key and ends with exactly one submission each", async () => {
    const seen = new Set();
    const flaky = async (url, init) => {
      if (init?.method === "POST" && String(url).endsWith("/submissions")) {
        const key = init.headers["idempotency-key"];
        if (!seen.has(key)) {
          seen.add(key);
          // Lost response: the server processes the request, the client sees a 429.
          await fetch(url, init);
          return new Response("{}", { status: 429, headers: { "retry-after": "0" } });
        }
      }
      return fetch(url, init);
    };
    const report = await run(config(), {
      ...quiet,
      fetchImpl: flaky,
      sleepFn: () => Promise.resolve(),
    });
    expect(report.retries_by_status["429"]).toBe(5);
    expect(report.idempotent_replays).toBe(5);
    expect(report.accepted).toBe(5);
    expect(report.duplicates.duplicate_submissions).toBe(0);
    expect(await repo.listSubmissionsByLab(report.run.lab_id)).toHaveLength(5);
    expect(report.pass).toBe(true);
  });

  it("counts a refused submission as failed by status and exits non-passing", async () => {
    const refusing = async (url, init) => {
      if (
        init?.method === "POST" &&
        String(url).endsWith("/submissions") &&
        init.headers.authorization
      ) {
        const body = JSON.parse(init.body);
        if (body.sourceCode.includes("// student 3")) {
          return new Response(JSON.stringify({ code: "DEADLINE_PASSED" }), { status: 409 });
        }
      }
      return fetch(url, init);
    };
    const report = await run(config(), { ...quiet, fetchImpl: refusing });
    expect(report.accepted).toBe(4);
    expect(report.failed.by_status).toEqual({ "409:DEADLINE_PASSED": 1 });
    expect(report.reached_final_result).toBe(4);
    expect(report.pass).toBe(false);
  });
});
