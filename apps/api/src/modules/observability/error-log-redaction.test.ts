import { spawnSync } from "node:child_process";
import Fastify from "fastify";
import { describe, expect, it } from "vitest";
import { fastifyLoggerOptions } from "@leetkob/telemetry";
import { problemErrorHandler } from "../../common/problem-error.js";

const AUDIT = new URL("../../../../../scripts/audit-log-hygiene.mjs", import.meta.url).pathname;
const FAKE_KEY = "AIzaSy" + "A".repeat(33);
const LEAKY = `Invalid invocation: key=${FAKE_KEY} Authorization: Bearer abc.def.ghi studentId "23120279"`;

function capture() {
  const lines: string[] = [];
  const app = Fastify({
    logger: {
      ...fastifyLoggerOptions("leetkob-api", {}),
      level: "info",
      stream: { write: (l: string) => void lines.push(l) },
    },
  });
  app.setErrorHandler(problemErrorHandler);
  return { app, lines };
}

describe("Error objects in log lines (PA#5 criterion 3)", () => {
  it("redacts msg and err when request.log.error(error) runs in the error handler", async () => {
    const { app, lines } = capture();
    app.get("/boom", async () => {
      throw new Error(LEAKY);
    });
    const res = await app.inject({ method: "GET", url: "/boom" });
    await app.close();
    expect(res.statusCode).toBe(500);
    const text = lines.join("");
    expect(text).toContain("[REDACTED]");
    for (const s of [FAKE_KEY, "abc.def", "23120279"]) expect(text).not.toContain(s);
    const audit = spawnSync(process.execPath, [AUDIT], { input: text, encoding: "utf8" });
    expect(audit.status).toBe(0);
  });

  it("redacts a bare Error and a { err } object logged directly", async () => {
    const { app, lines } = capture();
    app.log.error(new Error(LEAKY));
    app.log.error({ err: new Error(LEAKY) });
    app.log.error({ err: new Error(LEAKY) }, "wrapped 23120279");
    await app.close();
    expect(lines).toHaveLength(3);
    const text = lines.join("");
    for (const s of [FAKE_KEY, "abc.def", "23120279"]) expect(text).not.toContain(s);
    expect(spawnSync(process.execPath, [AUDIT], { input: text, encoding: "utf8" }).status).toBe(0);
  });
});
