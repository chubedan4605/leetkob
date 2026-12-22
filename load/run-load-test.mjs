#!/usr/bin/env node
/**
 * LeeTKOB PA#5 — 80-Student Concurrent Deadline Burst Load Test (PA5-T14 / Criterion 4)
 *
 * Zero external dependencies (pure Node 22 built-ins) so the grader can run it inside
 * `load/Dockerfile` with no host mounts and only network access + BASE_URL & credentials.
 *
 * Required Environment Variables:
 *   BASE_URL             Target deployment base URL (e.g. https://13-239-27-168.sslip.io)
 *   TA_EMAIL             TA email in CS101-LOAD (default: ta-load@leetkob.test)
 *   TA_PASSWORD          TA password (or MARKING_SEED_PASSWORD)
 *   STUDENT_PASSWORD     Password for loadstudent01..80@leetkob.test (default: TA_PASSWORD)
 *
 * Optional Environment Variables:
 *   LAB_ID               Existing lab UUID (if omitted, TA auto-creates a fresh lab in CS101-LOAD)
 *   LOAD_CLASS_ID        Override class UUID (default: auto-detected CS101-LOAD from TA login)
 *   STUDENT_COUNT        Number of distinct student accounts (default: 80)
 *   STUDENT_EMAIL_PREFIX Email prefix (default: loadstudent)
 *   STUDENT_EMAIL_DOMAIN Email domain (default: leetkob.test)
 *   LOAD_LAB_MAX_COST_USD Per-lab cost cap for auto-created lab (default: 0.25)
 *   TIMEOUT_SECONDS      Overall drain cutoff in seconds (default: 840 = 14 min)
 *   CHECKER_WAIT_SECONDS Max extra seconds to wait for LLM checker verdicts after judge drain (default: 90)
 */

import crypto from "node:crypto";
import { performance } from "node:perf_hooks";
import { pathToFileURL } from "node:url";

const TERMINAL_JUDGE_VERDICTS = new Set(["AC", "WA", "TLE", "MLE", "RE", "CE"]);

const MERGE_SORT_CPP17 = `#include <iostream>
#include <vector>
using namespace std;

void mergeSort(vector<int>& a, int l, int r, vector<int>& tmp) {
  if (r - l <= 1) return;
  int m = l + (r - l) / 2;
  mergeSort(a, l, m, tmp);
  mergeSort(a, m, r, tmp);
  int i = l, j = m, k = l;
  while (i < m && j < r) tmp[k++] = (a[i] <= a[j]) ? a[i++] : a[j++];
  while (i < m) tmp[k++] = a[i++];
  while (j < r) tmp[k++] = a[j++];
  for (int p = l; p < r; ++p) a[p] = tmp[p];
}

int main() {
  ios::sync_with_stdio(false);
  cin.tie(nullptr);
  int n;
  if (!(cin >> n)) return 0;
  vector<int> a(n), tmp(n);
  for (int i = 0; i < n; ++i) cin >> a[i];
  mergeSort(a, 0, n, tmp);
  for (int i = 0; i < n; ++i) cout << (i ? " " : "") << a[i];
  cout << "\\n";
  return 0;
}
`;

export function normalizeBaseUrl(raw) {
  if (!raw || typeof raw !== "string" || !raw.trim()) {
    throw new Error("BASE_URL environment variable is required.");
  }
  return raw
    .trim()
    .replace(/\/+$/, "")
    .replace(/\/api\/v1$/i, "");
}

export function computePercentile(values, percentile) {
  if (!Array.isArray(values) || values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const rank = Math.ceil((percentile / 100) * sorted.length);
  const idx = Math.min(sorted.length - 1, Math.max(0, rank - 1));
  return Number(sorted[idx].toFixed(2));
}

export function buildLoadStudentCredentials(
  count = 80,
  prefix = "loadstudent",
  domain = "leetkob.test",
  password = "",
) {
  const list = [];
  for (let i = 1; i <= count; i++) {
    const pad2 = String(i).padStart(2, "0");
    list.push({
      index: i,
      email: `${prefix}${pad2}@${domain}`,
      password,
    });
  }
  return list;
}

const defaultSleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function jsonFetch(url, init, fetchFn = fetch) {
  const res = await fetchFn(url, init);
  const text = await res.text();
  let body = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = { raw: text.slice(0, 300) };
  }
  return { status: res.status, ok: res.ok, headers: res.headers, body };
}

export async function submitWithRetry({
  apiBase,
  labId,
  token,
  idempotencyKey,
  sourceCode,
  fetchFn = fetch,
  sleepFn = defaultSleep,
  maxRetries = 5,
}) {
  const url = `${apiBase}/api/v1/labs/${labId}/submissions`;
  let attempts = 0;
  let retried429 = 0;
  let lastStatus = 0;
  let lastError = null;
  const firstAttemptMs = performance.now();

  while (attempts <= maxRetries) {
    attempts++;
    try {
      const res = await jsonFetch(
        url,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
            "Idempotency-Key": idempotencyKey,
          },
          body: JSON.stringify({ sourceCode, language: "cpp17" }),
        },
        fetchFn,
      );

      lastStatus = res.status;
      if (res.status === 201 || res.status === 200) {
        return {
          ok: true,
          status: res.status,
          submissionId: res.body?.submissionId ?? null,
          idempotentReplay: Boolean(res.body?.idempotentReplay),
          attempts,
          retried429,
          submittedAtMs: firstAttemptMs,
        };
      }

      if (res.status === 429 || res.status === 502 || res.status === 503 || res.status === 504) {
        if (res.status === 429) retried429++;
        if (attempts <= maxRetries) {
          const retryAfterHeader = res.headers?.get?.("retry-after");
          const retryAfterSec = retryAfterHeader ? Number(retryAfterHeader) : NaN;
          const backoffMs = Number.isFinite(retryAfterSec)
            ? Math.min(3000, Math.max(50, retryAfterSec * 1000))
            : Math.min(2500, 150 * 2 ** (attempts - 1) + Math.floor(Math.random() * 100));
          await sleepFn(backoffMs);
          continue;
        }
      }

      lastError = res.body?.detail ?? res.body?.title ?? `HTTP ${res.status}`;
      return {
        ok: false,
        status: res.status,
        submissionId: null,
        idempotentReplay: false,
        attempts,
        retried429,
        submittedAtMs: firstAttemptMs,
        error: lastError,
      };
    } catch (err) {
      lastStatus = 0;
      lastError = err instanceof Error ? err.message : String(err);
      if (attempts <= maxRetries) {
        await sleepFn(Math.min(2500, 200 * 2 ** (attempts - 1)));
        continue;
      }
      return {
        ok: false,
        status: 0,
        submissionId: null,
        idempotentReplay: false,
        attempts,
        retried429,
        submittedAtMs: firstAttemptMs,
        error: lastError,
      };
    }
  }

  return {
    ok: false,
    status: lastStatus,
    submissionId: null,
    idempotentReplay: false,
    attempts,
    retried429,
    submittedAtMs: firstAttemptMs,
    error: lastError ?? "Retries exhausted",
  };
}

async function loginBatched(apiBase, accounts, fetchFn, batchSize = 8) {
  const loggedIn = [];
  for (let i = 0; i < accounts.length; i += batchSize) {
    const batch = accounts.slice(i, i + batchSize);
    const results = await Promise.all(
      batch.map(async (acc) => {
        const res = await jsonFetch(
          `${apiBase}/api/v1/auth/login`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ email: acc.email, password: acc.password }),
          },
          fetchFn,
        );
        if (!res.ok || !res.body?.accessToken) {
          throw new Error(
            `Student login failed for ${acc.email}: HTTP ${res.status} (${res.body?.detail ?? "unknown"})`,
          );
        }
        return {
          ...acc,
          token: res.body.accessToken,
          userId: res.body.user?.id ?? acc.email,
        };
      }),
    );
    loggedIn.push(...results);
  }
  return loggedIn;
}

export async function runLoadTest(options) {
  const apiBase = normalizeBaseUrl(options.baseUrl);
  const fetchFn = options.fetchFn ?? fetch;
  const sleepFn = options.sleepFn ?? defaultSleep;
  const log = options.quiet ? () => {} : (msg) => console.log(msg);
  const studentCount = Number(options.studentCount ?? 80);
  const pollIntervalMs = Number(options.pollIntervalMs ?? 1500);
  const timeoutMs = Number(options.timeoutSeconds ?? 840) * 1000;
  const checkerWaitMs = Number(options.checkerWaitSeconds ?? 90) * 1000;
  const startedAtIso = new Date().toISOString();

  // 0. Probe /api/v1/version so RESULT.md automatically records exact commit hash
  let versionInfo = null;
  try {
    const verRes = await jsonFetch(`${apiBase}/api/v1/version`, { method: "GET" }, fetchFn);
    if (verRes.ok) versionInfo = verRes.body;
  } catch {
    // non-fatal
  }
  log(
    `[load] Target=${apiBase} commit=${versionInfo?.commit ?? "unknown"} tag=${versionInfo?.tag ?? "unknown"} students=${studentCount}`,
  );

  // 1. Login TA
  const taLogin = await jsonFetch(
    `${apiBase}/api/v1/auth/login`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: options.taEmail, password: options.taPassword }),
    },
    fetchFn,
  );
  if (!taLogin.ok || !taLogin.body?.accessToken) {
    throw new Error(
      `TA login failed for ${options.taEmail}: HTTP ${taLogin.status} (${taLogin.body?.detail ?? "unknown"})`,
    );
  }
  const taToken = taLogin.body.accessToken;
  const taClasses = Array.isArray(taLogin.body.user?.classes) ? taLogin.body.user.classes : [];

  // 2. Resolve or create a dedicated fresh load-test Lab
  let labId = options.labId?.trim() || "";
  if (!labId) {
    const loadClass =
      (options.loadClassId ? taClasses.find((c) => c.id === options.loadClassId) : null) ??
      taClasses.find((c) => c.code === "CS101-LOAD") ??
      taClasses[0];
    if (!loadClass) {
      throw new Error(
        `TA ${options.taEmail} has no assigned class to create a load-test lab (expected CS101-LOAD).`,
      );
    }

    const now = Date.now();
    const createLabRes = await jsonFetch(
      `${apiBase}/api/v1/labs`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${taToken}`,
        },
        body: JSON.stringify({
          classId: loadClass.id,
          title: `PA#5 Load Test 80x (${startedAtIso})`,
          statementMd:
            "Sort N integers ascending using Merge Sort (recursive or bottom-up). Do not call std::sort.",
          opensAt: new Date(now - 60_000).toISOString(),
          dueAt: new Date(now + 2 * 60 * 60 * 1000).toISOString(),
          cpuTimeLimitSeconds: 1,
          memoryLimitMb: 256,
          maxCostUsd: Number(options.labMaxCostUsd ?? 0.25),
          testCases: [
            { input: "3\n3 1 2\n", expectedOutput: "1 2 3", isSample: true },
            { input: "5\n5 2 4 1 3\n", expectedOutput: "1 2 3 4 5", isSample: false },
          ],
          constraints: [
            {
              code: "C1",
              description: "Do not call `std::sort`, `std::stable_sort`, or `qsort`.",
              deduction: 3,
            },
            {
              code: "C2",
              description:
                "Implement merge sort yourself (recursive or bottom-up). Bubble, selection, or insertion sort does not satisfy this constraint.",
              deduction: 4,
            },
          ],
        }),
      },
      fetchFn,
    );
    if (!createLabRes.ok || !createLabRes.body?.lab?.id) {
      throw new Error(
        `Failed to create load-test lab: HTTP ${createLabRes.status} (${createLabRes.body?.detail ?? "unknown"})`,
      );
    }
    labId = createLabRes.body.lab.id;
    log(`[load] Created fresh load-test lab=${labId} in class=${loadClass.code}`);
  } else {
    log(`[load] Using provided lab=${labId}`);
  }

  // 3. Pre-login all 80 distinct student accounts BEFORE starting the <= 10s submission burst
  const studentCreds = buildLoadStudentCredentials(
    studentCount,
    options.studentEmailPrefix ?? "loadstudent",
    options.studentEmailDomain ?? "leetkob.test",
    options.studentPassword,
  );
  log(`[load] Pre-logging in ${studentCreds.length} distinct student accounts...`);
  const students = await loginBatched(apiBase, studentCreds, fetchFn, 8);
  log(`[load] Authenticated ${students.length}/${studentCount} distinct students.`);

  // 4. Fire all 80 submissions simultaneously (target <= 10s) with unique Idempotency-Keys
  const burstStartMs = performance.now();
  const submitResults = await Promise.all(
    students.map((stu) => {
      const idempotencyKey = crypto.randomUUID();
      return submitWithRetry({
        apiBase,
        labId,
        token: stu.token,
        idempotencyKey,
        sourceCode: MERGE_SORT_CPP17,
        fetchFn,
        sleepFn,
      }).then((res) => ({
        ...res,
        studentEmail: stu.email,
        studentId: stu.userId,
        idempotencyKey,
      }));
    }),
  );
  const burstDurationMs = Number((performance.now() - burstStartMs).toFixed(2));

  const acceptedSubmissions = submitResults.filter((r) => r.ok && r.submissionId);
  const failedSubmissions = submitResults.filter((r) => !r.ok);
  const failedByStatus = {};
  for (const f of failedSubmissions) {
    const key = String(f.status || "NETWORK_ERROR");
    failedByStatus[key] = (failedByStatus[key] ?? 0) + 1;
  }
  const retried429Count = submitResults.reduce((sum, r) => sum + (r.retried429 ?? 0), 0);
  const submittedAtBySubId = new Map(
    acceptedSubmissions.map((s) => [s.submissionId, s.submittedAtMs]),
  );

  log(
    `[load] Burst complete in ${(burstDurationMs / 1000).toFixed(2)}s: accepted=${acceptedSubmissions.length}/${studentCount}, failed=${failedSubmissions.length}, retried429=${retried429Count}`,
  );

  // 5. Poll TA lab submissions list until all accepted submissions reach a final Judge verdict
  const deadlineMs = burstStartMs + timeoutMs;
  const terminalObservedAt = new Map();
  let latestSubmissions = [];
  let lastTerminalMs = burstStartMs;

  while (performance.now() < deadlineMs) {
    const listRes = await jsonFetch(
      `${apiBase}/api/v1/labs/${labId}/submissions`,
      {
        method: "GET",
        headers: { Authorization: `Bearer ${taToken}` },
      },
      fetchFn,
    );
    if (listRes.ok && Array.isArray(listRes.body?.submissions)) {
      latestSubmissions = listRes.body.submissions;
      const nowPerf = performance.now();
      for (const s of latestSubmissions) {
        if (TERMINAL_JUDGE_VERDICTS.has(s.status) && !terminalObservedAt.has(s.submissionId)) {
          terminalObservedAt.set(s.submissionId, { observedAtMs: nowPerf, sub: s });
          lastTerminalMs = nowPerf;
        }
      }
      const reachedCount = acceptedSubmissions.filter((a) =>
        terminalObservedAt.has(a.submissionId),
      ).length;
      if (reachedCount >= acceptedSubmissions.length) {
        break;
      }
    }
    await sleepFn(pollIntervalMs);
  }

  const judgeDrainMs = Number(Math.max(0, lastTerminalMs - burstStartMs).toFixed(2));

  // Count duplicates: distinct students with >1 submission row in the lab
  const countByStudent = new Map();
  for (const s of latestSubmissions) {
    countByStudent.set(s.studentId, (countByStudent.get(s.studentId) ?? 0) + 1);
  }
  let createdTwice = 0;
  for (const cnt of countByStudent.values()) {
    if (cnt > 1) createdTwice += cnt - 1;
  }

  // Compute submit -> final judge latencies (prefer server receivedAt -> judgedAt when available)
  const judgeLatenciesMs = [];
  const verdictBreakdown = {};
  let acceptedVerdictCount = 0;
  for (const a of acceptedSubmissions) {
    const rec = terminalObservedAt.get(a.submissionId);
    if (!rec) continue;
    const verdict = rec.sub.status;
    verdictBreakdown[verdict] = (verdictBreakdown[verdict] ?? 0) + 1;
    if (verdict === "AC") acceptedVerdictCount++;

    const recvMs = rec.sub.receivedAt ? Date.parse(rec.sub.receivedAt) : NaN;
    const judgedMs = rec.sub.judgedAt ? Date.parse(rec.sub.judgedAt) : NaN;
    if (Number.isFinite(recvMs) && Number.isFinite(judgedMs) && judgedMs >= recvMs) {
      judgeLatenciesMs.push(judgedMs - recvMs);
    } else {
      const startMs = submittedAtBySubId.get(a.submissionId) ?? burstStartMs;
      judgeLatenciesMs.push(Math.max(0, rec.observedAtMs - startMs));
    }
  }

  const judgeLatencyP50Ms = computePercentile(judgeLatenciesMs, 50);
  const judgeLatencyP95Ms = computePercentile(judgeLatenciesMs, 95);

  // 6. Wait for Checker/Model findings to settle (bounded by checkerWaitMs & remaining timeout)
  const checkerDeadlineMs = Math.min(deadlineMs, performance.now() + checkerWaitMs);
  let reachedModelSubIds = new Set();
  let unsureCount = 0;
  let costCapHit = false;
  let modelCostUsd = 0;
  let labMaxCostUsd = Number(options.labMaxCostUsd ?? 0.25);
  let stablePolls = 0;
  let prevModelCount = -1;

  while (performance.now() < checkerDeadlineMs && acceptedVerdictCount > 0) {
    const [queueRes, labRes] = await Promise.all([
      jsonFetch(
        `${apiBase}/api/v1/labs/${labId}/review-queue`,
        { method: "GET", headers: { Authorization: `Bearer ${taToken}` } },
        fetchFn,
      ),
      jsonFetch(
        `${apiBase}/api/v1/labs/${labId}`,
        { method: "GET", headers: { Authorization: `Bearer ${taToken}` } },
        fetchFn,
      ),
    ]);

    if (labRes.ok && labRes.body?.lab) {
      modelCostUsd = Number(labRes.body.lab.spentCostUsd ?? 0);
      labMaxCostUsd = Number(labRes.body.lab.maxCostUsd ?? labMaxCostUsd);
    }

    if (queueRes.ok && Array.isArray(queueRes.body?.items)) {
      const llmSubs = new Set();
      let unsures = 0;
      let capFlag = false;
      for (const item of queueRes.body.items) {
        if (item.source === "LLM") {
          llmSubs.add(item.submissionId);
        }
        if (item.verdict === "unsure") {
          unsures++;
          if (item.unsureReason === "COST_BUDGET_EXCEEDED") capFlag = true;
        }
      }
      reachedModelSubIds = llmSubs;
      unsureCount = unsures;
      costCapHit = capFlag || (labMaxCostUsd > 0 && modelCostUsd >= labMaxCostUsd);

      if (reachedModelSubIds.size >= acceptedVerdictCount) {
        break;
      }
      if (reachedModelSubIds.size === prevModelCount && reachedModelSubIds.size > 0) {
        stablePolls++;
        if (stablePolls >= 4) break;
      } else {
        stablePolls = 0;
        prevModelCount = reachedModelSubIds.size;
      }
    }

    await sleepFn(Math.min(2000, pollIntervalMs));
  }

  const totalDrainMs = Number((performance.now() - burstStartMs).toFixed(2));
  const fiveXxCount = Object.entries(failedByStatus)
    .filter(([status]) => /^5\d\d$/.test(status))
    .reduce((sum, [, cnt]) => sum + cnt, 0);

  const report = {
    startedAt: startedAtIso,
    finishedAt: new Date().toISOString(),
    baseUrl: apiBase,
    labId,
    version: versionInfo,
    studentCount,
    burstDurationMs,
    burstWithin10s: burstDurationMs <= 10_000,
    accepted: acceptedSubmissions.length,
    reachedFinalJudge: terminalObservedAt.size,
    failedTotal: failedSubmissions.length,
    failedByStatus,
    fiveXxCount,
    retried429Count,
    createdTwice,
    verdictBreakdown,
    judgeLatencyP50Ms,
    judgeLatencyP95Ms,
    judgeDrainMs,
    totalDrainMs,
    reachedModel: reachedModelSubIds.size,
    unsureFindings: unsureCount,
    modelCostUsd: Number(modelCostUsd.toFixed(6)),
    labMaxCostUsd,
    costCapHit,
  };

  if (!options.quiet) {
    console.log("\n================ LEETKOB PA#5 LOAD TEST SUMMARY ================");
    console.log(`Run UTC Time:                ${report.startedAt} -> ${report.finishedAt}`);
    console.log(
      `Target URL / Commit:         ${report.baseUrl} (${report.version?.commit ?? "unknown"})`,
    );
    console.log(`Lab ID:                      ${report.labId}`);
    console.log(
      `Burst Send Time (80 reqs):   ${(report.burstDurationMs / 1000).toFixed(2)}s (<=10s: ${report.burstWithin10s})`,
    );
    console.log(`1. Submissions Accepted:     ${report.accepted} / ${report.studentCount}`);
    console.log(
      `2. Reached Final Judge:      ${report.reachedFinalJudge} / ${report.accepted} (${JSON.stringify(report.verdictBreakdown)})`,
    );
    console.log(
      `3. Failed (by status):       ${report.failedTotal} (${JSON.stringify(report.failedByStatus)}; retried 429: ${report.retried429Count})`,
    );
    console.log(`4. Created Twice (Dupes):    ${report.createdTwice}`);
    console.log(
      `5. Submit -> Judge p50/p95:  p50=${(report.judgeLatencyP50Ms / 1000).toFixed(2)}s | p95=${(report.judgeLatencyP95Ms / 1000).toFixed(2)}s`,
    );
    console.log(
      `6. Queue Drain Time (Judge): ${(report.judgeDrainMs / 1000).toFixed(2)}s (total w/ checker: ${(report.totalDrainMs / 1000).toFixed(2)}s)`,
    );
    console.log(
      `7. Reached Model (LLM):      ${report.reachedModel} submissions (unsure findings: ${report.unsureFindings})`,
    );
    console.log(
      `8. Model Calls Cost:         $${report.modelCostUsd.toFixed(6)} USD (lab cap: $${report.labMaxCostUsd.toFixed(2)}, capHit: ${report.costCapHit})`,
    );
    console.log("================================================================");
    console.log(JSON.stringify(report, null, 2));
  }

  return report;
}

async function main() {
  const taPassword = process.env.TA_PASSWORD ?? process.env.MARKING_SEED_PASSWORD ?? "";
  const studentPassword =
    process.env.STUDENT_PASSWORD ?? process.env.MARKING_SEED_PASSWORD ?? taPassword;

  if (!taPassword) {
    console.error("[load] ERROR: TA_PASSWORD (or MARKING_SEED_PASSWORD) is required.");
    process.exit(1);
  }

  const report = await runLoadTest({
    baseUrl: process.env.BASE_URL ?? "",
    taEmail: process.env.TA_EMAIL ?? "ta-load@leetkob.test",
    taPassword,
    studentPassword,
    labId: process.env.LAB_ID,
    loadClassId: process.env.LOAD_CLASS_ID,
    studentCount: Number(process.env.STUDENT_COUNT ?? 80),
    studentEmailPrefix: process.env.STUDENT_EMAIL_PREFIX ?? "loadstudent",
    studentEmailDomain: process.env.STUDENT_EMAIL_DOMAIN ?? "leetkob.test",
    labMaxCostUsd: Number(process.env.LOAD_LAB_MAX_COST_USD ?? 0.25),
    timeoutSeconds: Number(process.env.TIMEOUT_SECONDS ?? 840),
    checkerWaitSeconds: Number(process.env.CHECKER_WAIT_SECONDS ?? 90),
  });

  const ok =
    report.accepted === report.studentCount &&
    report.reachedFinalJudge === report.studentCount &&
    report.createdTwice === 0 &&
    report.fiveXxCount === 0;

  if (!ok) {
    console.error(
      `[load] FAIL: expected ${report.studentCount}/${report.studentCount} judged with 0 duplicates and 0 5xx.`,
    );
    process.exit(1);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => {
    console.error("[load] Fatal error:", err instanceof Error ? err.message : String(err));
    process.exit(1);
  });
}
