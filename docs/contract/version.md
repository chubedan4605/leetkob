# Endpoint Contract: Release Version (`PA5` Criterion 1)

## `GET /api/v1/version`

Public (no `Authorization` header). Reports which build is running, so a release can be matched to a git commit.

- **Source of values:** build args `GIT_COMMIT`, `GIT_TAG`, `BUILT_AT` baked into the API image (`apps/api/Dockerfile`, set by `scripts/deploy.sh`). Any value not baked in is `"unknown"`.
- **Headers:** `Cache-Control: no-store`, so a release check never reads a cached build.
- **Response (`200`, `VersionResponseSchema` in `packages/contracts`):**

```json
{
  "service": "leetkob-api",
  "commit": "e57674fa5ac9d3bdb27d38b5b5cf2c6fb3b7ea11",
  "shortCommit": "e57674f",
  "tag": "pa5",
  "builtAt": "2026-12-22T10:00:00Z"
}
```

- `shortCommit` is the first 7 characters of `commit`.
- The web footer calls this route through `getApiBaseUrl()` (`/api/v1` by default, proxied by Caddy to the API).
- Test: `apps/api/src/modules/version/version.test.ts`.
