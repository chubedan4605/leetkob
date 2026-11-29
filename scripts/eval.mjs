#!/usr/bin/env node
/**
 * LeeTKOB Eval Gate Runner (`eval.mjs`) — Proposal Section 2.8 & Feature E8
 *
 * Metrics & Mandatory CI Thresholds:
 *  1. False Positives (Trừ oan: label == "pass" && pred == "violation") == 0
 *  2. Recall (label == "violation" predicted "violation" with >=1 exact line+text match) >= 0.90
 *  3. Unsure Rate (pred == "unsure" or missing pair / total pairs) <= 0.20
 *
 * Exits with code 1 if any threshold is violated (blocking PR merge in CI).
 * `--gate wrongful` exits 1 only on false positives; recall and unsure rate are still printed.
 */
import fs from "node:fs";
import path from "node:path";

function parseArgs(argv) {
  const args = { dataset: "", predictions: "", gate: "all" };
  for (let i = 2; i < argv.length; i++) {
    if (argv[i] === "--dataset" && argv[i + 1]) {
      args.dataset = argv[++i];
    } else if (argv[i] === "--predictions" && argv[i + 1]) {
      args.predictions = argv[++i];
    } else if (argv[i] === "--gate" && argv[i + 1]) {
      args.gate = argv[++i];
    }
  }
  if (!args.dataset || !args.predictions || !["all", "wrongful"].includes(args.gate)) {
    console.error(
      "Usage: node scripts/eval.mjs --dataset <dir> --predictions <file.jsonl> [--gate all|wrongful]",
    );
    process.exit(2);
  }
  return args;
}

function readJsonl(filePath) {
  const raw = fs.readFileSync(filePath, "utf8").trim();
  if (!raw) return [];
  return raw
    .split(/\r?\n/)
    .filter((line) => line.trim().length > 0)
    .map((line, idx) => {
      try {
        return JSON.parse(line);
      } catch (err) {
        throw new Error(`Invalid JSONL at ${filePath}:${idx + 1}: ${err.message}`);
      }
    });
}

function loadSolutionLines(datasetDir, solutionKey) {
  const cppPath = path.join(datasetDir, "solutions", `${solutionKey}.cpp`);
  if (!fs.existsSync(cppPath)) return null;
  return fs.readFileSync(cppPath, "utf8").split(/\r?\n/);
}

function hasValidEvidence(datasetDir, label, pred) {
  if (!Array.isArray(pred.evidence) || pred.evidence.length === 0) return false;
  const sourceLines = loadSolutionLines(datasetDir, label.solution);
  const validLinesSet = Array.isArray(label.valid_lines) ? new Set(label.valid_lines) : null;

  return pred.evidence.some((ev) => {
    if (typeof ev.line !== "number" || typeof ev.text !== "string") return false;
    if (sourceLines) {
      const originalLine = sourceLines[ev.line - 1];
      if (originalLine === undefined || originalLine.trim() !== ev.text.trim()) {
        return false;
      }
    }
    if (validLinesSet && validLinesSet.size > 0 && !validLinesSet.has(ev.line)) {
      return false;
    }
    return true;
  });
}

function main() {
  const { dataset, predictions, gate } = parseArgs(process.argv);
  const labelsPath = path.join(dataset, "labels.jsonl");
  if (!fs.existsSync(labelsPath)) {
    console.error(`Missing ground-truth labels file: ${labelsPath}`);
    process.exit(2);
  }

  const labels = readJsonl(labelsPath);
  const preds = readJsonl(predictions);
  const predMap = new Map(preds.map((p) => [`${p.solution}::${p.constraint}`, p]));

  let totalPairs = labels.length;
  let falsePositives = 0;
  let totalViolations = 0;
  let truePositivesWithEvidence = 0;
  let unsureCount = 0;

  for (const label of labels) {
    const key = `${label.solution}::${label.constraint}`;
    const pred = predMap.get(key) ?? { verdict: "unsure", evidence: [] };

    if (pred.verdict === "unsure") {
      unsureCount++;
    }

    if (label.verdict === "pass" && pred.verdict === "violation") {
      falsePositives++;
      console.error(`[FALSE POSITIVE] ${key}: ground-truth is 'pass' but predicted 'violation'`);
    }

    if (label.verdict === "violation") {
      totalViolations++;
      if (pred.verdict === "violation" && hasValidEvidence(dataset, label, pred)) {
        truePositivesWithEvidence++;
      } else {
        console.warn(
          `[MISSED/BAD EVIDENCE] ${key}: predicted '${pred.verdict}' (evidence count: ${
            pred.evidence?.length ?? 0
          })`,
        );
      }
    }
  }

  const recall = totalViolations === 0 ? 1.0 : truePositivesWithEvidence / totalViolations;
  const unsureRate = totalPairs === 0 ? 0.0 : unsureCount / totalPairs;

  console.log("=== LeeTKOB Eval Summary ===");
  console.log(`Total pairs      : ${totalPairs}`);
  console.log(`False Positives  : ${falsePositives} (threshold: == 0)`);
  console.log(
    `Recall           : ${(recall * 100).toFixed(1)}% (${truePositivesWithEvidence}/${totalViolations}, threshold: >= 90.0%)`,
  );
  console.log(
    `Unsure Rate      : ${(unsureRate * 100).toFixed(1)}% (${unsureCount}/${totalPairs}, threshold: <= 20.0%)`,
  );

  const passed =
    gate === "wrongful"
      ? falsePositives === 0
      : falsePositives === 0 && recall >= 0.9 && unsureRate <= 0.2;
  if (!passed) {
    console.error("RESULT: FAIL — CI Eval Gate blocked merge.");
    process.exit(1);
  }
  console.log("RESULT: PASS");
}

main();
