import type { FastifyInstance } from "fastify";
import {
  SpanKind,
  SpanStatusCode,
  context,
  contextFromTraceparent,
  getTracer,
  instruments,
  setSpanAttributes,
  trace,
  traceparentOf,
  type Span,
} from "@leetkob/telemetry";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const spans = new WeakMap<object, { span: Span; start: bigint }>();

/**
 * One server span per HTTP request (continues an inbound `traceparent`), request-duration
 * histogram by route and status, and submissionId/labId on every request log of routes that carry them.
 */
export function registerHttpTelemetry(app: FastifyInstance): void {
  app.addHook("onRequest", (request, _reply, done) => {
    const route = request.routeOptions?.url ?? "unmatched";
    const inbound = request.headers.traceparent;
    const parent = contextFromTraceparent(typeof inbound === "string" ? inbound : undefined);
    const span = getTracer().startSpan(
      `${request.method} ${route}`,
      {
        kind: SpanKind.SERVER,
        attributes: { "http.request.method": request.method, "http.route": route },
      },
      parent,
    );
    spans.set(request, { span, start: process.hrtime.bigint() });

    const params = (request.params ?? {}) as Record<string, unknown>;
    const ids: Record<string, string> = {};
    for (const key of ["submissionId", "labId"]) {
      const v = params[key];
      if (typeof v === "string" && UUID_RE.test(v)) ids[key] = v;
    }
    if (Object.keys(ids).length > 0) {
      setSpanAttributes(span, ids);
      request.log = request.log.child(ids);
    }
    context.with(trace.setSpan(parent, span), done);
  });

  app.addHook("onResponse", (request, reply, done) => {
    const entry = spans.get(request);
    if (entry) {
      const status = reply.statusCode;
      const route = request.routeOptions?.url ?? "unmatched";
      const seconds = Number(process.hrtime.bigint() - entry.start) / 1e9;
      setSpanAttributes(entry.span, { "http.response.status_code": status });
      if (status >= 500) entry.span.setStatus({ code: SpanStatusCode.ERROR });
      entry.span.end();
      instruments().httpDuration.record(seconds, {
        "http.request.method": request.method,
        "http.route": route,
        "http.response.status_code": status,
      });
    }
    done();
  });
}

export { traceparentOf };
