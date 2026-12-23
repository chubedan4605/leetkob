#!/usr/bin/env node
/**
 * LeeTKOB PA#5 — Submission Archive Packager & Auditor (PA5-T23 / PA5-T24)
 *
 * Packages `.git/` + all tracked files + untracked `ACCESS.md` into:
 *   ../SUBMIT_PA5/23120279-23120321-23120322_<total>.zip
 *
 * Enforces every Rubric "What you hand in" & "How to submit" guard:
 *   1. `ACCESS.md` MUST exist on disk AND MUST NOT be tracked in git (`git ls-files ACCESS.md` == empty).
 *   2. Zero secret files (`.env`, `marking.env`, `*.pem`, `node_modules`) inside tracked files or zip.
 *   3. `PA5.md` and `SELF_ASSESSMENT_REPORT.md` MUST exist; they, `load/RESULT.md`, `AI-LOG.md` and every
 *      tracked file under `docs/postmortem/` MUST contain zero `[[FILL` markers (or the old FILL_ / INSERT_ / PENDING_ forms).
 *   4. Verifies `pa5` git tag exists and HEAD == pa5 (`--allow-untagged` skips only this; the zip is then NOT a
 *      valid submission). The dirty-tree check always applies, except with `--dry-run`.
 *
 * Usage:
 *   node scripts/build-pa5-submission.mjs [--total=96] [--allow-untagged] [--dry-run]
 */

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..");
const TEAM_PREFIX = "23120279-23120321-23120322";

function git(args) {
  return execFileSync("git", args, { cwd: REPO_ROOT, encoding: "utf8" }).trim();
}

function parseArgs(argv) {
  const opts = { total: null, allowUntagged: false, dryRun: false };
  for (const arg of argv.slice(2)) {
    if (arg === "--allow-untagged") opts.allowUntagged = true;
    else if (arg === "--dry-run") opts.dryRun = true;
    else if (arg.startsWith("--total=")) opts.total = arg.slice("--total=".length).trim();
  }
  return opts;
}

function fail(msg) {
  console.error(`[build-pa5-submission] ERROR: ${msg}`);
  process.exit(1);
}

function main() {
  const opts = parseArgs(process.argv);

  // 1. Verify ACCESS.md is present on disk AND strictly NOT tracked in git
  const accessPath = path.join(REPO_ROOT, "ACCESS.md");
  const trackedAccess = git(["ls-files", "ACCESS.md"]);
  if (trackedAccess.length > 0) {
    fail("ACCESS.md is tracked in git! Remove it with `git rm --cached ACCESS.md` immediately.");
  }
  const historyAccess = git(["log", "--all", "--oneline", "--", "ACCESS.md"]);
  if (historyAccess.length > 0) {
    fail("ACCESS.md appears in git history! Scrub it before handing in.");
  }
  if (!fs.existsSync(accessPath)) {
    fail("ACCESS.md does not exist at repo root. Create it (untracked) before packaging.");
  }

  // 2. Verify zero forbidden secret files are tracked in git
  const allTracked = git(["ls-files"]).split(/\r?\n/).filter(Boolean);
  const forbiddenTracked = allTracked.filter(
    (f) =>
      (/(^|\/)(\.env(\..+)?|marking\.env|.*\.pem|ACCESS\.md|GOAL\.md|LESSONS\.md|HANDOFF\.md|DEBT\.md)$/i.test(
        f,
      ) ||
        /(^|\/)(node_modules|dist|\.venv|out|\.deploy)\//.test(f)) &&
      !f.endsWith(".env.example"),
  );
  if (forbiddenTracked.length > 0) {
    fail(`Forbidden files are tracked in git: ${forbiddenTracked.join(", ")}`);
  }

  // 2b. The zip copies tracked files from disk, so they must match HEAD (the pa5 tag).
  const dirty = git(["status", "--porcelain", "--untracked-files=no"]);
  if (dirty.length > 0 && !opts.dryRun) {
    fail(`Working tree has uncommitted changes to tracked files:\n${dirty}`);
  }

  // 3. Required docs must exist; every hand-in doc that can carry markers must have none left.
  for (const doc of ["PA5.md", "SELF_ASSESSMENT_REPORT.md"]) {
    if (!fs.existsSync(path.join(REPO_ROOT, doc))) fail(`Missing required hand-in file: ${doc}`);
  }
  const markerDocs = [
    "PA5.md",
    "SELF_ASSESSMENT_REPORT.md",
    "load/RESULT.md",
    "AI-LOG.md",
    ...allTracked.filter((f) => f.startsWith("docs/postmortem/")),
  ];
  const markerRe = /\[\[FILL|\[(FILL_|INSERT_|PENDING_)/;
  for (const doc of markerDocs) {
    const docPath = path.join(REPO_ROOT, doc);
    if (!fs.existsSync(docPath)) continue;
    const lines = fs.readFileSync(docPath, "utf8").split(/\r?\n/);
    const idx = lines.findIndex((l) => markerRe.test(l));
    if (idx >= 0 && !opts.dryRun) {
      fail(
        `${doc}:${idx + 1} still contains an unfinished placeholder: ${lines[idx].trim().slice(0, 120)}`,
      );
    }
  }

  // 4. Verify `pa5` tag exists and matches HEAD
  if (opts.allowUntagged) {
    console.warn(
      "[build-pa5-submission] WARNING: --allow-untagged skips the pa5 tag / HEAD check. " +
        "The resulting zip is NOT a valid submission.",
    );
  } else {
    const pa5Tag = git(["tag", "-l", "pa5"]);
    if (!pa5Tag) {
      fail(
        "Git tag `pa5` does not exist yet. Tag `pa5` first (--allow-untagged is for a dry run only).",
      );
    }
    const headSha = git(["rev-parse", "HEAD"]);
    const tagSha = git(["rev-parse", "pa5^{commit}"]);
    if (headSha !== tagSha) {
      fail(`HEAD (${headSha}) does not match tag pa5 (${tagSha}). Checkout pa5 before packaging.`);
    }
  }

  // 5. Resolve <total> from --total or SELF_ASSESSMENT_REPORT.md
  let total = opts.total;
  if (!total) {
    const sar = fs.readFileSync(path.join(REPO_ROOT, "SELF_ASSESSMENT_REPORT.md"), "utf8");
    const m =
      sar.match(/\*\*Total\*\*.*?(\d{1,3})\s*\/\s*100/i) ??
      sar.match(/Total\s*\|\s*\*\*(\d{1,3})\*\*/i);
    total = m ? m[1] : null;
  }
  if (!total || !/^\d{1,3}$/.test(total)) {
    fail("Could not determine self-assessment total. Pass --total=<0..100>.");
  }

  const outDir = path.resolve(REPO_ROOT, "..", "SUBMIT_PA5");
  const zipName = `${TEAM_PREFIX}_${total}.zip`;
  const zipPath = path.join(outDir, zipName);

  console.log(`[build-pa5-submission] Pre-flight checks PASSED.`);
  console.log(
    `[build-pa5-submission] Tracked files: ${allTracked.length} + .git/ + ACCESS.md (untracked)`,
  );
  console.log(`[build-pa5-submission] Target archive: ${zipPath}`);

  if (opts.dryRun) {
    console.log("[build-pa5-submission] --dry-run set; skipping archive creation.");
    return;
  }

  fs.mkdirSync(outDir, { recursive: true });
  const stageDir = path.join(outDir, `_stage_${Date.now()}`);
  fs.mkdirSync(stageDir, { recursive: true });

  try {
    // Copy .git/ cleanly
    fs.cpSync(path.join(REPO_ROOT, ".git"), path.join(stageDir, ".git"), { recursive: true });
    // Copy every tracked file
    for (const rel of allTracked) {
      const src = path.join(REPO_ROOT, rel);
      const dst = path.join(stageDir, rel);
      fs.mkdirSync(path.dirname(dst), { recursive: true });
      fs.copyFileSync(src, dst);
    }
    // Copy untracked ACCESS.md into root of submission archive
    fs.copyFileSync(accessPath, path.join(stageDir, "ACCESS.md"));

    if (fs.existsSync(zipPath)) fs.unlinkSync(zipPath);

    if (process.platform === "win32") {
      execFileSync(
        "powershell",
        [
          "-NoProfile",
          "-Command",
          `Compress-Archive -Path '${stageDir}\\*' -DestinationPath '${zipPath}' -Force`,
        ],
        { stdio: "inherit" },
      );
    } else {
      execFileSync("zip", ["-rq", zipPath, "."], { cwd: stageDir, stdio: "inherit" });
    }

    const sizeMb = (fs.statSync(zipPath).size / (1024 * 1024)).toFixed(2);
    console.log(`[build-pa5-submission] SUCCESS: Created ${zipPath} (${sizeMb} MB)`);
  } finally {
    fs.rmSync(stageDir, { recursive: true, force: true });
  }
}

main();
