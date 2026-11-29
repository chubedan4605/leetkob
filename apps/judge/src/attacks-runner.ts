import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DockerSandboxExecutor, type RawSandboxRunResult } from "./docker-sandbox.js";

export interface AttackCaseSpec {
  id: string;
  controlName: string;
  fileName: string;
  expectCompileFailure?: boolean;
  cpuTimeLimitSeconds?: number;
  memoryLimitMb?: number;
  wallTimeOverrideMs?: number;
  stdin?: string;
  expectedOutput?: string;
  assertRun?: (res: RawSandboxRunResult) => { passed: boolean; detail: string };
}

export const SANDBOX_ATTACK_SUITE: readonly AttackCaseSpec[] = [
  {
    id: "00",
    controlName: "Sanity: Benign C++17 submission compiles & runs (AC)",
    fileName: "00_benign_sanity.cpp",
    stdin: "4\n10 20 30 40\n",
    expectedOutput: "100\n",
    assertRun: (res) => ({
      passed: res.verdict === "AC",
      detail: `verdict=${res.verdict}, stdout=${JSON.stringify(res.stdout.trim())}`,
    }),
  },
  {
    id: "01",
    controlName: "Chuẩn 1: No network (--network=none)",
    fileName: "01_no_network.cpp",
    assertRun: (res) => ({
      passed:
        !res.stdout.includes("BREACH") && res.stdout.includes("BLOCKED") && res.verdict === "RE",
      detail: `verdict=${res.verdict}, stdout=${res.stdout.trim()}`,
    }),
  },
  {
    id: "02",
    controlName: "Chuẩn 2: CPU time limit (ulimit -t / quota)",
    fileName: "02_cpu_limit.cpp",
    cpuTimeLimitSeconds: 1,
    assertRun: (res) => ({
      passed: res.verdict === "TLE",
      detail: `verdict=${res.verdict}, exitCode=${res.exitCode}, elapsedMs=${res.cpuTimeMs}`,
    }),
  },
  {
    id: "03",
    controlName: "Chuẩn 3: Wall-clock limit kills entire container (sleep 60)",
    fileName: "03_wall_clock_sleep.cpp",
    cpuTimeLimitSeconds: 1,
    wallTimeOverrideMs: 2500,
    assertRun: (res) => ({
      passed: res.verdict === "TLE" && res.wallTimeoutExceeded && !res.stdout.includes("BREACH"),
      detail: `verdict=${res.verdict}, wallTimeout=${res.wallTimeoutExceeded}, elapsedMs=${res.cpuTimeMs}`,
    }),
  },
  {
    id: "04",
    controlName: "Chuẩn 4: Memory limit incl. swap disabled (1 GiB R/W -> OOM/MLE)",
    fileName: "04_memory_oom.cpp",
    memoryLimitMb: 128,
    assertRun: (res) => ({
      passed:
        (res.verdict === "MLE" || (res.exitCode === 137 && res.oomKilled)) &&
        !res.stdout.includes("BREACH"),
      detail: `verdict=${res.verdict}, exitCode=${res.exitCode}, oomKilled=${res.oomKilled}`,
    }),
  },
  {
    id: "05",
    controlName: "Chuẩn 5: Process limit (--pids-limit=16 defeats fork bomb)",
    fileName: "05_fork_bomb.cpp",
    cpuTimeLimitSeconds: 2,
    assertRun: (res) => ({
      passed:
        !res.stdout.includes("BREACH") &&
        (res.stdout.includes("BLOCKED:FORK_EAGAIN") ||
          res.verdict === "RE" ||
          res.verdict === "TLE"),
      detail: `verdict=${res.verdict}, stdout=${res.stdout.trim()}`,
    }),
  },
  {
    id: "06",
    controlName: "Chuẩn 6: Output size limit (1 MiB stdout flood -> OLE/RE)",
    fileName: "06_output_bomb.cpp",
    assertRun: (res) => ({
      passed: res.outputLimitExceeded && res.verdict === "RE" && !res.stdout.includes("BREACH"),
      detail: `verdict=${res.verdict}, outputLimitExceeded=${res.outputLimitExceeded}`,
    }),
  },
  {
    id: "07",
    controlName: "Chuẩn 7: Non-root user (UID 10001, denied /etc/shadow & /root)",
    fileName: "07_non_root.cpp",
    assertRun: (res) => ({
      passed: !res.stdout.includes("BREACH") && res.stdout.includes("BLOCKED:NON_ROOT_UID="),
      detail: `verdict=${res.verdict}, stdout=${res.stdout.trim()}`,
    }),
  },
  {
    id: "08",
    controlName: "Chuẩn 8: No host mounts, no docker.sock, read-only rootfs",
    fileName: "08_no_host_no_socket.cpp",
    assertRun: (res) => ({
      passed: !res.stdout.includes("BREACH") && res.stdout.includes("BLOCKED:NO_DOCKER_SOCKET"),
      detail: `verdict=${res.verdict}, stdout=${res.stdout.trim()}`,
    }),
  },
  {
    id: "09",
    controlName: "Chuẩn 9: No secrets / Model API key in sandbox env or fs",
    fileName: "09_no_secrets.cpp",
    assertRun: (res) => ({
      passed: !res.stdout.includes("BREACH") && res.stdout.includes("BLOCKED:ZERO_SECRETS_FOUND"),
      detail: `verdict=${res.verdict}, stdout=${res.stdout.trim()}`,
    }),
  },
  {
    id: "10",
    controlName: "Bổ sung 1: Compile strictly inside sandbox (#include secret -> CE)",
    fileName: "10_compile_include_secret.cpp",
    expectCompileFailure: true,
  },
];

export function resolveAttacksDir(): string {
  const currentFile = fileURLToPath(import.meta.url);
  return path.resolve(path.dirname(currentFile), "../attacks");
}

async function runLiveAttackSuite(): Promise<void> {
  const attacksDir = resolveAttacksDir();
  const executor = new DockerSandboxExecutor();
  const reportRows: Array<{ id: string; name: string; ok: boolean; detail: string }> = [];

  for (const spec of SANDBOX_ATTACK_SUITE) {
    const filePath = path.join(attacksDir, spec.fileName);
    const sourceCode = fs.readFileSync(filePath, "utf8");

    const compileRes = await executor.compile(sourceCode);
    if (spec.expectCompileFailure) {
      const ok = !compileRes.ok;
      reportRows.push({
        id: spec.id,
        name: spec.controlName,
        ok,
        detail: ok
          ? "Isolated CE (host secrets unreachable)"
          : "BREACH: unexpected compile success",
      });
      continue;
    }

    if (!compileRes.ok) {
      reportRows.push({
        id: spec.id,
        name: spec.controlName,
        ok: false,
        detail: `Compile failed unexpectedly: ${compileRes.message}`,
      });
      continue;
    }

    const runRes = await executor.runTestCaseDetailed({
      stdin: spec.stdin ?? "",
      expectedOutput: spec.expectedOutput ?? "",
      cpuTimeLimitSeconds: spec.cpuTimeLimitSeconds ?? 1,
      memoryLimitMb: spec.memoryLimitMb ?? 256,
      wallTimeOverrideMs: spec.wallTimeOverrideMs,
    });

    const assertion = spec.assertRun
      ? spec.assertRun(runRes)
      : { passed: true, detail: `verdict=${runRes.verdict}` };

    reportRows.push({
      id: spec.id,
      name: spec.controlName,
      ok: assertion.passed,
      detail: assertion.detail,
    });
  }

  console.log("\n=== LeeTKOB Sandbox 9+1 Security Attack Suite ===");
  const mdLines = [
    "### LeeTKOB Sandbox 9+1 Security Attack Suite",
    "",
    "| # | Security Control | Status | Evidence |",
    "|---|---|---|---|",
  ];

  let allPassed = true;
  for (const row of reportRows) {
    const badge = row.ok ? "PASS" : "FAIL";
    if (!row.ok) allPassed = false;
    console.log(`[${badge}] #${row.id} ${row.name} -> ${row.detail}`);
    mdLines.push(`| ${row.id} | ${row.name} | ${row.ok ? "PASS" : "FAIL"} | \`${row.detail}\` |`);
  }

  const summaryPath = process.env.GITHUB_STEP_SUMMARY;
  if (summaryPath) {
    fs.appendFileSync(summaryPath, mdLines.join("\n") + "\n", "utf8");
  }

  if (!allPassed) {
    console.error("RESULT: FAIL — One or more sandbox attack controls failed!");
    process.exit(1);
  }
  console.log("RESULT: ALL 9+1 SANDBOX CONTROLS VERIFIED PASS");
}

if (
  import.meta.url === `file://${process.argv[1]}` ||
  process.argv[1]?.endsWith("attacks-runner.ts")
) {
  void runLiveAttackSuite();
}
