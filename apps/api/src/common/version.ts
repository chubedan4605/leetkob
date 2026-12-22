import { VersionResponseSchema, type VersionResponse } from "@leetkob/contracts";

/**
 * Resolves release metadata strictly from runtime/build environment variables
 * (never hardcoded in git so tagging `pa5` never changes the reported commit SHA).
 */
export function resolveVersionInfo(
  env: NodeJS.ProcessEnv = process.env,
  clock: () => Date = () => new Date(),
  overrides?: Partial<VersionResponse>,
): VersionResponse {
  const rawCommit = overrides?.commit ?? env.GIT_COMMIT?.trim();
  const commit = rawCommit && rawCommit.length > 0 ? rawCommit : "dev";

  const rawShort = overrides?.shortCommit ?? env.GIT_SHORT_COMMIT?.trim();
  const shortCommit =
    rawShort && rawShort.length > 0 ? rawShort : commit === "dev" ? "local" : commit.slice(0, 7);

  const rawTag = overrides?.tag ?? env.GIT_TAG?.trim();
  const tag = rawTag && rawTag.length > 0 ? rawTag : "dev";

  const rawBuiltAt = overrides?.builtAt ?? env.BUILD_TIME?.trim();
  const builtAt =
    rawBuiltAt && rawBuiltAt.length > 0 && rawBuiltAt !== "unknown"
      ? rawBuiltAt
      : clock().toISOString();

  return VersionResponseSchema.parse({
    service: overrides?.service ?? "leetkob-api",
    commit,
    shortCommit,
    tag,
    builtAt,
  });
}
