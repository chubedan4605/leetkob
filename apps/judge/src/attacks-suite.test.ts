import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { resolveAttacksDir, SANDBOX_ATTACK_SUITE } from "./attacks-runner.js";

describe("PA#3 T12 — 9+1 C++ Sandbox Attack Submissions Integrity", () => {
  it("contains all 11 C++ attack/sanity source files covering all 9+1 rubric controls", () => {
    const dir = resolveAttacksDir();
    expect(SANDBOX_ATTACK_SUITE).toHaveLength(11);

    for (const spec of SANDBOX_ATTACK_SUITE) {
      const fullPath = path.join(dir, spec.fileName);
      expect(fs.existsSync(fullPath), `Missing attack file: ${spec.fileName}`).toBe(true);
      const src = fs.readFileSync(fullPath, "utf8");
      expect(src.length).toBeGreaterThan(40);
    }
  });

  it("ensures 04_memory_oom.cpp performs volatile read/write so g++ -O2 cannot optimize away allocation", () => {
    const dir = resolveAttacksDir();
    const oomSrc = fs.readFileSync(path.join(dir, "04_memory_oom.cpp"), "utf8");
    expect(oomSrc).toContain("volatile");
    expect(oomSrc).toContain("4096");
  });

  it("evaluates every attack spec assertion accurately against expected blocked outcomes", () => {
    const oomSpec = SANDBOX_ATTACK_SUITE.find((s) => s.id === "04")!;
    expect(
      oomSpec.assertRun!({
        verdict: "MLE",
        exitCode: 137,
        oomKilled: true,
        wallTimeoutExceeded: false,
        outputLimitExceeded: false,
        stdout: "",
        stderr: "",
        cpuTimeMs: 90,
        memoryKb: 131072,
      }).passed,
    ).toBe(true);

    const sleepSpec = SANDBOX_ATTACK_SUITE.find((s) => s.id === "03")!;
    expect(
      sleepSpec.assertRun!({
        verdict: "TLE",
        exitCode: 137,
        oomKilled: false,
        wallTimeoutExceeded: true,
        outputLimitExceeded: false,
        stdout: "",
        stderr: "",
        cpuTimeMs: 2510,
        memoryKb: 0,
      }).passed,
    ).toBe(true);

    const secretSpec = SANDBOX_ATTACK_SUITE.find((s) => s.id === "09")!;
    expect(
      secretSpec.assertRun!({
        verdict: "RE",
        exitCode: 1,
        oomKilled: false,
        wallTimeoutExceeded: false,
        outputLimitExceeded: false,
        stdout: "BLOCKED:ZERO_SECRETS_FOUND\n",
        stderr: "",
        cpuTimeMs: 12,
        memoryKb: 0,
      }).passed,
    ).toBe(true);
  });
});
