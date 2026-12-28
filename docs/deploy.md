# Deploy, configuration and rollback

Production is one EC2 host. Repo clone: `/home/ubuntu/leetkob` (branch/ref checked out detached by the script).
Docker Compose runs `postgres`, `redis`, `api`, `checker`, `caddy` (Caddy also serves the web build).
The judge worker runs on the host as systemd `leetkob-judge` (`node apps/judge/dist/worker.js`) so it can drive the sandbox containers.

## Deploy (one command)

Push the ref (tag or commit) to GitHub, then from a laptop:

```bash
scripts/deploy-remote.sh <ref>      # e.g. scripts/deploy-remote.sh pa5
```

Env overrides: `LEETKOB_SSH_KEY` (default `~/.ssh/leetkob-ec2.pem`), `LEETKOB_HOST` (default `54.206.212.108`).
The commit must contain `scripts/deploy.sh`. The same steps run directly on the server with `scripts/deploy.sh <ref>` from `/home/ubuntu/leetkob`.

**Ref resolution** (after `git fetch --tags --prune origin`; the same order in `deploy-remote.sh` and `deploy.sh`): a tag, else a commit sha (7-40 hex) known to the clone, else `origin/<name>`. Local branches are never used (the server's local `main` can be stale). Anything else is refused.

`scripts/deploy.sh` does, in order:

1. Takes `flock -n .deploy/lock`; a second deploy while one runs exits 1 with a clear message.
2. Refuses to run when the server tree has local changes.
3. Fetches and resolves the ref, then `git checkout --detach <commit>`. Only after a successful checkout, and only when the commit differs from the current one, it saves the current commit to `.deploy/previous`. A failed checkout or a redeploy of the same commit keeps the old rollback target.
4. Sets `GIT_COMMIT`, `GIT_TAG`, `BUILT_AT`; rebuilds the host judge (`pnpm install --frozen-lockfile`, build contracts and judge) and `sudo systemctl restart leetkob-judge`.
5. `docker compose -p leetkob ... up -d --build api checker caddy`. Compose passes the three values as build args, so the API image reports them.
6. Health check for up to 90 s. A tree with `apps/api/src/modules/version/` must report its own sha at `/api/v1/version`. An older tree (before PA5, a rollback target) has no such endpoint, so the script says "fallback health check" and instead requires `GET /api/v1/labs` through caddy to answer 2xx-4xx (caddy returns 5xx while the API is down). On failure it exits 1 and tells you to roll back.
7. Checks inside the `checker` container that `MODEL_OFF=0` and `GEMINI_API_KEY` is non-empty (prints only `set`/`empty`); otherwise exits 1. This runs for every tree, old ones included. It guards the incident where production ran with `MODEL_OFF=1` and an empty key.
8. Appends one line to `.deploy/history` for each attempt (after the ref resolves): UTC time, `from -> to (ref)`, `ok` or `FAILED(exit N)`. `.deploy/` is git-ignored.

The whole script sits in one function and every command that could read stdin has `</dev/null`, because `deploy-remote.sh` pipes it into `bash -s`. `scripts/tests/deploy.test.sh` runs it that way against stub `docker`/`pnpm`/`sudo`/`curl` and checks the exit codes (MODEL_OFF=1 or empty key exit 1; OK exits 0), ref resolution, `.deploy/previous`, the pre-PA5 fallback and the lock. It needs only `bash`, `git` and `flock`.

Not rebuilt by the script: the sandbox images (`leetkob-sandbox`); rebuild them by hand when `apps/judge/sandbox-image` changes.

## Roll back

On the server (or `ssh ubuntu@host 'cd ~/leetkob && scripts/rollback.sh'`):

```bash
scripts/rollback.sh        # = scripts/deploy.sh "$(cat .deploy/previous)"
```

It redeploys the sha saved by the last deploy that changed the commit, with the same checks. Rolling back to a pre-PA5 commit (no `/api/v1/version`) works: it uses the fallback health check above and still checks the checker model. Running it twice swaps between the two releases. Older releases: `cat .deploy/history`, then `scripts/deploy.sh <sha>`. Database migrations are not reverted by a rollback.

## Where configuration lives

| Environment                                     | Location                                                                                                                                                                                              |
| ----------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Production API, checker, Postgres, Redis, Caddy | `/home/ubuntu/leetkob/.env` on the server (not in git); read by compose `--env-file`. Keys: `DOMAIN`, `JWT_ACCESS_SECRET`, `POSTGRES_*`, `REDIS_*`, `GEMINI_API_KEY`, `MODEL_OFF`, `CORS_ORIGIN`, ... |
| Production judge (host)                         | `/etc/leetkob-judge.env` (systemd `EnvironmentFile`, no DB or LLM secrets)                                                                                                                            |
| CI                                              | GitHub Actions secret `GEMINI_API_KEY`; other settings in `.github/workflows`                                                                                                                         |
| Local dev                                       | copy `.env.example` to `.env` (git-ignored)                                                                                                                                                           |
| Build identity                                  | `GIT_COMMIT`, `GIT_TAG`, `BUILT_AT`: exported by `deploy.sh`, never stored                                                                                                                            |

## Post-deploy checks

```bash
curl -s https://<DOMAIN>/api/v1/version     # commit must equal the deployed sha
systemctl status leetkob-judge              # active (running)
docker compose -p leetkob --env-file .env -f infra/docker-compose.yml ps
```

The web footer shows the same commit (short sha).
