import { context, metrics, trace } from "@opentelemetry/api";
import { logs } from "@opentelemetry/api-logs";
import { AsyncLocalStorageContextManager } from "@opentelemetry/context-async-hooks";
import { OTLPLogExporter } from "@opentelemetry/exporter-logs-otlp-proto";
import { OTLPMetricExporter } from "@opentelemetry/exporter-metrics-otlp-proto";
import { OTLPTraceExporter } from "@opentelemetry/exporter-trace-otlp-proto";
import { envDetector, resourceFromAttributes, detectResources } from "@opentelemetry/resources";
import { BatchLogRecordProcessor, LoggerProvider } from "@opentelemetry/sdk-logs";
import { MeterProvider, PeriodicExportingMetricReader } from "@opentelemetry/sdk-metrics";
import { BasicTracerProvider, BatchSpanProcessor } from "@opentelemetry/sdk-trace-base";

/** Per-export timeout; keeps shutdown() on SIGTERM bounded (a final flush cannot hang past this). */
const EXPORT_TIMEOUT_MS = 5000;

export interface TelemetryHandle {
  enabled: boolean;
  shutdown(): Promise<void>;
}

/** Export is on only when OTEL_EXPORTER_OTLP_ENDPOINT is set; otherwise everything is a no-op. */
export function telemetryEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return Boolean(env.OTEL_EXPORTER_OTLP_ENDPOINT?.trim()) && env.OTEL_SDK_DISABLED !== "true";
}

/**
 * Starts traces, metrics and logs export over OTLP/HTTP protobuf (what Grafana Cloud documents). The exporters read the standard
 * OTEL_EXPORTER_OTLP_ENDPOINT / _HEADERS; OTEL_SERVICE_NAME and OTEL_RESOURCE_ATTRIBUTES set the resource.
 * Call before any app code runs.
 */
export function initTelemetry(opts: {
  defaultServiceName: string;
  env?: NodeJS.ProcessEnv;
}): TelemetryHandle {
  const env = opts.env ?? process.env;
  if (!telemetryEnabled(env)) return { enabled: false, shutdown: async () => {} };

  const resource = resourceFromAttributes({ "service.name": opts.defaultServiceName }).merge(
    detectResources({ detectors: [envDetector] }),
  );

  context.setGlobalContextManager(new AsyncLocalStorageContextManager().enable());

  const tracerProvider = new BasicTracerProvider({
    resource,
    spanProcessors: [
      new BatchSpanProcessor(new OTLPTraceExporter({ timeoutMillis: EXPORT_TIMEOUT_MS })),
    ],
  });
  trace.setGlobalTracerProvider(tracerProvider);

  const meterProvider = new MeterProvider({
    resource,
    readers: [
      new PeriodicExportingMetricReader({
        exporter: new OTLPMetricExporter({ timeoutMillis: EXPORT_TIMEOUT_MS }),
        exportIntervalMillis: Number(env.OTEL_METRIC_EXPORT_INTERVAL ?? 15000),
      }),
    ],
  });
  metrics.setGlobalMeterProvider(meterProvider);

  const loggerProvider = new LoggerProvider({
    resource,
    processors: [
      new BatchLogRecordProcessor({
        exporter: new OTLPLogExporter({ timeoutMillis: EXPORT_TIMEOUT_MS }),
      }),
    ],
  });
  logs.setGlobalLoggerProvider(loggerProvider);

  return {
    enabled: true,
    shutdown: async () => {
      const timer = new Promise<void>((resolve) => setTimeout(resolve, EXPORT_TIMEOUT_MS).unref());
      await Promise.race([
        Promise.allSettled([
          tracerProvider.shutdown(),
          meterProvider.shutdown(),
          loggerProvider.shutdown(),
        ]),
        timer,
      ]);
    },
  };
}
