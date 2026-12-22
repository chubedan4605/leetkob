import Fastify from "fastify";
import { describe, expect, it } from "vitest";
import { fastifyLoggerOptions } from "@leetkob/telemetry";

describe("Fastify request log lines (PA#5 criterion 3)", () => {
  it("keep method, url, route, status and response time, and still drop secrets", async () => {
    const lines: string[] = [];
    const app = Fastify({
      logger: {
        ...fastifyLoggerOptions("leetkob-api", {}),
        level: "info",
        stream: { write: (l: string) => void lines.push(l) },
      },
    });
    app.get("/api/v1/things/:id", async () => ({ ok: true }));
    await app.inject({
      method: "GET",
      url: "/api/v1/things/42?token=sekret-token-value",
      headers: { authorization: "Bearer abcdef123456.xyz", cookie: "sid=cookie-secret" },
    });
    await app.close();

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const recs = lines.map((l) => JSON.parse(l) as Record<string, any>);
    const incoming = recs.find((r) => r.msg === "incoming request");
    const done = recs.find((r) => r.msg === "request completed");
    expect(incoming?.req ?? {}).toMatchObject({ method: "GET", route: "/api/v1/things/:id" });
    expect(String(incoming?.req?.url)).toContain("/api/v1/things/42");
    expect(done?.res?.statusCode).toBe(200);
    expect(typeof done?.responseTime).toBe("number");
    const text = lines.join("");
    for (const s of ["abcdef123456", "cookie-secret", "sekret-token-value"]) {
      expect(text).not.toContain(s);
    }
  });
});
