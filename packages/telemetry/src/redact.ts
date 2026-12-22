/**
 * Shared redaction for every log line, span attribute and exception text (PA#5 criterion 3).
 * Hard rule: no model API key, student name/ID, prompt, source code, password, token or
 * Authorization header may reach a log or a trace, so this runs on ALL emitted text.
 */

export const REDACTED = "[REDACTED]";

/** Object keys whose value is never emitted, whatever it holds. Compared lower-cased, `_`/`-` removed. */
const SENSITIVE_KEYS = new Set([
  "authorization",
  "cookie",
  "setcookie",
  "password",
  "passwd",
  "secret",
  "token",
  "accesstoken",
  "refreshtoken",
  "apikey",
  "xapikey",
  "xgoogapikey",
  "geminiapikey",
  "llmapikey",
  "sourcecode",
  "sanitizedsource",
  "statementmd",
  "prompt",
  "systeminstruction",
  "contents",
  "rawresponsejson",
  "studentcode",
  "studentid",
  "studentname",
  "fullname",
  "email",
  "mssv",
  "otlpheaders",
]);

function normalizeKey(key: string): string {
  return key.toLowerCase().replace(/[_-]/g, "");
}

export function isSensitiveKey(key: string): boolean {
  const k = normalizeKey(key);
  return SENSITIVE_KEYS.has(k) || k.endsWith("password") || k.endsWith("secret");
}

const RULES: Array<[RegExp, string | ((...m: string[]) => string)]> = [
  // Prompt / student code blocks as the checker builds them.
  [/<student_code>[\s\S]*?(<\/student_code>|$)/gi, "<student_code>[REDACTED]</student_code>"],
  // Authorization-style headers, including the OTLP `Authorization=Basic xxx` env form.
  [
    /\b(authorization|proxy-authorization)\b(\s*[:=]\s*)(?:bearer|basic)?\s*[^\s,;&"']+/gi,
    `$1$2${REDACTED}`,
  ],
  [/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{6,}/g, `$1 ${REDACTED}`],
  // Google API keys and generic `sk-` style keys.
  [/AIza[0-9A-Za-z_-]{20,}/g, REDACTED],
  [/\bsk-[A-Za-z0-9_-]{16,}/g, REDACTED],
  // JWTs.
  [/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]*/g, REDACTED],
  // `key=...`, `api_key=...`, `token=...`, `password=...` in URLs, headers, env dumps and free text.
  [
    /\b((?:x-goog-)?api[_-]?key|key|access[_-]?token|refresh[_-]?token|token|password|passwd|secret)(\s*[=:]\s*)(?!\[REDACTED\])("[^"]*"|'[^']*'|[^\s&,;"']+)/gi,
    `$1$2${REDACTED}`,
  ],
  // Student ids: 8 digits, intake 17-29 (same pattern as scripts/audit-log-hygiene.mjs). Names cannot be
  // detected in free text; they are kept out by never logging prompts, code or profile fields.
  [/\b(?:1[7-9]|2[0-9])\d{6}\b/g, REDACTED],
  // user:password@ inside URLs.
  [/\b([a-z][a-z0-9+.-]*:\/\/)[^\s/@:]+(?::[^\s/@]*)?@/gi, `$1${REDACTED}@`],
];

/** Masks secrets inside free text. Idempotent. */
export function redactString(text: string): string {
  let out = text;
  for (const [rx, repl] of RULES) {
    out = out.replace(rx, repl as string);
  }
  return out;
}

export function redactValue(value: unknown, depth = 0, seen = new WeakSet<object>()): unknown {
  if (typeof value === "string") return redactString(value);
  if (value === null || typeof value !== "object") return value;
  if (depth > 6) return "[Truncated]";
  if (seen.has(value)) return "[Circular]";
  seen.add(value);
  if (value instanceof Error) return serializeError(value);
  if (Array.isArray(value)) return value.map((v) => redactValue(v, depth + 1, seen));
  if (value instanceof Date) return value.toISOString();
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    out[k] =
      isSensitiveKey(k) && v !== undefined && v !== null
        ? REDACTED
        : redactValue(v, depth + 1, seen);
  }
  return out;
}

export function serializeError(err: Error): Record<string, unknown> {
  const code = (err as { code?: unknown }).code;
  return {
    type: err.name,
    message: redactString(err.message),
    ...(typeof code === "string" || typeof code === "number" ? { code } : {}),
    ...(err.stack ? { stack: redactString(err.stack) } : {}),
  };
}

/** Redacts string values of a span attribute bag. Non-string values pass unchanged. */
export function redactAttributes<T extends Record<string, unknown>>(attrs: T): T {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(attrs)) {
    out[k] = isSensitiveKey(k) ? REDACTED : typeof v === "string" ? redactString(v) : v;
  }
  return out as T;
}
