import { context, metrics, trace } from "@opentelemetry/api";
import { AsyncLocalStorageContextManager } from "@opentelemetry/context-async-hooks";
import {
  AggregationTemporality,
  InMemoryMetricExporter,
  MeterProvider,
  PeriodicExportingMetricReader,
} from "@opentelemetry/sdk-metrics";
import {
  BasicTracerProvider,
  InMemorySpanExporter,
  SimpleSpanProcessor,
} from "@opentelemetry/sdk-trace-base";
import { resetInstrumentCache } from "./instruments.js";

/** In-memory tracing + metrics for offline tests; never touches the network. */
export function installTestTelemetry() {
  trace.disable();
  metrics.disable();
  context.disable();
  resetInstrumentCache();
  context.setGlobalContextManager(new AsyncLocalStorageContextManager().enable());

  const spans = new InMemorySpanExporter();
  trace.setGlobalTracerProvider(
    new BasicTracerProvider({ spanProcessors: [new SimpleSpanProcessor(spans)] }),
  );

  const metricExporter = new InMemoryMetricExporter(AggregationTemporality.CUMULATIVE);
  const reader = new PeriodicExportingMetricReader({
    exporter: metricExporter,
    exportIntervalMillis: 3_600_000,
  });
  const meterProvider = new MeterProvider({ readers: [reader] });
  metrics.setGlobalMeterProvider(meterProvider);

  return {
    spans,
    /** Collects now and returns every data point as {name, attributes, value}. */
    async collectMetrics() {
      metricExporter.reset();
      await reader.forceFlush();
      const out: Array<{ name: string; attributes: Record<string, unknown>; value: number }> = [];
      for (const rm of metricExporter.getMetrics()) {
        for (const sm of rm.scopeMetrics) {
          for (const m of sm.metrics) {
            for (const dp of m.dataPoints) {
              const v = dp.value as number | { count: number };
              out.push({
                name: m.descriptor.name,
                attributes: dp.attributes as Record<string, unknown>,
                value: typeof v === "number" ? v : v.count,
              });
            }
          }
        }
      }
      return out;
    },
    async shutdown() {
      await meterProvider.shutdown();
      trace.disable();
      metrics.disable();
      context.disable();
    },
  };
}
