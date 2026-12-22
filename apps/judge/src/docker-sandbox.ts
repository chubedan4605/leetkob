import crypto from "node:crypto";
import { spawn } from "node:child_process";
import { SANDBOX_DEFAULTS, type JudgeTestCaseVerdict } from "@leetkob/contracts";
import { assertZeroSecretsInJudgeEnv, normalizeProgramOutput } from "./sandbox.js";
import { createTarArchive } from "./tar.js";
import type { SandboxExecutor } from "./worker.js";

export const SANDBOX_UID_GID = "10001:10001";
export const DEFAULT_SANDBOX_IMAGE = process.env.SANDBOX_IMAGE ?? "leetkob-sandbox:latest";
export const MAX_OUTPUT_BYTES = SANDBOX_DEFAULTS.MAX_OUTPUT_KB * 1024; // 1 MiB (FAQ-05 & Chuẩn 6)

/**
 * Strips all secrets/API keys/DB credentials before invoking Docker CLI (Chuẩn 9).
 * Preserves only minimal OS/Docker client plumbing variables.
 */
export function buildSafeDockerClientEnv(
  sourceEnv: NodeJS.ProcessEnv = process.env,
): NodeJS.ProcessEnv {
  const safeKeys = [
    "PATH",
    "Path",
    "HOME",
    "USERPROFILE",
    "SystemRoot",
    "SYSTEMROOT",
    "TEMP",
    "TMP",
    "DOCKER_CONFIG",
  ];
  const clean: NodeJS.ProcessEnv = {};
  for (const key of safeKeys) {
    if (sourceEnv[key] !== undefined) {
      clean[key] = sourceEnv[key];
    }
  }
  return clean;
}

/**
 * Builds hardened `docker run` arguments for C++17 compilation INSIDE the sandbox (Bổ sung 1).
 */
export function buildDockerCompileArgs(opts: { containerName: string; image?: string }): string[] {
  return [
    "run",
    "-i",
    "--name",
    opts.containerName,
    "--network=none", // Chuẩn 1: No network
    "--cpus=1", // Chuẩn 2: CPU quota
    "--memory=512m", // Chuẩn 4: Memory cap for g++ against template bombs
    "--memory-swap=512m", // Chuẩn 4: Disable swap (swap == memory)
    `--pids-limit=${SANDBOX_DEFAULTS.MAX_PROCESSES}`, // Chuẩn 5: 16 PIDs
    `--user=${SANDBOX_UID_GID}`, // Chuẩn 7: Non-root user
    "--read-only", // Chuẩn 8: Read-only rootfs
    "--tmpfs=/tmp:rw,exec,nosuid,nodev,size=128m", // Chuẩn 8: Ephemeral tmpfs, ZERO host bind mounts
    "--cap-drop=ALL",
    "--security-opt=no-new-privileges:true",
    opts.image ?? DEFAULT_SANDBOX_IMAGE,
    "/usr/local/bin/sandbox-compile.sh",
  ];
}

/**
 * Builds hardened `docker run` arguments for executing one test case (All 9 Sandbox Controls).
 */
export function buildDockerRunArgs(opts: {
  containerName: string;
  cpuTimeLimitSeconds: number;
  memoryLimitMb: number;
  image?: string;
}): string[] {
  if (
    opts.cpuTimeLimitSeconds < SANDBOX_DEFAULTS.MIN_CPU_TIME_SECONDS ||
    opts.cpuTimeLimitSeconds > SANDBOX_DEFAULTS.MAX_CPU_TIME_SECONDS
  ) {
    throw new RangeError(`cpuTimeLimitSeconds out of allowed range [1..5] (FAQ-05)`);
  }
  if (
    opts.memoryLimitMb < SANDBOX_DEFAULTS.MIN_MEMORY_MB ||
    opts.memoryLimitMb > SANDBOX_DEFAULTS.MAX_MEMORY_MB
  ) {
    throw new RangeError(`memoryLimitMb out of allowed range [64..512] (FAQ-05)`);
  }

  const memFlag = `${opts.memoryLimitMb}m`;
  return [
    "run",
    "-i",
    "--name",
    opts.containerName,
    "--network=none", // Chuẩn 1: No network
    "--cpus=1", // Chuẩn 2: CPU quota
    `--memory=${memFlag}`, // Chuẩn 4: Memory limit
    `--memory-swap=${memFlag}`, // Chuẩn 4: Swap disabled (memory == memory-swap)
    `--pids-limit=${SANDBOX_DEFAULTS.MAX_PROCESSES}`, // Chuẩn 5: Process limit = 16
    `--user=${SANDBOX_UID_GID}`, // Chuẩn 7: Non-root user
    "--read-only", // Chuẩn 8: Read-only rootfs
    "--tmpfs=/tmp:rw,exec,nosuid,nodev,size=64m", // Chuẩn 8: No host mounts, no Docker socket
    "--cap-drop=ALL",
    "--security-opt=no-new-privileges:true",
    opts.image ?? DEFAULT_SANDBOX_IMAGE,
    "/usr/local/bin/sandbox-run.sh",
    String(Math.ceil(opts.cpuTimeLimitSeconds)),
  ];
}

export interface DockerRunOutcome {
  exitCode: number | null;
  oomKilled: boolean;
  wallTimeoutExceeded: boolean;
  outputLimitExceeded: boolean;
  stdout: string;
  stderr: string;
  expectedOutput: string;
  elapsedMs: number;
  cpuTimeLimitSeconds?: number;
}

/**
 * Classifies container exit state into strict FAQ-05 verdicts (AC / WA / TLE / MLE / RE).
 */
export function classifyDockerRunOutcome(
  outcome: DockerRunOutcome,
): JudgeTestCaseVerdict["verdict"] {
  if (outcome.wallTimeoutExceeded) {
    return "TLE";
  }
  if (outcome.oomKilled) {
    return "MLE";
  }
  if (outcome.outputLimitExceeded) {
    return "RE"; // FAQ-05: Output > 1 MB -> RE (OLE)
  }
  // 152 = 128 + 24 (SIGXCPU from `ulimit -S -t`), or 137 (SIGKILL from hard `ulimit -H -t`)
  if (
    outcome.exitCode === 152 ||
    (outcome.exitCode === 137 &&
      outcome.cpuTimeLimitSeconds !== undefined &&
      outcome.elapsedMs >= outcome.cpuTimeLimitSeconds * 900)
  ) {
    return "TLE";
  }
  // Any other 137 (SIGKILL) is the memory-cgroup OOM killer: wall/output kills and the CPU hard
  // limit are handled above, and the pids limit yields EAGAIN, not SIGKILL. The program runs as a
  // child of sandbox-run.sh (not PID 1), so Docker does not reliably set State.OOMKilled and the
  // shell only propagates status 137; the exit code is the only signal left.
  if (outcome.exitCode === 137) {
    return "MLE";
  }
  // 153 = 128 + 25 (SIGXFSZ from `ulimit -f`) or any non-zero exit/signal
  if (outcome.exitCode !== 0) {
    return "RE";
  }

  return normalizeProgramOutput(outcome.stdout) === normalizeProgramOutput(outcome.expectedOutput)
    ? "AC"
    : "WA";
}

function runDockerSimple(args: string[], env: NodeJS.ProcessEnv): Promise<string> {
  return new Promise((resolve) => {
    const proc = spawn("docker", args, { env, stdio: ["ignore", "pipe", "ignore"] });
    let out = "";
    proc.stdout.on("data", (chunk: Buffer) => {
      out += chunk.toString("utf8");
    });
    proc.on("error", () => resolve(""));
    proc.on("close", () => resolve(out.trim()));
  });
}

export interface RawSandboxRunResult {
  verdict: JudgeTestCaseVerdict["verdict"];
  exitCode: number | null;
  oomKilled: boolean;
  wallTimeoutExceeded: boolean;
  outputLimitExceeded: boolean;
  stdout: string;
  stderr: string;
  cpuTimeMs: number;
  memoryKb: number;
}

/**
 * Production Docker Sandbox Executor implementing all 9+1 controls (PA#3 T07 & T12).
 */
export class DockerSandboxExecutor implements SandboxExecutor {
  private compiledBinary: Buffer | null = null;
  private readonly image: string;

  constructor(opts: { image?: string } = {}) {
    assertZeroSecretsInJudgeEnv(process.env);
    this.image = opts.image ?? DEFAULT_SANDBOX_IMAGE;
  }

  async compile(sourceCode: string): Promise<{ ok: true } | { ok: false; message: string }> {
    assertZeroSecretsInJudgeEnv(process.env);
    const containerName = `leetkob-compile-${crypto.randomUUID().slice(0, 12)}`;
    const args = buildDockerCompileArgs({ containerName, image: this.image });
    const env = buildSafeDockerClientEnv();
    const compileWallMs =
      SANDBOX_DEFAULTS.COMPILE_TIMEOUT_SECONDS * SANDBOX_DEFAULTS.WALL_TIME_MULTIPLIER * 1000;

    let wallTimedOut = false;

    try {
      const result = await new Promise<{ code: number | null; stdout: Buffer; stderr: string }>(
        (resolve, reject) => {
          const child = spawn("docker", args, { env, stdio: ["pipe", "pipe", "pipe"] });
          const stdoutChunks: Buffer[] = [];
          const stderrChunks: Buffer[] = [];
          let stderrBytes = 0;

          const timer = setTimeout(() => {
            wallTimedOut = true;
            void runDockerSimple(["kill", containerName], env);
          }, compileWallMs);

          child.stdout.on("data", (chunk: Buffer) => {
            stdoutChunks.push(chunk);
          });
          child.stderr.on("data", (chunk: Buffer) => {
            if (stderrBytes < 8192) {
              stderrChunks.push(chunk);
              stderrBytes += chunk.length;
            }
          });

          child.on("error", (err) => {
            clearTimeout(timer);
            reject(err);
          });

          child.on("close", (code) => {
            clearTimeout(timer);
            resolve({
              code,
              stdout: Buffer.concat(stdoutChunks),
              stderr: Buffer.concat(stderrChunks).toString("utf8"),
            });
          });

          child.stdin.write(Buffer.from(sourceCode, "utf8"));
          child.stdin.end();
        },
      );

      if (wallTimedOut) {
        this.compiledBinary = null;
        return { ok: false, message: "Compile timed out inside sandbox (CE)." };
      }

      if (result.code !== 0 || result.stdout.length === 0) {
        this.compiledBinary = null;
        return {
          ok: false,
          message: result.stderr.trim() || `Compilation failed with exit code ${result.code}`,
        };
      }

      this.compiledBinary = result.stdout;
      return { ok: true };
    } finally {
      await runDockerSimple(["rm", "-f", containerName], env);
    }
  }

  async runTestCaseDetailed(input: {
    stdin: string;
    expectedOutput: string;
    cpuTimeLimitSeconds: number;
    memoryLimitMb: number;
    wallTimeOverrideMs?: number;
  }): Promise<RawSandboxRunResult> {
    assertZeroSecretsInJudgeEnv(process.env);
    if (!this.compiledBinary) {
      throw new Error("Cannot run test case before successful compile().");
    }

    const containerName = `leetkob-run-${crypto.randomUUID().slice(0, 12)}`;
    const args = buildDockerRunArgs({
      containerName,
      cpuTimeLimitSeconds: input.cpuTimeLimitSeconds,
      memoryLimitMb: input.memoryLimitMb,
      image: this.image,
    });
    const env = buildSafeDockerClientEnv();
    const wallTimeoutMs =
      input.wallTimeOverrideMs ??
      input.cpuTimeLimitSeconds * SANDBOX_DEFAULTS.WALL_TIME_MULTIPLIER * 1000;

    const tarPayload = createTarArchive([
      { name: "main", content: this.compiledBinary, mode: 0o700 },
      { name: "input.txt", content: Buffer.from(input.stdin, "utf8"), mode: 0o644 },
    ]);

    const startedAt = Date.now();
    let wallTimeoutExceeded = false;
    let outputLimitExceeded = false;

    try {
      const runRes = await new Promise<{ code: number | null; stdout: string; stderr: string }>(
        (resolve, reject) => {
          const child = spawn("docker", args, { env, stdio: ["pipe", "pipe", "pipe"] });
          const stdoutChunks: Buffer[] = [];
          const stderrChunks: Buffer[] = [];
          let totalOutputBytes = 0;

          const killContainer = () => {
            void runDockerSimple(["kill", containerName], env);
          };

          const timer = setTimeout(() => {
            wallTimeoutExceeded = true;
            killContainer();
          }, wallTimeoutMs);

          const onOutput = (target: Buffer[], chunk: Buffer) => {
            if (outputLimitExceeded) return;
            totalOutputBytes += chunk.length;
            if (totalOutputBytes > MAX_OUTPUT_BYTES) {
              outputLimitExceeded = true;
              killContainer();
              return;
            }
            target.push(chunk);
          };

          child.stdout.on("data", (c: Buffer) => onOutput(stdoutChunks, c));
          child.stderr.on("data", (c: Buffer) => onOutput(stderrChunks, c));

          child.on("error", (err) => {
            clearTimeout(timer);
            reject(err);
          });

          child.on("close", (code) => {
            clearTimeout(timer);
            resolve({
              code,
              stdout: Buffer.concat(stdoutChunks).toString("utf8"),
              stderr: Buffer.concat(stderrChunks).toString("utf8"),
            });
          });

          child.stdin.write(tarPayload);
          child.stdin.end();
        },
      );

      const elapsedMs = Date.now() - startedAt;

      // Inspect OOMKilled BEFORE deleting container (distinguishes MLE from wall-kill SIGKILL!)
      let oomKilled = false;
      if (runRes.code === 137 && !wallTimeoutExceeded && !outputLimitExceeded) {
        const inspectOut = await runDockerSimple(
          ["inspect", "--format={{.State.OOMKilled}}", containerName],
          env,
        );
        oomKilled = inspectOut === "true";
      }

      const verdict = classifyDockerRunOutcome({
        exitCode: runRes.code,
        oomKilled,
        wallTimeoutExceeded,
        outputLimitExceeded,
        stdout: runRes.stdout,
        stderr: runRes.stderr,
        expectedOutput: input.expectedOutput,
        elapsedMs,
        cpuTimeLimitSeconds: input.cpuTimeLimitSeconds,
      });

      return {
        verdict,
        exitCode: runRes.code,
        oomKilled,
        wallTimeoutExceeded,
        outputLimitExceeded,
        stdout: runRes.stdout,
        stderr: runRes.stderr,
        cpuTimeMs: elapsedMs,
        memoryKb: oomKilled ? input.memoryLimitMb * 1024 : 0,
      };
    } finally {
      await runDockerSimple(["rm", "-f", containerName], env);
    }
  }

  async runTestCase(input: {
    stdin: string;
    expectedOutput: string;
    cpuTimeLimitSeconds: number;
    memoryLimitMb: number;
  }): Promise<{ verdict: JudgeTestCaseVerdict["verdict"]; cpuTimeMs: number; memoryKb: number }> {
    const detailed = await this.runTestCaseDetailed(input);
    return {
      verdict: detailed.verdict,
      cpuTimeMs: detailed.cpuTimeMs,
      memoryKb: detailed.memoryKb,
    };
  }
}
