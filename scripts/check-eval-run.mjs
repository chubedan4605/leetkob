#!/usr/bin/env node
/**
 * Fails when the committed dev-set run is missing or was produced by another prompt version
 * than the one in the checker package.
 * Usage: node scripts/check-eval-run.mjs
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const summaryPath = path.join(root, "eval", "runs", "2026-11-dev", "eval-summary.txt");
const initPath = path.join(root, "apps", "checker", "leetkob_checker", "__init__.py");

function fail(message) {
  console.error(`[check-eval-run] ${message}`);
  process.exit(1);
}

if (!fs.existsSync(summaryPath)) {
  fail(`Missing committed run summary: ${path.relative(root, summaryPath)}`);
}

const summaryMatch = fs.readFileSync(summaryPath, "utf8").match(/^PROMPT_VERSION=(\S+)\s*$/m);
if (!summaryMatch) {
  fail(`No PROMPT_VERSION=<v> line in ${path.relative(root, summaryPath)}`);
}

const codeMatch = fs.readFileSync(initPath, "utf8").match(/^PROMPT_VERSION\s*=\s*"([^"]+)"/m);
if (!codeMatch) {
  fail(`No PROMPT_VERSION in ${path.relative(root, initPath)}`);
}

if (summaryMatch[1] !== codeMatch[1]) {
  fail(
    `Stale run: eval-summary.txt records PROMPT_VERSION=${summaryMatch[1]} but the checker is ${codeMatch[1]}; re-run the dev set.`,
  );
}
console.log(`[check-eval-run] OK: PROMPT_VERSION=${codeMatch[1]}`);
