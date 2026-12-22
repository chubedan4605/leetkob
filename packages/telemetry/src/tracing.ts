import {
  ROOT_CONTEXT,
  SpanKind,
  SpanStatusCode,
  TraceFlags,
  context,
  trace,
  type Attributes,
  type Context,
  type Span,
} from "@opentelemetry/api";
import { redactAttributes, redactString } from "./redact.js";

export const TRACER_NAME = "leetkob";
const TRACEPARENT_RE = /^00-([0-9a-f]{32})-([0-9a-f]{16})-([0-9a-f]{2})$/;

export function getTracer() {
  return trace.getTracer(TRACER_NAME);
}

/** W3C traceparent of a span (default: the active one); undefined when there is no valid span. */
export function traceparentOf(span: Span | undefined = trace.getActiveSpan()): string | undefined {
  const sc = span?.spanContext();
  if (!sc || !trace.isSpanContextValid(sc)) return undefined;
  return `00-${sc.traceId}-${sc.spanId}-${sc.traceFlags.toString(16).padStart(2, "0")}`;
}

/** Context whose active span is the remote parent named by `traceparent` (ROOT when absent/invalid). */
export function contextFromTraceparent(traceparent: string | undefined | null): Context {
  const m = traceparent ? TRACEPARENT_RE.exec(traceparent.trim()) : null;
  if (!m) return ROOT_CONTEXT;
  return trace.setSpanContext(ROOT_CONTEXT, {
    traceId: m[1]!,
    spanId: m[2]!,
    traceFlags: parseInt(m[3]!, 16) & TraceFlags.SAMPLED ? TraceFlags.SAMPLED : TraceFlags.NONE,
    isRemote: true,
  });
}

export function setSpanAttributes(span: Span, attrs: Attributes): void {
  span.setAttributes(redactAttributes(attrs as Record<string, unknown>) as Attributes);
}

/** Records an error without ever emitting the raw message (SDK errors can echo request details). */
export function recordSpanError(span: Span, err: unknown): void {
  const e = err instanceof Error ? err : new Error(String(err));
  span.recordException({ name: e.name, message: redactString(e.message) });
  span.setStatus({ code: SpanStatusCode.ERROR, message: redactString(e.message).slice(0, 200) });
}

export interface WithSpanOptions {
  attributes?: Attributes;
  /** traceparent of a remote parent (a queue message); default: the active context. */
  parentTraceparent?: string | null;
  kind?: SpanKind;
}

/** Runs `fn` inside a new active span; ends it, marks errors, rethrows. */
export async function withSpan<T>(
  name: string,
  opts: WithSpanOptions,
  fn: (span: Span) => Promise<T> | T,
): Promise<T> {
  const parent =
    opts.parentTraceparent !== undefined
      ? contextFromTraceparent(opts.parentTraceparent)
      : context.active();
  const span = getTracer().startSpan(
    name,
    {
      kind: opts.kind ?? SpanKind.INTERNAL,
      attributes: redactAttributes(
        (opts.attributes ?? {}) as Record<string, unknown>,
      ) as Attributes,
    },
    parent,
  );
  try {
    return await context.with(trace.setSpan(parent, span), () => fn(span));
  } catch (err) {
    recordSpanError(span, err);
    throw err;
  } finally {
    span.end();
  }
}

export { SpanKind, SpanStatusCode, context, trace };
export type { Span };
