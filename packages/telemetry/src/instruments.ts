import { metrics } from "@opentelemetry/api";

/** Instruments are created lazily so they bind to whatever meter provider is registered at first use. */
let cache: ReturnType<typeof build> | undefined;

function build() {
  const meter = metrics.getMeter("leetkob");
  return {
    meter,
    httpDuration: meter.createHistogram("http.server.request.duration", {
      unit: "s",
      description: "HTTP server request duration by route and status",
    }),
    judgeDuration: meter.createHistogram("leetkob.judge.duration", {
      unit: "s",
      description: "Wall time of one judge job (compile + all test cases)",
    }),
    judgeJobs: meter.createCounter("leetkob.judge.jobs", { description: "Judge jobs by verdict" }),
    findings: meter.createCounter("leetkob.findings", {
      description: "Stored checker findings by verdict (unsure share = unsure / total)",
    }),
    modelCalls: meter.createCounter("leetkob.model.calls", {
      description: "Model API attempts by outcome (ok, timeout, provider_error, invalid_schema)",
    }),
  };
}

export function instruments() {
  return (cache ??= build());
}

export function resetInstrumentCache(): void {
  cache = undefined;
}
