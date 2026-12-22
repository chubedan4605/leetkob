#!/usr/bin/env node
// Scans log files (or stdin) for things that must never be logged (PA#5 criterion 3 hard rule).
// Usage: node scripts/audit-log-hygiene.mjs [file ...]   (no file = stdin)
// Exit 1 on any hit. Prints COUNTS per check and line numbers only, never the matched text.
import { createReadStream } from "node:fs";
import { createInterface } from "node:readline";

const CHECKS = [
  ["model-api-key", /AIza[0-9A-Za-z_-]{20,}|\bsk-[A-Za-z0-9_-]{16,}/],
  ["bearer-token", /\bBearer\s+(?!\[REDACTED\])[A-Za-z0-9._~+/=-]{8,}/i],
  ["basic-auth", /\bBasic\s+(?!\[REDACTED\])[A-Za-z0-9+/=]{8,}/],
  ["jwt", /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\./],
  ["key-query-param", /[?&]key=(?!\[REDACTED\])[^\s&"']+/i],
  ["password-value", /\bpass(?:word|wd)?["']?\s*[=:]\s*["']?(?!\[REDACTED\]|\*)[^\s"',&]{3,}/i],
  ["url-credentials", /\b[a-z][a-z0-9+.-]*:\/\/(?!\[REDACTED\])[^\s/@:]+:[^\s/@]+@/i],
  [
    "prompt-marker",
    /<student_code>(?!\[REDACTED\])|## Sanitized Student Code|## Problem Statement/,
  ],
  ["student-id", /\b(?:1[7-9]|2[0-9])\d{6}\b/],
];

async function scan(name, input) {
  const counts = Object.fromEntries(CHECKS.map(([id]) => [id, 0]));
  const lines = {};
  let n = 0;
  for await (const line of createInterface({ input, crlfDelay: Infinity })) {
    n += 1;
    for (const [id, rx] of CHECKS) {
      if (rx.test(line)) {
        counts[id] += 1;
        (lines[id] ??= []).push(n);
      }
    }
  }
  return { name, lines: n, counts, where: lines };
}

const files = process.argv.slice(2);
const results = [];
if (files.length === 0) results.push(await scan("<stdin>", process.stdin));
else for (const f of files) results.push(await scan(f, createReadStream(f)));

let hits = 0;
for (const r of results) {
  const bad = Object.entries(r.counts).filter(([, c]) => c > 0);
  hits += bad.reduce((s, [, c]) => s + c, 0);
  console.log(`${r.name}: ${r.lines} lines scanned`);
  for (const [id] of CHECKS) {
    const at = r.where[id]?.slice(0, 10).join(",") ?? "";
    console.log(
      `  ${id.padEnd(16)} ${String(r.counts[id]).padStart(5)}${at ? `  (lines ${at})` : ""}`,
    );
  }
}
console.log(hits === 0 ? "RESULT: clean" : `RESULT: ${hits} hit(s) - logs are NOT clean`);
process.exit(hits === 0 ? 0 : 1);
