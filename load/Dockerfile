FROM node:22-alpine
WORKDIR /app
COPY run-load-test.mjs ./
USER node
ENTRYPOINT ["node", "run-load-test.mjs"]
