#!/usr/bin/env node
/**
 * Compares N repeated checker runs on the same dataset and reports:
 *  - Per-run False Positives, Recall (with valid verbatim evidence), and Unsure Rate
 *  - Number of (solution, constraint) pairs that changed verdict across runs
 *  - Lowest and highest Recall and Unsure Rate across runs
 *
 * Usage:
 *   node scripts/compare-runs.mjs --dataset apps/checker/dev_set run1.jsonl run2.jsonl run3.jsonl
 */
import fs from "node:fs";
import path from "node:path";

function parseArgs(argv) {
  let dataset = "";
  const files = [];
  for (let i = 2; i < argv.length; i++) {
    if (argv[i] === "--dataset" && argv[i + 1]) {
      dataset = argv[++i];
    } else {
      files.push(argv[i]);
    }
  }
  if (!dataset || files.length < 2) {
    console.error(
      "Usage: node scripts/compare-runs.mjs --dataset <dir> <pred1.jsonl> <pred2.jsonl> [...]",
    );
    process.exit(2);
  }
  return { dataset, files };
}

function readJsonl(filePath) {
  const raw = fs.readFileSync(filePath, "utf8").trim();
  if (!raw) return [];
  return raw
    .split(/\r?\n/)
    .filter((line) => line.trim().length > 0)
    .map((line) => JSON.parse(line));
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

function scoreRun(datasetDir, labels, predPath) {
  const preds = readJsonl(predPath);
  const predMap = new Map(preds.map((p) => [`${p.solution}::${p.constraint}`, p]));
  const verdicts = new Map();

  let falsePositives = 0;
  let totalViolations = 0;
  let truePositives = 0;
  let unsureCount = 0;

  for (const label of labels) {
    const key = `${label.solution}::${label.constraint}`;
    const pred = predMap.get(key) ?? { verdict: "unsure", evidence: [] };
    verdicts.set(key, pred.verdict);

    if (pred.verdict === "unsure") unsureCount++;
    if (label.verdict === "pass" && pred.verdict === "violation") falsePositives++;
    if (label.verdict === "violation") {
      totalViolations++;
      if (pred.verdict === "violation" && hasValidEvidence(datasetDir, label, pred)) {
        truePositives++;
      }
    }
  }

  return {
    file: predPath,
    totalPairs: labels.length,
    falsePositives,
    truePositives,
    totalViolations,
    recall: totalViolations === 0 ? 1.0 : truePositives / totalViolations,
    unsureCount,
    unsureRate: labels.length === 0 ? 0.0 : unsureCount / labels.length,
    verdicts,
  };
}

function main() {
  const { dataset, files } = parseArgs(process.argv);
  const labels = readJsonl(path.join(dataset, "labels.jsonl"));
  const runs = files.map((f) => scoreRun(dataset, labels, f));

  const changedPairs = [];
  for (const label of labels) {
    const key = `${label.solution}::${label.constraint}`;
    const seen = runs.map((r) => r.verdicts.get(key));
    if (new Set(seen).size > 1) {
      changedPairs.push({ key, verdicts: seen });
    }
  }

  const recalls = runs.map((r) => r.recall);
  const unsures = runs.map((r) => r.unsureRate);

  console.log("=== LeeTKOB Repeated-Run Comparison ===");
  runs.forEach((r, idx) => {
    console.log(
      `Run ${idx + 1} (${path.basename(r.file)}): FP=${r.falsePositives}, Recall=${(
        r.recall * 100
      ).toFixed(1)}% (${r.truePositives}/${r.totalViolations}), Unsure=${(
        r.unsureRate * 100
      ).toFixed(1)}% (${r.unsureCount}/${r.totalPairs})`,
    );
  });
  console.log(`Changed verdict pairs : ${changedPairs.length}/${labels.length}`);
  for (const item of changedPairs) {
    console.log(`  - ${item.key}: ${item.verdicts.join(" -> ")}`);
  }
  console.log(
    `Recall range          : min ${(Math.min(...recalls) * 100).toFixed(1)}% .. max ${(
      Math.max(...recalls) * 100
    ).toFixed(1)}%`,
  );
  console.log(
    `Unsure rate range     : min ${(Math.min(...unsures) * 100).toFixed(1)}% .. max ${(
      Math.max(...unsures) * 100
    ).toFixed(1)}%`,
  );
}

main();
