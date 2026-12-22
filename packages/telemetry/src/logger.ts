import { SeverityNumber, logs } from "@opentelemetry/api-logs";
import { trace } from "@opentelemetry/api";
import { redactString, redactValue, serializeError } from "./redact.js";

export type LogLevel = "debug" | "info" | "warn" | "error";
export type LogFields = Record<string, unknown>;

const LEVELS: Record<LogLevel | "silent", number> = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
  silent: 99,
};
const SEVERITY: Record<LogLevel, SeverityNumber> = {
  debug: SeverityNumber.DEBUG,
  info: SeverityNumber.INFO,
  warn: SeverityNumber.WARN,
  error: SeverityNumber.ERROR,
};

export interface Logger {
  debug(fields: LogFields | string, msg?: string): void;
  info(fields: LogFields | string, msg?: string): void;
  warn(fields: LogFields | string, msg?: string): void;
  error(fields: LogFields | string, msg?: string): void;
  child(fields: LogFields): Logger;
}

export type LogSink = (line: string) => void;

/** Sends one already-redacted record to the OTLP log pipeline (no-op when none is registered). */
export function emitToOtel(rec: Record<string, unknown>): void {
  const level = (rec.level as LogLevel) ?? "info";
  const { level: _l, time: _t, msg, ...attributes } = rec;
  logs.getLogger("leetkob").emit({
    severityNumber: SEVERITY[level] ?? SeverityNumber.INFO,
    severityText: level,
    body: String(msg ?? ""),
    attributes: attributes as Record<string, never>,
  });
}

function traceFields(): { traceId?: string; spanId?: string } {
  const sc = trace.getActiveSpan()?.spanContext();
  return sc && trace.isSpanContextValid(sc) ? { traceId: sc.traceId, spanId: sc.spanId } : {};
}

export function configuredLevel(env: NodeJS.ProcessEnv = process.env): keyof typeof LEVELS {
  const raw = (env.LOG_LEVEL ?? "").toLowerCase();
  if (raw in LEVELS) return raw as keyof typeof LEVELS;
  return env.VITEST ? "silent" : "info";
}

/** Builds one JSON line: level, time (ISO), service, msg + context fields. Everything is redacted. */
export function formatLogLine(
  service: string,
  level: LogLevel,
  fields: LogFields,
  msg: string,
): Record<string, unknown> {
  return {
    level,
    time: new Date().toISOString(),
    service,
    msg: redactString(msg),
    ...(redactValue(fields) as Record<string, unknown>),
    ...traceFields(),
  };
}

export function createLogger(opts: {
  service: string;
  base?: LogFields;
  sink?: LogSink;
  level?: keyof typeof LEVELS;
}): Logger {
  const sink: LogSink = opts.sink ?? ((line) => void process.stdout.write(line + "\n"));
  const min = LEVELS[opts.level ?? configuredLevel()];
  const make = (base: LogFields): Logger => {
    const log = (level: LogLevel) => (a: LogFields | string, b?: string) => {
      if (LEVELS[level] < min) return;
      const [fields, msg] = typeof a === "string" ? [{}, a] : [a, b ?? ""];
      const rec = formatLogLine(opts.service, level, { ...base, ...fields }, msg);
      sink(JSON.stringify(rec));
      emitToOtel(rec);
    };
    return {
      debug: log("debug"),
      info: log("info"),
      warn: log("warn"),
      error: log("error"),
      child: (extra) => make({ ...base, ...extra }),
    };
  };
  return make(opts.base ?? {});
}

interface FastifyishRequest {
  method?: string;
  url?: string;
  routeOptions?: { url?: string };
  hostname?: string;
  host?: string;
  ip?: string;
  socket?: { remoteAddress?: string };
}

/**
 * Options for Fastify's pino logger: same JSON shape (level label, ISO time, service, msg),
 * pino-level redact paths plus the shared redactor as a second layer, trace ids from the active span.
 */
export function fastifyLoggerOptions(service: string, env: NodeJS.ProcessEnv = process.env) {
  const level = configuredLevel(env);
  return {
    level,
    base: { service },
    timestamp: () => `,"time":"${new Date().toISOString()}"`,
    formatters: {
      level: (label: string) => ({ level: label }),
      // req/res are class instances that only their serializers can read: redacting them here would
      // turn them into `{}`. The serializers below redact their own output instead.
      log: (obj: Record<string, unknown>) => {
        const { req, res, ...rest } = obj;
        return {
          ...(redactValue(rest) as Record<string, unknown>),
          ...(req === undefined ? {} : { req }),
          ...(res === undefined ? {} : { res }),
        };
      },
    },
    serializers: {
      req: (req: FastifyishRequest) =>
        redactValue({
          method: req.method,
          url: req.url,
          route: req.routeOptions?.url,
          hostname: req.hostname ?? req.host,
          remoteAddress: req.ip ?? req.socket?.remoteAddress,
        }) as Record<string, unknown>,
      res: (res: { statusCode?: number }) => ({ statusCode: res.statusCode }),
    },
    mixin: () => traceFields(),
    hooks: {
      logMethod(this: unknown, args: unknown[], method: (...a: unknown[]) => void) {
        // pino copies err.message into `msg` itself (also for `{ err }`), so an Error is redacted and
        // given an explicit msg here, before pino sees it.
        const first = args[0];
        const nested = (first as { err?: unknown } | null)?.err;
        if (first instanceof Error) {
          args = [
            { err: serializeError(first) },
            redactString(typeof args[1] === "string" ? args[1] : first.message),
            ...args.slice(2),
          ];
        } else if (nested instanceof Error && typeof first === "object") {
          args = [
            { ...(first as object), err: serializeError(nested) },
            redactString(typeof args[1] === "string" ? args[1] : nested.message),
            ...args.slice(2),
          ];
        } else {
          const i = typeof first === "string" ? 0 : 1;
          if (typeof args[i] === "string") args[i] = redactString(args[i] as string);
        }
        method.apply(this, args);
      },
    },
    redact: {
      paths: [
        "req.headers.authorization",
        "req.headers.cookie",
        "res.headers['set-cookie']",
        "password",
        "token",
        "sourceCode",
        "prompt",
        "*.password",
        "*.token",
        "*.sourceCode",
        "*.prompt",
      ],
      censor: "[REDACTED]",
    },
    stream: {
      write(line: string) {
        process.stdout.write(line);
        try {
          emitToOtel(JSON.parse(line) as Record<string, unknown>);
        } catch {
          /* never let telemetry break logging */
        }
      },
    },
  };
}
