#!/usr/bin/env node
// LeeTKOB PA#5 load test: N distinct student accounts each submit once to the same lab.
// Zero dependencies (Node >= 22, built-in fetch). JSON report -> stdout, progress and table -> stderr.
// Inputs (env or --kebab-case flags): see load/README.md.
import { randomUUID } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

export const DEFAULT_SOURCE = `#include <iostream>
int main() {
  long long first_number = 0, second_number = 0;
  std::cin >> first_number >> second_number;
  std::cout << first_number + second_number << "\\n";
  return 0;
}
`;

const TERMINAL_FREE = new Set(["PENDING", "RUNNING"]);
// Findings whose unsureReason is one of these never got an answer from the model (PROVIDER_ERROR = checker crash).
const NOT_CALLED_REASONS = new Set(["MODEL_OFF", "COST_BUDGET_EXCEEDED", "PROVIDER_ERROR"]);
// After TIMEOUT_SECONDS no new work starts; only the final report reads may use this extra time.
export const REPORT_GRACE_MS = 45_000;
// Pass criteria: all N sent within 10 s (rubric).
export const MAX_SEND_SPREAD_MS = 10_000;
const sleep = (ms) => new Promise((r) => setTimeout(r, Math.max(0, ms)));

// ---------- pure helpers (unit tested) ----------

/** Nearest-rank percentile (p in 0..100). Returns null for an empty sample. */
export function percentile(values, p) {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const rank = Math.max(1, Math.ceil((p / 100) * sorted.length));
  return sorted[Math.min(rank, sorted.length) - 1];
}

export function latencyStats(values) {
  const v = values.filter((x) => Number.isFinite(x));
  return {
    n: v.length,
    p50_ms: percentile(v, 50),
    p95_ms: percentile(v, 95),
    max_ms: v.length ? Math.max(...v) : null,
  };
}

/** `%02d` / `%d` / `%03d` style pattern -> email. */
export function formatEmail(pattern, index) {
  if (!/%0?\d*d/.test(pattern))
    throw new Error(`STUDENT_EMAIL_PATTERN needs a %d placeholder: ${pattern}`);
  return pattern.replace(/%(0?)(\d*)d/, (_m, zero, width) =>
    String(index)
      .padStart(Number(width || 0), zero ? "0" : " ")
      .trim(),
  );
}

/** Delay for the next attempt: Retry-After (seconds or HTTP date) wins, else exponential backoff with jitter. */
export function backoffDelayMs(attempt, retryAfter, now = Date.now(), rand = Math.random) {
  if (retryAfter) {
    const secs = Number(retryAfter);
    if (Number.isFinite(secs)) return Math.min(secs * 1000, 60_000);
    const at = Date.parse(retryAfter);
    if (Number.isFinite(at)) return Math.min(Math.max(0, at - now), 60_000);
  }
  return Math.min(8_000, 400 * 2 ** attempt) * (0.5 + rand() * 0.5);
}

export function parseConfig(env = process.env, argv = process.argv.slice(2)) {
  const merged = { ...env };
  for (const arg of argv) {
    const m = /^--([a-z0-9-]+)=(.*)$/.exec(arg);
    if (m) merged[m[1].toUpperCase().replaceAll("-", "_")] = m[2];
  }
  const num = (key, dflt) => {
    const raw = merged[key];
    if (raw === undefined || raw === "") return dflt;
    const n = Number(raw);
    if (!Number.isFinite(n) || n <= 0) throw new Error(`${key} must be a positive number`);
    return n;
  };
  const str = (key, dflt = "") => (merged[key] ?? "").trim() || dflt;
  const baseUrl = str("BASE_URL").replace(/\/+$/, "");
  if (!baseUrl) throw new Error("BASE_URL is required");
  if (!/^https?:\/\//.test(baseUrl))
    throw new Error("BASE_URL must start with http:// or https://");
  const studentPassword = merged.STUDENT_PASSWORD ?? "";
  if (!studentPassword) throw new Error("STUDENT_PASSWORD is required");
  const labId = str("LAB_ID");
  const taEmail = str("TA_EMAIL");
  const taPassword = merged.TA_PASSWORD ?? "";
  if (!labId && !(taEmail && taPassword)) {
    throw new Error("Provide LAB_ID, or TA_EMAIL and TA_PASSWORD so a fresh lab can be created");
  }
  return {
    baseUrl,
    studentEmailPattern: str("STUDENT_EMAIL_PATTERN", "loadstudent%02d@leetkob.test"),
    studentPassword,
    studentCount: Math.floor(num("STUDENT_COUNT", 80)),
    labId,
    taEmail,
    taPassword,
    classCode: str("CLASS_CODE", "CS101-LOAD"),
    source: str("SOURCE"),
    timeoutSeconds: num("TIMEOUT_SECONDS", 780),
    labWindowSeconds: num("LAB_WINDOW_SECONDS", 240),
    maxCostUsd: num("LAB_MAX_COST_USD", 1),
    loginConcurrency: Math.floor(num("LOGIN_CONCURRENCY", 8)),
    pollIntervalMs: num("POLL_INTERVAL_MS", 1500),
    checkerPollMs: num("CHECKER_POLL_MS", 3000),
    checkerIdleSeconds: num("CHECKER_IDLE_SECONDS", 120),
    reportFile: str("REPORT_FILE"),
  };
}

export function resolveSource(spec) {
  if (!spec) return DEFAULT_SOURCE;
  if (spec.includes("\n") || spec.includes("#include")) return spec;
  return readFileSync(spec, "utf8");
}

/** Pure: per-student duplicate detection from the server's own list (ids that existed before the run are ignored). */
export function detectDuplicates(perStudent) {
  const students = [];
  let extra = 0;
  let acknowledgedMissing = 0;
  let unverified = 0;
  for (const s of perStudent) {
    if (s.listedIds === null || s.listedIds === undefined) {
      unverified += 1; // the server's list could not be read: nothing can be concluded for this student
      continue;
    }
    const created = s.listedIds.filter((id) => !s.preexistingIds.has(id));
    if (created.length > 1) {
      students.push({ email: s.email, submissionIds: created });
      extra += created.length - 1;
    }
    if (s.ackIds.some((id) => !s.listedIds.includes(id))) acknowledgedMissing += 1;
  }
  return {
    duplicate_submissions: extra,
    students,
    acknowledged_but_not_listed: acknowledgedMissing,
    unverified_students: unverified,
    check_complete: unverified === 0,
  };
}

/** Pure: max(firstSendAt) - min(firstSendAt) over the students that sent, null when nobody sent. */
export function sendSpreadMs(firstSendTimes) {
  const t = firstSendTimes.filter((x) => Number.isFinite(x));
  return t.length ? Math.max(...t) - Math.min(...t) : null;
}

/** Pure: every reason `pass` is false (empty array = pass). */
export function computeFailReasons({
  errors,
  interrupted,
  requested,
  reached,
  duplicates,
  serverErrors,
  spreadMs,
}) {
  const why = errors.map((e) => `error: ${e}`);
  if (interrupted) why.push("run was interrupted before it finished");
  if (reached !== requested) why.push(`only ${reached}/${requested} reached a final judge result`);
  if (duplicates.duplicate_submissions > 0)
    why.push(`${duplicates.duplicate_submissions} submission(s) created twice`);
  if (duplicates.acknowledged_but_not_listed > 0)
    why.push(
      `${duplicates.acknowledged_but_not_listed} acknowledged submission(s) missing from the server's list`,
    );
  if (!duplicates.check_complete)
    why.push(
      `duplicate check incomplete (${duplicates.unverified_students} student list(s) unread or check not run)`,
    );
  if (serverErrors.total > 0)
    why.push(
      `${serverErrors.total} 5xx response(s) seen (${JSON.stringify(serverErrors.by_status)}), retried or not`,
    );
  if (spreadMs !== null && spreadMs > MAX_SEND_SPREAD_MS)
    why.push(`send spread ${spreadMs} ms exceeds ${MAX_SEND_SPREAD_MS} ms`);
  return why;
}

/** Pure: how many submissions reached the LLM, from review-queue items. */
export function summariseFindings(items) {
  const bySub = new Map();
  for (const it of items) {
    const e = bySub.get(it.submissionId) ?? {
      llmCalled: false,
      llm: false,
      providerError: false,
    };
    if (it.source === "LLM") {
      e.llm = true;
      if (it.unsureReason === "PROVIDER_ERROR") e.providerError = true;
      if (!it.unsureReason || !NOT_CALLED_REASONS.has(it.unsureReason)) e.llmCalled = true;
    }
    bySub.set(it.submissionId, e);
  }
  const unsure = {};
  for (const it of items) {
    if (it.source === "LLM" && it.unsureReason)
      unsure[it.unsureReason] = (unsure[it.unsureReason] ?? 0) + 1;
  }
  return {
    submissionsWithFindings: bySub.size,
    reachedModel: [...bySub.values()].filter((e) => e.llmCalled).length,
    providerError: [...bySub.values()].filter((e) => e.providerError).length,
    llmFindingsByUnsureReason: unsure,
    models: [...new Set(items.filter((i) => i.source === "LLM" && i.model).map((i) => i.model))],
  };
}

// ---------- HTTP ----------

export function createHttp({
  baseUrl,
  deadline,
  fetchImpl = globalThis.fetch,
  onRetry = () => {},
  onServerError = () => {},
  sleepFn = sleep,
  signal,
}) {
  const state = { serverOffsetMs: null };
  /**
   * Retries 429 / 502 / 503 / 504 / network errors with the SAME request (callers pass an Idempotency-Key for
   * non-idempotent POSTs). Returns { status, body, headers, attempts } or { status: "network", error }.
   */
  async function request(
    method,
    path,
    {
      token,
      body,
      headers = {},
      retry = true,
      maxAttempts = 12,
      phase = "other",
      deadline: until = deadline,
    } = {},
  ) {
    // Every wait is clamped to the time left, and nothing new starts after `until` or an interrupt.
    const nap = (ms) => sleepFn(Math.min(ms, Math.max(0, until - Date.now())));
    for (let attempt = 0; ; attempt++) {
      if (Date.now() >= until || signal?.aborted)
        return {
          status: "network",
          error: signal?.aborted ? "interrupted" : "deadline reached",
          attempts: attempt,
        };
      let res;
      try {
        res = await fetchImpl(baseUrl + path, {
          method,
          headers: {
            ...(body !== undefined ? { "content-type": "application/json" } : {}),
            ...(token ? { authorization: `Bearer ${token}` } : {}),
            ...headers,
          },
          body: body !== undefined ? JSON.stringify(body) : undefined,
          signal: AbortSignal.any([
            AbortSignal.timeout(Math.max(1000, Math.min(30_000, until - Date.now()))),
            ...(signal ? [signal] : []),
          ]),
        });
      } catch (err) {
        const retriable = retry && attempt + 1 < maxAttempts && Date.now() < until;
        if (!retriable)
          return { status: "network", error: String(err?.message ?? err), attempts: attempt + 1 };
        onRetry("network");
        await nap(backoffDelayMs(attempt, null));
        continue;
      }
      const dateHeader = res.headers.get("date");
      if (dateHeader && state.serverOffsetMs === null)
        state.serverOffsetMs = Date.parse(dateHeader) - Date.now();
      if (res.status >= 500) onServerError(res.status, phase);
      const transient =
        res.status === 429 || res.status === 502 || res.status === 503 || res.status === 504;
      if (transient && retry && attempt + 1 < maxAttempts && Date.now() < until) {
        await res.arrayBuffer().catch(() => {});
        onRetry(res.status);
        await nap(backoffDelayMs(attempt, res.headers.get("retry-after")));
        continue;
      }
      const text = await res.text().catch(() => "");
      let parsed = null;
      try {
        parsed = text ? JSON.parse(text) : null;
      } catch {
        parsed = null;
      }
      return { status: res.status, body: parsed, headers: res.headers, attempts: attempt + 1 };
    }
  }
  return { request, state };
}

async function mapLimit(items, limit, fn) {
  const out = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await fn(items[i], i);
      }
    }),
  );
  return out;
}

const bump = (obj, key) => {
  obj[key] = (obj[key] ?? 0) + 1;
};
const round = (n, d = 1) => (n === null || n === undefined ? null : Number(n.toFixed(d)));

// ---------- the run ----------

export async function run(
  config,
  { log = (m) => process.stderr.write(`${m}\n`), fetchImpl, sleepFn, signal } = {},
) {
  const startedAt = new Date();
  const deadline = Date.now() + config.timeoutSeconds * 1000;
  const reportDeadline = deadline + REPORT_GRACE_MS; // only final report reads may run past `deadline`
  const stop = () => Date.now() >= deadline || signal?.aborted === true;
  const aborted = new Promise((resolve) => {
    if (signal?.aborted) resolve();
    else signal?.addEventListener("abort", resolve, { once: true });
  });
  /** Idle wait that never outlives the deadline and wakes up on an interrupt. */
  const idle = (ms) => Promise.race([sleep(Math.min(ms, deadline - Date.now())), aborted]);
  const retries = {};
  const serverErrors = { total: 0, by_status: {}, by_phase: {} };
  const pollErrors = { total: 0, by_status: {} };
  const errors = [];
  const warnings = [];
  const http = createHttp({
    baseUrl: config.baseUrl,
    deadline,
    fetchImpl,
    sleepFn,
    signal,
    onRetry: (s) => bump(retries, String(s)),
    onServerError: (status, phase) => {
      serverErrors.total += 1;
      bump(serverErrors.by_status, String(status));
      bump(serverErrors.by_phase, phase);
    },
  });
  const source = resolveSource(config.source);
  const noDup = {
    duplicate_submissions: 0,
    students: [],
    acknowledged_but_not_listed: 0,
    unverified_students: 0,
    check_complete: false, // stays false until the post-run duplicate check really ran
  };
  let loggedIn = [];
  let accepted = [];
  let finals = [];
  let dup = noDup;
  let model = { available: false, reason: "not reached" };
  let checkerDrainMs = null;
  let labId = config.labId;
  let createdLab = false;
  const labPath = (id) => `/api/v1/labs/${id}`;

  // 1. Teacher side: login, create or inspect the lab.
  let taToken = null;
  let taClasses = [];
  if (config.taEmail && config.taPassword) {
    const r = await http.request("POST", "/api/v1/auth/login", {
      body: { email: config.taEmail, password: config.taPassword },
      phase: "login",
    });
    if (r.status === 200 && r.body?.accessToken) {
      taToken = r.body.accessToken;
      taClasses = r.body.user?.classes ?? [];
    } else {
      errors.push(`TA login failed: ${r.status}`);
    }
  }

  // 2. Log in all students first (paced by concurrency, 429 honours Retry-After).
  log(`Logging in ${config.studentCount} students...`);
  const students = Array.from({ length: config.studentCount }, (_, i) => ({
    index: i + 1,
    email: formatEmail(config.studentEmailPattern, i + 1),
    token: null,
    ackIds: [],
    failure: null,
    firstSendAt: null,
    ackAt: null,
    resultAt: null,
    verdict: null,
    judgedAtServer: null,
    receivedAtServer: null,
  }));
  await mapLimit(students, config.loginConcurrency, async (s) => {
    const r = await http.request("POST", "/api/v1/auth/login", {
      body: { email: s.email, password: config.studentPassword },
      phase: "login",
    });
    if (r.status === 200 && r.body?.accessToken) s.token = r.body.accessToken;
    else s.failure = `login:${r.status}`;
  });
  loggedIn = students.filter((s) => s.token);
  log(`Logged in ${loggedIn.length}/${students.length}`);

  // 3. Lab (created after logins so its deadline window starts now; server clock from the Date header).
  let lab = null;
  if (!labId && taToken) {
    const cls =
      taClasses.find((c) => c.code === config.classCode && c.role === "TA") ??
      taClasses.find((c) => c.code === config.classCode);
    if (!cls) {
      errors.push(`TA is not a member of class ${config.classCode}`);
    } else {
      const serverNow = Date.now() + (http.state.serverOffsetMs ?? 0);
      const r = await http.request("POST", "/api/v1/labs", {
        token: taToken,
        phase: "lab",
        body: {
          classId: cls.id,
          title: `PA5 load test ${startedAt.toISOString()}`,
          statementMd: "Read two integers from standard input and print their sum.",
          dueAt: new Date(serverNow + config.labWindowSeconds * 1000).toISOString(),
          maxCostUsd: config.maxCostUsd,
          testCases: [
            { input: "3 4\n", expectedOutput: "7\n", isSample: true },
            { input: "10 20\n", expectedOutput: "30\n", isSample: false },
            { input: "-5 5\n", expectedOutput: "0\n", isSample: false },
          ],
          constraints: [
            { code: "C1", description: "Do not use `goto`.", deduction: 1, type: "FORBIDDEN_LIST" },
            {
              code: "C2",
              description: "Variables must have descriptive names, not single letters.",
              deduction: 1,
              type: "SEMANTIC",
            },
          ],
        },
      });
      if (r.status === 201 && r.body?.lab?.id) {
        lab = r.body.lab;
        labId = lab.id;
        createdLab = true;
        log(`Created lab ${labId} (due in ${config.labWindowSeconds}s)`);
      } else {
        errors.push(`Lab creation failed: ${r.status} ${r.body?.detail ?? r.error ?? ""}`);
      }
    }
  }
  if (!labId) {
    errors.push("No lab to submit to");
    return finish();
  }
  if (!lab && taToken) {
    const r = await http.request("GET", labPath(labId), { token: taToken, phase: "lab" });
    if (r.status === 200) lab = r.body?.lab ?? null;
  }
  const hasConstraints = (lab?.constraints?.length ?? 0) > 0;
  const spentBefore = lab?.spentCostUsd ?? null;
  if (!taToken)
    warnings.push(
      "No TA credentials: model usage and cost cannot be read (review queue and lab spend are TA only)",
    );

  // Snapshot what each student already has in this lab so only this run's submissions count.
  await mapLimit(loggedIn, 16, async (s) => {
    const r = await http.request("GET", `${labPath(labId)}/submissions`, {
      token: s.token,
      phase: "snapshot",
    });
    s.preexistingIds = new Set(
      r.status === 200 ? (r.body?.submissions ?? []).map((x) => x.submissionId) : [],
    );
    if (r.status !== 200) warnings.push(`pre-run list for ${s.email} returned ${r.status}`);
  });

  // 4. The burst: every student fires once, all at the same moment, each with its own Idempotency-Key.
  log(`Firing ${loggedIn.length} submissions...`);
  const burstStart = Date.now();
  await Promise.all(
    loggedIn.map(async (s) => {
      const key = randomUUID();
      s.firstSendAt = Date.now();
      const r = await http.request("POST", `${labPath(labId)}/submissions`, {
        token: s.token,
        phase: "submit",
        headers: { "idempotency-key": key },
        body: { sourceCode: `${source}// student ${s.index}\n`, language: "cpp17" },
      });
      s.ackAt = Date.now();
      s.attempts = r.attempts;
      if (r.status === 200 || r.status === 201) {
        if (r.body?.submissionId) {
          s.ackIds.push(r.body.submissionId);
          s.idempotentReplay = r.body.idempotentReplay === true;
          s.receivedAtServer = r.body.receivedAt ?? null;
        } else {
          s.failure = `${r.status}:no-submission-id`;
        }
      } else {
        s.failure = String(r.status);
        if (r.body?.code) s.failure += `:${r.body.code}`;
      }
    }),
  );
  const burstEnd = Date.now();
  accepted = loggedIn.filter((s) => s.ackIds.length > 0);
  log(`Accepted ${accepted.length}/${loggedIn.length} in ${burstEnd - burstStart} ms`);

  // 5. Poll each accepted submission until a final judge verdict. A failed poll is transient: keep polling
  // with backoff until the deadline (it is counted in `poll_errors`, never ends the wait).
  await Promise.all(
    accepted.map(async (s) => {
      const id = s.ackIds[0];
      let consecutiveErrors = 0;
      while (!stop()) {
        const r = await http.request("GET", `/api/v1/submissions/${id}`, {
          token: s.token,
          phase: "poll",
        });
        if (r.status === 200 && r.body && !TERMINAL_FREE.has(r.body.status)) {
          s.resultAt = Date.now();
          s.verdict = r.body.status;
          s.judgedAtServer = r.body.judgedAt ?? null;
          s.receivedAtServer = r.body.receivedAt ?? s.receivedAtServer;
          return;
        }
        if (r.status === 200) {
          consecutiveErrors = 0;
        } else {
          consecutiveErrors += 1;
          pollErrors.total += 1;
          bump(pollErrors.by_status, String(r.status));
        }
        await idle(
          consecutiveErrors > 0
            ? backoffDelayMs(consecutiveErrors - 1, r.headers?.get("retry-after"))
            : config.pollIntervalMs * (0.8 + Math.random() * 0.4),
        );
      }
    }),
  );
  finals = accepted.filter((s) => s.resultAt);
  log(`Final judge result for ${finals.length}/${accepted.length}`);

  // 6. Duplicate check from the server's own list (may use the report grace time after the deadline).
  // An interrupt skips it: the run is already failed and the partial report must go out at once.
  if (!signal?.aborted) {
    await mapLimit(loggedIn, 16, async (s) => {
      const r = await http.request("GET", `${labPath(labId)}/submissions`, {
        token: s.token,
        phase: "duplicate_check",
        deadline: reportDeadline,
      });
      s.listedIds =
        r.status === 200 ? (r.body?.submissions ?? []).map((x) => x.submissionId) : null;
      if (s.listedIds === null)
        warnings.push(
          `post-run list for ${s.email} returned ${r.status}; duplicate check incomplete`,
        );
    });
    dup = detectDuplicates(
      loggedIn.map((s) => ({
        email: s.email,
        ackIds: s.ackIds,
        preexistingIds: s.preexistingIds,
        listedIds: s.listedIds ?? null,
      })),
    );
  }

  // 7. Checker / model phase (TA review queue + lab spend).
  if (signal?.aborted) {
    model = { available: false, reason: "interrupted" };
  } else if (!hasConstraints) {
    model = {
      available: false,
      reason: lab ? "lab has no constraints" : "lab not readable without TA credentials",
    };
  } else if (taToken) {
    const expected = finals.filter((s) => s.verdict === "AC").length;
    let best = {
      submissionsWithFindings: 0,
      reachedModel: 0,
      providerError: 0,
      llmFindingsByUnsureReason: {},
      models: [],
    };
    let lastGrowth = Date.now();
    while (!stop()) {
      const r = await http.request("GET", `${labPath(labId)}/review-queue`, {
        token: taToken,
        phase: "checker",
      });
      if (r.status === 200) {
        const sum = summariseFindings(r.body?.items ?? []);
        if (sum.submissionsWithFindings > best.submissionsWithFindings) {
          lastGrowth = Date.now();
          checkerDrainMs = Date.now() - Math.min(...loggedIn.map((s) => s.firstSendAt));
        }
        best = sum;
      } else {
        warnings.push(`review-queue returned ${r.status}`);
      }
      if (best.submissionsWithFindings >= expected) break;
      if (Date.now() - lastGrowth > config.checkerIdleSeconds * 1000) {
        warnings.push(
          `checker idle for ${config.checkerIdleSeconds}s with ${best.submissionsWithFindings}/${expected} AC submissions checked`,
        );
        break;
      }
      await idle(config.checkerPollMs);
    }
    const after = await http.request("GET", labPath(labId), {
      token: taToken,
      phase: "checker",
      deadline: reportDeadline,
    });
    const spentAfter = after.status === 200 ? (after.body?.lab?.spentCostUsd ?? null) : null;
    const cost =
      spentBefore !== null && spentAfter !== null
        ? Number((spentAfter - spentBefore).toFixed(6))
        : null;
    model = {
      available: true,
      accepted_students_ac: expected,
      submissions_with_findings: best.submissionsWithFindings,
      submissions_reached_model: best.reachedModel,
      submissions_provider_error: best.providerError,
      llm_findings_by_unsure_reason: best.llmFindingsByUnsureReason,
      models: best.models,
      cost_usd: cost,
      cost_usd_per_model_submission:
        cost !== null && best.reachedModel > 0
          ? Number((cost / best.reachedModel).toFixed(6))
          : null,
      lab_spent_usd_before: spentBefore,
      lab_spent_usd_after: spentAfter,
      lab_max_cost_usd: after.body?.lab?.maxCostUsd ?? lab?.maxCostUsd ?? null,
      cost_source:
        "delta of lab.spentCostUsd (GET /api/v1/labs/:id as TA); the API exposes no per-submission cost",
    };
  } else {
    model = { available: false, reason: "no TA credentials" };
  }

  return finish();

  function finish() {
    const t0 = loggedIn.length ? Math.min(...loggedIn.map((s) => s.firstSendAt)) : null;
    const failed = {};
    for (const s of students) if (s.failure) bump(failed, s.failure);
    for (const s of accepted) if (!s.resultAt) bump(failed, "no_final_result_by_deadline");
    const failedTotal = Object.values(failed).reduce((a, b) => a + b, 0);
    const verdicts = {};
    for (const s of finals) bump(verdicts, s.verdict);
    const finalised = students.filter((s) => s.resultAt);
    const serverMs = finalised
      .filter((s) => s.judgedAtServer && s.receivedAtServer)
      .map((s) => Date.parse(s.judgedAtServer) - Date.parse(s.receivedAtServer));
    const duplicates = dup;
    const interrupted = signal?.aborted === true;
    const timedOut = Date.now() >= deadline;
    if (timedOut) errors.push(`timeout after ${config.timeoutSeconds}s`);
    const reached = finalised.length;
    const spreadMs = sendSpreadMs(loggedIn.map((s) => s.firstSendAt));
    const failReasons = computeFailReasons({
      errors,
      interrupted,
      requested: config.studentCount,
      reached,
      duplicates,
      serverErrors,
      spreadMs,
    });
    const pass = failReasons.length === 0;
    if (model.available && model.submissions_provider_error > 0)
      warnings.push(
        `${model.submissions_provider_error} submission(s) had a PROVIDER_ERROR finding (checker crash, model not reached)`,
      );
    const ackWindow = accepted.length
      ? Math.max(...accepted.map((s) => s.ackAt)) - (t0 ?? 0)
      : null;
    if (ackWindow !== null && ackWindow > 10_000)
      warnings.push(
        `last acknowledgement came ${ackWindow} ms after the first send (>10 s, retries)`,
      );
    const report = {
      pass,
      interrupted,
      fail_reasons: failReasons,
      run: {
        base_url: config.baseUrl,
        lab_id: labId || null,
        lab_created_by_script: createdLab,
        started_at: startedAt.toISOString(),
        finished_at: new Date().toISOString(),
        duration_seconds: round((Date.now() - startedAt.getTime()) / 1000),
        timeout_seconds: config.timeoutSeconds,
        timed_out: timedOut,
      },
      students: {
        requested: config.studentCount,
        logged_in: loggedIn.length,
        login_failed: students.length - loggedIn.length,
      },
      sent: loggedIn.length,
      accepted: accepted.length,
      idempotent_replays: accepted.filter((s) => s.idempotentReplay).length,
      retries_by_status: retries,
      failed: { total: failedTotal, by_status: failed },
      server_errors: serverErrors,
      poll_errors: pollErrors,
      send_spread_ms: spreadMs,
      duplicates,
      reached_final_result: reached,
      verdicts,
      send_window_ms: {
        first_send_to_last_ack: ackWindow,
      },
      submit_to_result: {
        client_observed: latencyStats(finalised.map((s) => s.resultAt - s.firstSendAt)),
        server_side_received_to_judged: latencyStats(serverMs),
      },
      queue_drain_ms: {
        judge:
          finalised.length && t0 !== null
            ? Math.max(...finalised.map((s) => s.resultAt)) - t0
            : null,
        checker: checkerDrainMs,
      },
      model,
      errors,
      warnings,
    };
    return report;
  }
}

export function renderTable(r) {
  const s = (v) => (v === null || v === undefined ? "n/a" : String(v));
  const lat = r.submit_to_result.client_observed;
  const rows = [
    ["Result", r.pass ? "PASS" : "FAIL"],
    ["Students logged in", `${r.students.logged_in}/${r.students.requested}`],
    ["Sent", r.sent],
    ["Accepted (2xx + id)", r.accepted],
    ["Failed", `${r.failed.total} ${JSON.stringify(r.failed.by_status)}`],
    ["Created twice (duplicates)", r.duplicates.duplicate_submissions],
    ["Reached final judge result", `${r.reached_final_result}/${r.students.requested}`],
    ["Verdicts", JSON.stringify(r.verdicts)],
    ["Submit->result p50 (ms)", s(lat.p50_ms)],
    ["Submit->result p95 (ms)", s(lat.p95_ms)],
    ["Submit->result max (ms)", s(lat.max_ms)],
    ["Queue drain, judge (ms)", s(r.queue_drain_ms.judge)],
    ["Queue drain, checker (ms)", s(r.queue_drain_ms.checker)],
    [
      "Reached the model",
      r.model.available ? r.model.submissions_reached_model : `n/a (${r.model.reason})`,
    ],
    ["Model cost (USD)", r.model.available ? s(r.model.cost_usd) : "n/a"],
    ["Retries by status", JSON.stringify(r.retries_by_status)],
    ["5xx seen", `${r.server_errors.total} ${JSON.stringify(r.server_errors.by_status)}`],
    ["Transient poll errors", r.poll_errors.total],
    ["Send spread (ms)", s(r.send_spread_ms)],
  ];
  const w = Math.max(...rows.map((x) => x[0].length));
  const out = rows.map(([k, v]) => `${k.padEnd(w)}  ${v}`);
  for (const e of r.fail_reasons ?? []) out.push(`FAIL: ${e}`);
  for (const e of r.errors) out.push(`ERROR: ${e}`);
  for (const x of r.warnings) out.push(`WARN: ${x}`);
  return out.join("\n");
}

async function main() {
  let config;
  try {
    config = parseConfig();
  } catch (err) {
    process.stderr.write(`Config error: ${err.message}\n`);
    process.exit(2);
  }
  // SIGTERM (docker stop) / SIGINT: stop issuing work, print the partial report, exit 128+signal.
  const controller = new AbortController();
  let exitCode = null;
  for (const [name, code] of [
    ["SIGTERM", 143],
    ["SIGINT", 130],
  ]) {
    process.on(name, () => {
      if (exitCode !== null) process.exit(exitCode); // second signal: leave at once
      exitCode = code;
      process.stderr.write(`${name} received: printing the partial report\n`);
      controller.abort();
    });
  }
  let report;
  try {
    report = await run(config, { signal: controller.signal });
  } catch (err) {
    report = {
      pass: false,
      interrupted: controller.signal.aborted,
      errors: [`unexpected: ${err?.stack ?? err}`],
      warnings: [],
    };
  }
  const json = JSON.stringify(report, null, 2);
  process.stdout.write(`${json}\n`);
  if (report.submit_to_result) process.stderr.write(`\n${renderTable(report)}\n`);
  if (config.reportFile) writeFileSync(config.reportFile, `${json}\n`);
  process.exit(exitCode ?? (report.pass ? 0 : 1));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
