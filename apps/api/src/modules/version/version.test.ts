import { describe, expect, it } from "vitest";
import { VersionResponseSchema } from "@leetkob/contracts";
import { buildApp } from "../../app.js";

describe("PA5-T10 — Release Version Endpoints (/api/v1/version & /version)", () => {
  it("returns exact commit, shortCommit, tag, and builtAt with Cache-Control: no-store", async () => {
    const prevCommit = process.env.GIT_COMMIT;
    const prevTag = process.env.GIT_TAG;
    const prevBuiltAt = process.env.BUILD_TIME;

    process.env.GIT_COMMIT = "e57674f2ec8ded71f6a98f58e455e0cc6e22e603";
    process.env.GIT_TAG = "pa5";
    process.env.BUILD_TIME = "2026-12-22T07:00:00Z";

    try {
      const app = await buildApp();
      const resV1 = await app.inject({ method: "GET", url: "/api/v1/version" });
      expect(resV1.statusCode).toBe(200);
      expect(resV1.headers["cache-control"]).toContain("no-store");

      const parsedV1 = VersionResponseSchema.parse(resV1.json());
      expect(parsedV1).toEqual({
        service: "leetkob-api",
        commit: "e57674f2ec8ded71f6a98f58e455e0cc6e22e603",
        shortCommit: "e57674f",
        tag: "pa5",
        builtAt: "2026-12-22T07:00:00Z",
      });

      const resAlias = await app.inject({ method: "GET", url: "/version" });
      expect(resAlias.statusCode).toBe(200);
      expect(resAlias.headers["cache-control"]).toContain("no-store");
      expect(resAlias.json()).toEqual(parsedV1);

      await app.close();
    } finally {
      if (prevCommit === undefined) delete process.env.GIT_COMMIT;
      else process.env.GIT_COMMIT = prevCommit;
      if (prevTag === undefined) delete process.env.GIT_TAG;
      else process.env.GIT_TAG = prevTag;
      if (prevBuiltAt === undefined) delete process.env.BUILD_TIME;
      else process.env.BUILD_TIME = prevBuiltAt;
    }
  });

  it("falls back cleanly to dev/local when GIT_COMMIT env vars are absent", async () => {
    const prevCommit = process.env.GIT_COMMIT;
    const prevTag = process.env.GIT_TAG;
    const prevBuiltAt = process.env.BUILD_TIME;

    delete process.env.GIT_COMMIT;
    delete process.env.GIT_TAG;
    delete process.env.BUILD_TIME;

    try {
      const fixedNow = new Date("2026-12-22T07:15:00.000Z");
      const app = await buildApp({ clock: () => fixedNow });
      const res = await app.inject({ method: "GET", url: "/api/v1/version" });
      expect(res.statusCode).toBe(200);

      const body = VersionResponseSchema.parse(res.json());
      expect(body.service).toBe("leetkob-api");
      expect(body.commit).toBe("dev");
      expect(body.shortCommit).toBe("local");
      expect(body.tag).toBe("dev");
      expect(body.builtAt).toBe("2026-12-22T07:15:00.000Z");

      await app.close();
    } finally {
      if (prevCommit !== undefined) process.env.GIT_COMMIT = prevCommit;
      if (prevTag !== undefined) process.env.GIT_TAG = prevTag;
      if (prevBuiltAt !== undefined) process.env.BUILD_TIME = prevBuiltAt;
    }
  });
});
