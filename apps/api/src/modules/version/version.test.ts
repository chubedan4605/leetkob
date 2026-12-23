import { afterEach, describe, expect, it } from "vitest";
import { VersionResponseSchema } from "@leetkob/contracts";
import { buildApp } from "../../app.js";

const KEYS = ["GIT_COMMIT", "GIT_TAG", "BUILT_AT"] as const;
const saved = Object.fromEntries(KEYS.map((k) => [k, process.env[k]]));

afterEach(() => {
  for (const k of KEYS) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
});

describe("PA#5 Criterion 1 — GET /api/v1/version", () => {
  it("returns the baked build metadata without auth, matching VersionResponseSchema", async () => {
    process.env.GIT_COMMIT = "e57674fa5ac9d3bdb27d38b5b5cf2c6fb3b7ea11";
    process.env.GIT_TAG = "pa5";
    process.env.BUILT_AT = "2026-12-22T10:00:00Z";
    const app = await buildApp();
    const res = await app.inject({ method: "GET", url: "/api/v1/version" });
    expect(res.statusCode).toBe(200);
    expect(res.headers["cache-control"]).toBe("no-store");
    const body = VersionResponseSchema.parse(res.json());
    expect(body).toEqual({
      service: "leetkob-api",
      commit: "e57674fa5ac9d3bdb27d38b5b5cf2c6fb3b7ea11",
      shortCommit: "e57674f",
      tag: "pa5",
      builtAt: "2026-12-22T10:00:00Z",
    });
  });

  it("falls back to 'unknown' (still schema-valid) when nothing was baked in", async () => {
    for (const k of KEYS) delete process.env[k];
    const app = await buildApp();
    const res = await app.inject({ method: "GET", url: "/api/v1/version" });
    expect(res.statusCode).toBe(200);
    const body = VersionResponseSchema.parse(res.json());
    expect(body.commit).toBe("unknown");
    expect(body.shortCommit).toBe("unknown");
    expect(body.tag).toBe("unknown");
    expect(body.builtAt).toBe("unknown");
  });
});
