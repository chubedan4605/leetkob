import { createLogger } from "@leetkob/telemetry";

/** JSON logger for code outside Fastify request scope (queue consumers, background loops). */
export const apiLogger = createLogger({ service: "leetkob-api" });
