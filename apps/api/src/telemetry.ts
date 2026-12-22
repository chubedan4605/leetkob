import { initTelemetry } from "@leetkob/telemetry";

/** Imported first by server.ts. No-op unless OTEL_EXPORTER_OTLP_ENDPOINT is set. */
export const telemetry = initTelemetry({ defaultServiceName: "leetkob-api" });
