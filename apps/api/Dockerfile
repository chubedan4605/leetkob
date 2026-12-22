FROM node:22-alpine AS builder
WORKDIR /app

RUN corepack enable && corepack prepare pnpm@10.33.4 --activate

COPY package.json pnpm-workspace.yaml pnpm-lock.yaml tsconfig.base.json ./
COPY packages/contracts/package.json packages/contracts/
COPY packages/telemetry/package.json packages/telemetry/
COPY apps/api/package.json apps/api/

RUN pnpm install --frozen-lockfile --filter @leetkob/contracts... --filter @leetkob/telemetry... --filter @leetkob/api...

COPY packages/contracts packages/contracts
COPY packages/telemetry packages/telemetry
COPY apps/api apps/api

RUN pnpm --filter @leetkob/contracts build \
 && pnpm --filter @leetkob/telemetry build \
 && pnpm --filter @leetkob/api db:generate \
 && pnpm --filter @leetkob/api build

FROM node:22-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production

# Build identity served by GET /api/v1/version (set by scripts/deploy.sh via compose build args)
ARG GIT_COMMIT=unknown
ARG GIT_TAG=unknown
ARG BUILT_AT=unknown
ENV GIT_COMMIT=$GIT_COMMIT GIT_TAG=$GIT_TAG BUILT_AT=$BUILT_AT

RUN apk add --no-cache openssl

COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/packages/contracts ./packages/contracts
COPY --from=builder /app/packages/telemetry ./packages/telemetry
COPY --from=builder /app/apps/api ./apps/api

USER node
EXPOSE 3001

CMD ["node", "apps/api/dist/server.js"]
