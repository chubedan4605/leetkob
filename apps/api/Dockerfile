FROM node:22-alpine AS builder
WORKDIR /app

RUN corepack enable && corepack prepare pnpm@10.33.4 --activate

COPY package.json pnpm-workspace.yaml pnpm-lock.yaml tsconfig.base.json ./
COPY packages/contracts/package.json packages/contracts/
COPY apps/api/package.json apps/api/

RUN pnpm install --frozen-lockfile --filter @leetkob/contracts... --filter @leetkob/api...

COPY packages/contracts packages/contracts
COPY apps/api apps/api

RUN pnpm --filter @leetkob/contracts build \
 && pnpm --filter @leetkob/api db:generate \
 && pnpm --filter @leetkob/api build

FROM node:22-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production

ARG GIT_COMMIT=dev
ARG GIT_TAG=dev
ARG BUILD_TIME=unknown
ENV GIT_COMMIT=${GIT_COMMIT}
ENV GIT_TAG=${GIT_TAG}
ENV BUILD_TIME=${BUILD_TIME}

RUN apk add --no-cache openssl

COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/packages/contracts ./packages/contracts
COPY --from=builder /app/apps/api ./apps/api

USER node
EXPOSE 3001

CMD ["node", "apps/api/dist/server.js"]
