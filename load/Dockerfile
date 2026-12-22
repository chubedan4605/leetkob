# =============================================================================
# LeeTKOB PA#5 — Standalone 80-Student Load Test Container (PA5-T14 / Criterion 4)
# Runs with ZERO host mounts and ONLY outbound network access + env credentials.
#
# Build: docker build -t leetkob-load ./load
# Run:   docker run --rm -e BASE_URL=https://... -e TA_EMAIL=ta-load@leetkob.test \
#          -e TA_PASSWORD=... -e STUDENT_PASSWORD=... leetkob-load
# =============================================================================
FROM node:22-alpine

WORKDIR /app
COPY run-load-test.mjs /app/run-load-test.mjs

USER node
ENTRYPOINT ["node", "/app/run-load-test.mjs"]
