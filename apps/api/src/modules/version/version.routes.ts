import type { FastifyInstance } from "fastify";
import type { VersionResponse } from "@leetkob/contracts";

const UNKNOWN = "unknown";

function fromEnv(name: string): string {
  const v = process.env[name]?.trim();
  return v ? v : UNKNOWN;
}

// Values are baked into the image at build time (apps/api/Dockerfile ARG -> ENV).
export function registerVersionRoutes(app: FastifyInstance): void {
  app.get("/api/v1/version", async (_req, reply): Promise<VersionResponse> => {
    reply.header("cache-control", "no-store");
    const commit = fromEnv("GIT_COMMIT");
    return {
      service: "leetkob-api",
      commit,
      shortCommit: commit === UNKNOWN ? UNKNOWN : commit.slice(0, 7),
      tag: fromEnv("GIT_TAG"),
      builtAt: fromEnv("BUILT_AT"),
    };
  });
}
