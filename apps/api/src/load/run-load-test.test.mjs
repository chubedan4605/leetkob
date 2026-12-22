import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../app.js";
import { hashPassword } from "../modules/auth/auth.crypto.js";
import { InMemoryAuthRepository } from "../modules/auth/auth.repository.js";
import { InMemorySubmissionsRepository } from "../modules/submissions/submissions.repository.js";
import {
  backoffDelayMs,
  computeFailReasons,
  createHttp,
  detectDuplicates,
  formatEmail,
  latencyStats,
  parseConfig,
  percentile,
  renderTable,
  run,
  sendSpreadMs,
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

  it("excludes PROVIDER_ERROR from reached-the-model and counts it separately (W3b)", () => {
    const r = summariseFindings([
      { submissionId: "s1", source: "LLM", verdict: "unsure", unsureReason: "PROVIDER_ERROR" },
      {
        submissionId: "s2",
        source: "LLM",
        verdict: "unsure",
        unsureReason: "COST_BUDGET_EXCEEDED",
      },
      { submissionId: "s3", source: "LLM", verdict: "pass", model: "m" },
    ]);
    expect(r.reachedModel).toBe(1);
    expect(r.providerError).toBe(1);
    expect(r.llmFindingsByUnsureReason).toEqual({ PROVIDER_ERROR: 1, COST_BUDGET_EXCEEDED: 1 });
  });

  it("an unreadable post-run list is unverified, not silently clean (W3a)", () => {
    const r = detectDuplicates([
      { email: "a", ackIds: ["n1"], preexistingIds: new Set(), listedIds: null },
    ]);
    expect(r.unverified_students).toBe(1);
    expect(r.check_complete).toBe(false);
    expect(r.acknowledged_but_not_listed).toBe(0);
  });

  it("send spread is max-min of first sends and fails the run above 10 s (S1)", () => {
    expect(sendSpreadMs([1000, 4000, 2500])).toBe(3000);
    expect(sendSpreadMs([])).toBeNull();
    const base = {
      errors: [],
      interrupted: false,
      requested: 80,
      reached: 80,
      duplicates: {
        duplicate_submissions: 0,
        acknowledged_but_not_listed: 0,
        check_complete: true,
      },
      serverErrors: { total: 0, by_status: {} },
      spreadMs: 10_000,
    };
    expect(computeFailReasons(base)).toEqual([]);
    expect(computeFailReasons({ ...base, spreadMs: 10_001 })[0]).toMatch(/send spread/);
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
    expect(report.interrupted).toBe(false);
    expect(report.fail_reasons).toEqual([]);
    expect(report.server_errors.total).toBe(0);
    expect(report.send_spread_ms).toBeLessThan(10_000);
    expect(report.duplicates.check_complete).toBe(true);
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

  // Polls of a submission answer `status` for their first `times` calls, then go through.
  const flakyPolls = (status, times) => {
    const calls = new Map();
    return async (url, init) => {
      const m = /\/api\/v1\/submissions\/([^/?]+)$/.exec(String(url));
      if (m && init?.method === "GET") {
        const n = (calls.get(m[1]) ?? 0) + 1;
        calls.set(m[1], n);
        if (n <= times) return new Response("{}", { status });
      }
      return fetch(url, init);
    };
  };

  it("a retried 503 still fails the run, even though the retry succeeds (W2)", async () => {
    const report = await run(config(), {
      ...quiet,
      fetchImpl: flakyPolls(503, 1),
      sleepFn: () => Promise.resolve(),
    });
    expect(report.retries_by_status["503"]).toBe(5);
    expect(report.server_errors.total).toBe(5);
    expect(report.server_errors.by_status).toEqual({ 503: 5 });
    expect(report.server_errors.by_phase).toEqual({ poll: 5 });
    expect(report.reached_final_result).toBe(5);
    expect(report.pass).toBe(false);
    expect(report.fail_reasons.join(" ")).toMatch(/5xx/);
  });

  it("polling survives a run of 503s longer than the retry budget (W4)", async () => {
    const report = await run(config(), {
      ...quiet,
      fetchImpl: flakyPolls(503, 14), // 12 attempts exhausted, then keep polling
      sleepFn: () => Promise.resolve(),
    });
    expect(report.reached_final_result).toBe(5);
    expect(report.poll_errors.total).toBeGreaterThanOrEqual(5);
    expect(report.poll_errors.by_status["503"]).toBeGreaterThanOrEqual(5);
    expect(report.failed.by_status.no_final_result_by_deadline).toBeUndefined();
  });

  it("a post-run list that cannot be read fails the duplicate check (W3a)", async () => {
    const seen = new Map();
    const fetchImpl = async (url, init) => {
      if (init?.method === "GET" && /\/labs\/[^/]+\/submissions$/.test(String(url))) {
        const k = init.headers.authorization;
        const n = (seen.get(k) ?? 0) + 1;
        seen.set(k, n);
        if (n >= 2) return new Response("{}", { status: 403 }); // pre-run list was call 1
      }
      return fetch(url, init);
    };
    const report = await run(config(), { ...quiet, fetchImpl });
    expect(report.reached_final_result).toBe(5);
    expect(report.duplicates.check_complete).toBe(false);
    expect(report.duplicates.unverified_students).toBe(5);
    expect(report.pass).toBe(false);
    expect(report.fail_reasons.join(" ")).toMatch(/duplicate check incomplete/);
  });

  it("an interrupt prints a partial report and lists submissions with no final result (W1, S2)", async () => {
    const controller = new AbortController();
    let polls = 0;
    const stuck = async (url, init) => {
      if (init?.method === "GET" && /\/api\/v1\/submissions\/[^/?]+$/.test(String(url))) {
        if (++polls === 5) setTimeout(() => controller.abort(), 100); // all 5 accepted and polling
        return new Response(JSON.stringify({ status: "PENDING" }), { status: 200 });
      }
      return fetch(url, init);
    };
    const t0 = Date.now();
    const report = await run(config(), { ...quiet, fetchImpl: stuck, signal: controller.signal });
    expect(Date.now() - t0).toBeLessThan(3000);
    expect(report.interrupted).toBe(true);
    expect(report.pass).toBe(false);
    expect(report.sent).toBe(5);
    expect(report.accepted).toBe(5);
    expect(report.reached_final_result).toBe(0);
    expect(report.failed.by_status.no_final_result_by_deadline).toBe(5);
    expect(report.fail_reasons.join(" ")).toMatch(/interrupted/);
    expect(report.model.reason).toBe("interrupted");
  });
});

describe("load script: sleeps never outlive the deadline (W1)", () => {
  it("clamps Retry-After and backoff sleeps to the time left and stops at the deadline", async () => {
    const sleeps = [];
    let calls = 0;
    const http = createHttp({
      baseUrl: "http://x",
      deadline: Date.now() + 2000,
      fetchImpl: async () => {
        calls += 1;
        return new Response("{}", { status: 429, headers: { "retry-after": "60" } });
      },
      sleepFn: async (ms) => {
        sleeps.push(ms);
      },
    });
    const r = await http.request("GET", "/x", { maxAttempts: 3 });
    expect(r.status).toBe(429);
    expect(calls).toBe(3);
    expect(sleeps).toHaveLength(2);
    for (const ms of sleeps) expect(ms).toBeLessThanOrEqual(2000);
  });

  it("issues no request once the deadline has passed", async () => {
    let calls = 0;
    const http = createHttp({
      baseUrl: "http://x",
      deadline: Date.now() - 1,
      fetchImpl: async () => {
        calls += 1;
        return new Response("{}", { status: 200 });
      },
    });
    const r = await http.request("GET", "/x");
    expect(r.status).toBe("network");
    expect(calls).toBe(0);
  });
});
