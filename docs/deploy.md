# Deploy, configuration and rollback

Production is one EC2 host. Repo clone: `/home/ubuntu/leetkob` (branch/ref checked out detached by the script).
Docker Compose runs `postgres`, `redis`, `api`, `checker`, `caddy` (Caddy also serves the web build).
The judge worker runs on the host as systemd `leetkob-judge` (`node apps/judge/dist/worker.js`) so it can drive the sandbox containers.

## Deploy (one command)

Push the ref (tag or commit) to GitHub, then from a laptop:

```bash
scripts/deploy-remote.sh <git-ref>      # e.g. scripts/deploy-remote.sh pa5
```

Env overrides: `LEETKOB_SSH_KEY` (default `~/.ssh/leetkob-ec2.pem`), `LEETKOB_HOST` (default `13.239.27.168`).
The ref must already contain `scripts/deploy.sh`. The same steps run directly on the server with `scripts/deploy.sh <git-ref>` from `/home/ubuntu/leetkob`.

`scripts/deploy.sh` does, in order:

1. Refuses to run when the server tree has local changes.
2. Saves the current commit to `.deploy/previous` and appends a line to `.deploy/history` (UTC time, old sha, new sha). `.deploy/` is git-ignored.
3. `git fetch --tags`, `git checkout --detach <ref>`; sets `GIT_COMMIT`, `GIT_TAG`, `BUILT_AT`.
4. Rebuilds the host judge (`pnpm install --frozen-lockfile`, build contracts and judge) and `sudo systemctl restart leetkob-judge`.
5. `docker compose -p leetkob ... up -d --build api checker caddy`. Compose passes the three values as build args, so the API image reports them.
6. Polls `/api/v1/version` for up to 90 s until its `commit` equals the deployed sha; otherwise exits 1 and tells you to roll back.
7. Checks inside the `checker` container that `MODEL_OFF=0` and `GEMINI_API_KEY` is non-empty (prints only `set`/`empty`); otherwise exits 1. This guards the earlier incident where production ran with `MODEL_OFF=1` and an empty key.

Not rebuilt by the script: the sandbox images (`leetkob-sandbox`); rebuild them by hand when `apps/judge/sandbox-image` changes.

## Roll back

On the server (or `ssh ubuntu@host 'cd ~/leetkob && scripts/rollback.sh'`):

```bash
scripts/rollback.sh        # = scripts/deploy.sh "$(cat .deploy/previous)"
```

It redeploys the sha saved by the last deploy, with the same health and checker checks. Running it twice swaps between the two releases. Older releases: `cat .deploy/history`, then `scripts/deploy.sh <sha>`. Database migrations are not reverted by a rollback.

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
