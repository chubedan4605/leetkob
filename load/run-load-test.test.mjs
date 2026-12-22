import test from "node:test";
import assert from "node:assert/strict";
import {
  buildLoadStudentCredentials,
  computePercentile,
  normalizeBaseUrl,
  runLoadTest,
  submitWithRetry,
} from "./run-load-test.mjs";

test("normalizeBaseUrl strips trailing slash and optional /api/v1 suffix", () => {
  assert.equal(
    normalizeBaseUrl("https://13-239-27-168.sslip.io/"),
    "https://13-239-27-168.sslip.io",
  );
  assert.equal(
    normalizeBaseUrl("https://13-239-27-168.sslip.io/api/v1/"),
    "https://13-239-27-168.sslip.io",
  );
  assert.equal(normalizeBaseUrl("http://localhost:3001"), "http://localhost:3001");
});

test("computePercentile returns accurate p50 and p95 values", () => {
  const vals = Array.from({ length: 100 }, (_, i) => (i + 1) * 10);
  assert.equal(computePercentile(vals, 50), 500);
  assert.equal(computePercentile(vals, 95), 950);
  assert.equal(computePercentile([], 95), 0);
});

test("buildLoadStudentCredentials generates 80 distinct loadstudent01..80 accounts", () => {
  const accounts = buildLoadStudentCredentials(80, "loadstudent", "leetkob.test", "TestPass!");
  assert.equal(accounts.length, 80);
  assert.equal(accounts[0].email, "loadstudent01@leetkob.test");
  assert.equal(accounts[79].email, "loadstudent80@leetkob.test");
  assert.equal(new Set(accounts.map((a) => a.email)).size, 80);
});

test("submitWithRetry retries HTTP 429 reusing the exact same Idempotency-Key without duplication", async () => {
  const seenKeys = [];
  let attempt = 0;
  const mockFetch = async (_url, init) => {
    attempt++;
    seenKeys.push(init.headers["Idempotency-Key"]);
    if (attempt === 1) {
      return new Response(JSON.stringify({ status: 429, title: "Too Many Requests" }), {
        status: 429,
        headers: { "Retry-After": "0" },
      });
    }
    return new Response(
      JSON.stringify({
        submissionId: "11111111-1111-4111-8111-111111111111",
        status: "PENDING",
        idempotentReplay: false,
      }),
      { status: 201 },
    );
  };

  const key = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  const res = await submitWithRetry({
    apiBase: "http://mock.local",
    labId: "22222222-2222-4222-8222-222222222222",
    token: "tok-1",
    idempotencyKey: key,
    sourceCode: "int main(){return 0;}",
    fetchFn: mockFetch,
    sleepFn: async () => {},
    maxRetries: 3,
  });

  assert.equal(res.ok, true);
  assert.equal(res.status, 201);
  assert.equal(res.attempts, 2);
  assert.deepEqual(seenKeys, [key, key]);
});

test("runLoadTest executes 80 distinct students within <= 10s and reports all 8 required Rubric metrics", async () => {
  const labId = "99999999-9999-4999-8999-999999999999";
  const classId = "11111111-1111-4111-8111-111111111103";
  const submissions = new Map();
  let throttledOnce = false;

  const mockFetch = async (url, init = {}) => {
    const method = init.method ?? "GET";
    const path = new URL(url).pathname;

    if (method === "GET" && path === "/api/v1/version") {
      return new Response(
        JSON.stringify({
          service: "leetkob-api",
          commit: "deadbeef1234567890",
          shortCommit: "deadbee",
          tag: "pa5",
          builtAt: "2026-12-22T07:00:00Z",
        }),
        { status: 200 },
      );
    }

    if (method === "POST" && path === "/api/v1/auth/login") {
      const body = JSON.parse(init.body);
      if (body.email === "ta-load@leetkob.test") {
        return new Response(
          JSON.stringify({
            accessToken: "ta-token",
            user: {
              id: "ta-1",
              email: body.email,
              role: "TA",
              classes: [{ id: classId, code: "CS101-LOAD", name: "Load Class", role: "TA" }],
            },
          }),
          { status: 200 },
        );
      }
      return new Response(
        JSON.stringify({
          accessToken: `stu-token:${body.email}`,
          user: { id: `id:${body.email}`, email: body.email, role: "STUDENT", classes: [] },
        }),
        { status: 200 },
      );
    }

    if (method === "POST" && path === "/api/v1/labs") {
      return new Response(
        JSON.stringify({
          lab: { id: labId, classId, title: "Load Lab", maxCostUsd: 0.25, spentCostUsd: 0 },
        }),
        { status: 201 },
      );
    }

    if (method === "POST" && path === `/api/v1/labs/${labId}/submissions`) {
      const auth = init.headers.Authorization;
      const key = init.headers["Idempotency-Key"];
      if (!throttledOnce) {
        throttledOnce = true;
        return new Response(JSON.stringify({ status: 429 }), { status: 429 });
      }
      const studentId = auth.replace("Bearer stu-token:", "");
      if (!submissions.has(key)) {
        const now = Date.now();
        submissions.set(key, {
          submissionId: `sub-${submissions.size + 1}`,
          studentId,
          status: "AC",
          receivedAt: new Date(now).toISOString(),
          judgedAt: new Date(now + 450).toISOString(),
        });
      }
      const rec = submissions.get(key);
      return new Response(
        JSON.stringify({
          submissionId: rec.submissionId,
          labId,
          studentId,
          status: "PENDING",
          idempotentReplay: false,
        }),
        { status: 201 },
      );
    }

    if (method === "GET" && path === `/api/v1/labs/${labId}/submissions`) {
      return new Response(
        JSON.stringify({ labId, published: false, submissions: [...submissions.values()] }),
        { status: 200 },
      );
    }

    if (method === "GET" && path === `/api/v1/labs/${labId}/review-queue`) {
      const items = [...submissions.values()].map((s, idx) => ({
        id: `finding-${idx}`,
        submissionId: s.submissionId,
        source: "LLM",
        verdict: "pass",
        taDecision: "APPROVED_PASS",
      }));
      return new Response(JSON.stringify({ labId, total: items.length, pendingCount: 0, items }), {
        status: 200,
      });
    }

    if (method === "GET" && path === `/api/v1/labs/${labId}`) {
      return new Response(
        JSON.stringify({
          lab: { id: labId, maxCostUsd: 0.25, spentCostUsd: 0.032 },
        }),
        { status: 200 },
      );
    }

    return new Response("Not Found", { status: 404 });
  };

  const report = await runLoadTest({
    baseUrl: "http://mock.local",
    taEmail: "ta-load@leetkob.test",
    taPassword: "TestPassword123!",
    studentPassword: "TestPassword123!",
    studentCount: 80,
    pollIntervalMs: 10,
    checkerWaitSeconds: 2,
    timeoutSeconds: 30,
    fetchFn: mockFetch,
    sleepFn: async () => {},
    quiet: true,
  });

  assert.equal(report.accepted, 80);
  assert.equal(report.reachedFinalJudge, 80);
  assert.equal(report.failedTotal, 0);
  assert.equal(report.createdTwice, 0);
  assert.equal(report.reachedModel, 80);
  assert.equal(report.modelCostUsd, 0.032);
  assert.ok(report.burstDurationMs <= 10_000);
  assert.ok(report.judgeLatencyP50Ms >= 400);
  assert.ok(report.judgeLatencyP95Ms >= report.judgeLatencyP50Ms);
  assert.equal(report.retried429Count, 1);
});
