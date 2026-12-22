import { createLogger } from "@leetkob/telemetry";

/** JSON logger of the judge process; replaces console.* so every line has level, time, service and ids. */
export const judgeLogger = createLogger({ service: "leetkob-judge" });
