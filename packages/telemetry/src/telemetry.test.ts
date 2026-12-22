import { afterEach, describe, expect, it } from "vitest";
import {
  contextFromTraceparent,
  createLogger,
  initTelemetry,
  installTestTelemetry,
  instruments,
  recordSpanError,
  redactString,
  redactValue,
  setSpanAttributes,
  traceparentOf,
  withSpan,
  trace,
  context,
} from "./index.js";

const FAKE_KEY = "AIzaSyD-FAKEFAKEFAKEFAKEFAKEFAKEFAKE123";
const SECRETS = [
  FAKE_KEY,
  "hunter2-pass",
  "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3OCJ9.abcdefghijk",
  "Basic dXNlcjp0b2tlbg==",
  "21127123",
  "Nguyen Van A",
  "int main() { secret_student_code(); }",
];

describe("redaction", () => {
  it("masks keys, bearer tokens, key= params, passwords, credentialed URLs and prompt blocks", () => {
    const text = [
      `GET https://generativelanguage.googleapis.com/v1beta/m:generate?key=${FAKE_KEY}`,
      `Authorization: Bearer abcdef123456.xyz`,
      `OTEL_EXPORTER_OTLP_HEADERS=Authorization=Basic dXNlcjp0b2tlbg==`,
      `password=hunter2-pass redis://user:hunter2-pass@redis:6379`,
      `<student_code>int main() { secret_student_code(); }</student_code>`,
    ].join("\n");
    const out = redactString(text);
    for (const s of [
      "hunter2-pass",
      FAKE_KEY,
      "abcdef123456",
      "dXNlcjp0b2tlbg==",
      "secret_student_code",
    ]) {
      expect(out).not.toContain(s);
    }
    expect(redactString(out)).toBe(out); // idempotent
  });

  it("masks student-id-like tokens in free text and keeps other numbers", () => {
    const out = redactString("boom 21127123 Nguyen Van A, 17012345, 2312345678, port 5432");
    expect(out).not.toContain("21127123");
    expect(out).not.toContain("17012345");
    expect(out).toContain("2312345678");
    expect(out).toContain("5432");
  });

  it("masks sensitive keys deeply and serializes errors with a redacted message", () => {
    const out = JSON.stringify(
      redactValue({
        req: { headers: { authorization: "Bearer zzzzzzzzzz" } },
        body: { sourceCode: SECRETS[6], studentId: "21127123", studentName: "Nguyen Van A" },
        err: new Error(`call failed key=${FAKE_KEY}`),
      }),
    );
    for (const s of SECRETS) expect(out).not.toContain(s);
    expect(out).not.toContain("zzzzzzzzzz");
  });
});

describe("logger", () => {
  it("writes JSON with level, ISO time, service, msg, ids and no secrets", () => {
    const lines: string[] = [];
    const log = createLogger({
      service: "leetkob-judge",
      sink: (l) => lines.push(l),
      level: "info",
    });
    log.child({ submissionId: "s-1", labId: "l-1", jobId: "j-1" }).error(
      {
        err: new Error(`boom key=${FAKE_KEY}`),
        prompt: "<student_code>x</student_code>",
        password: "hunter2-pass",
      },
      `failed with Bearer abcdef123456`,
    );
    const rec = JSON.parse(lines[0]!);
    expect(rec).toMatchObject({
      level: "error",
      service: "leetkob-judge",
      submissionId: "s-1",
      jobId: "j-1",
    });
    expect(new Date(rec.time).toISOString()).toBe(rec.time);
    expect(lines[0]).not.toMatch(/AIza|hunter2|abcdef123456|<student_code>x/);
  });
});

describe("tracing", () => {
  let tt: ReturnType<typeof installTestTelemetry>;
  afterEach(async () => tt?.shutdown());

  it("links a span across a queue message through traceparent", async () => {
    tt = installTestTelemetry();
    let tp: string | undefined;
    await withSpan("api.request", {}, async () => {
      tp = traceparentOf();
    });
    await withSpan("judge.job", { parentTraceparent: tp }, async () => {
      await withSpan("judge.compile", {}, () => undefined);
    });
    const spans = tt.spans.getFinishedSpans();
    const byName = Object.fromEntries(spans.map((s) => [s.name, s]));
    expect(byName["judge.job"]!.spanContext().traceId).toBe(
      byName["api.request"]!.spanContext().traceId,
    );
    expect(byName["judge.job"]!.parentSpanContext?.spanId).toBe(
      byName["api.request"]!.spanContext().spanId,
    );
    expect(byName["judge.compile"]!.parentSpanContext?.spanId).toBe(
      byName["judge.job"]!.spanContext().spanId,
    );
    expect(contextFromTraceparent("garbage")).toBe(contextFromTraceparent(undefined));
  });

  it("never lets secrets reach span attributes, events or status", async () => {
    tt = installTestTelemetry();
    await expect(
      withSpan(
        "x",
        { attributes: { url: `https://h/?key=${FAKE_KEY}`, sourceCode: SECRETS[6]! } },
        (span) => {
          setSpanAttributes(span, { note: "password=hunter2-pass" });
          throw new Error(`sdk said Bearer abcdef123456 key=${FAKE_KEY}`);
        },
      ),
    ).rejects.toThrow();
    const dump = JSON.stringify(
      tt.spans.getFinishedSpans().map((s) => [s.attributes, s.events, s.status]),
    );
    expect(dump).not.toMatch(/AIza|hunter2|abcdef123456|secret_student_code/);
  });

  it("records metrics in memory", async () => {
    tt = installTestTelemetry();
    instruments().findings.add(1, { verdict: "unsure" });
    const pts = await tt.collectMetrics();
    expect(pts).toContainEqual({
      name: "leetkob.findings",
      attributes: { verdict: "unsure" },
      value: 1,
    });
  });
});

describe("bootstrap", () => {
  it("is a no-op without OTEL_EXPORTER_OTLP_ENDPOINT", async () => {
    const h = initTelemetry({ defaultServiceName: "t", env: {} });
    expect(h.enabled).toBe(false);
    await h.shutdown();
    expect(trace.getActiveSpan()).toBeUndefined();
    expect(context.active()).toBeDefined();
    void recordSpanError;
  });
});
