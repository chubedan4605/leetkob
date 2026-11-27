import { SANDBOX_DEFAULTS, type JudgeTestCaseVerdict } from "@leetkob/contracts";

/**
 * Forbidden environment variables inside the Judge Trust Boundary (Brief Section 5 & AGENTS.md).
 * Judge must NEVER hold LLM API keys, DB credentials, JWT secrets, or Docker socket pointers.
 */
const FORBIDDEN_SECRET_PATTERNS = [
  /^GEMINI_API_KEY$/i,
  /^LLM_API_KEY$/i,
  /^OPENAI_API_KEY$/i,
  /^DATABASE_URL$/i,
  /^JWT_.*SECRET$/i,
  /^DOCKER_HOST$/i,
];

export function assertZeroSecretsInJudgeEnv(env: NodeJS.ProcessEnv): void {
  for (const key of Object.keys(env)) {
    if (env[key] && FORBIDDEN_SECRET_PATTERNS.some((rx) => rx.test(key))) {
      throw new Error(
        `SECURITY VIOLATION: Forbidden secret/socket variable '${key}' detected in Judge environment!`,
      );
    }
  }
}

export function buildCleanChildEnv(): Record<string, string> {
  return {
    PATH: "/usr/local/bin:/usr/bin:/bin",
    LANG: "C.UTF-8",
  };
}

/**
 * Builds `isolate` arguments for compiling student C++17 source inside the sandbox.
 * Theo FAQ-05: `g++ -std=c++17 -O2`, 10s compile timeout, max 16 processes.
 */
export function buildIsolateCompileArgs(boxId: number, metaFilePath: string): string[] {
  return [
    `--box-id=${boxId}`,
    "--cg",
    `--time=${SANDBOX_DEFAULTS.COMPILE_TIMEOUT_SECONDS}`,
    `--wall-time=${SANDBOX_DEFAULTS.COMPILE_TIMEOUT_SECONDS * SANDBOX_DEFAULTS.WALL_TIME_MULTIPLIER}`,
    "--cg-mem=524288", // 512 MB cap for compiler against template bombs
    `--processes=${SANDBOX_DEFAULTS.MAX_PROCESSES}`,
    "--fsize=16384", // 16 MB max binary size
    "--env=PATH=/usr/bin:/bin",
    `--meta=${metaFilePath}`,
    "--stderr=compile.err",
    "--run",
    "--",
    "/usr/bin/g++",
    "-std=c++17",
    "-O2",
    "main.cpp",
    "-o",
    "main",
  ];
}

/**
 * Builds `isolate` arguments for executing one test case inside the sandbox.
 * Theo FAQ-05:
 * - No `--share-net` => completely isolated network namespace (no egress/ingress).
 * - `--cg` + `--cg-mem` => strict memory limit with distinct MLE detection.
 * - `--processes=16` => defeats fork/thread bombs.
 * - `--fsize=1024` => 1 MB output cap (`SIGXFSZ` -> `RE`).
 */
export function buildIsolateRunArgs(opts: {
  boxId: number;
  cpuTimeSeconds: number;
  memoryLimitMb: number;
  metaFilePath: string;
}): string[] {
  if (
    opts.cpuTimeSeconds < SANDBOX_DEFAULTS.MIN_CPU_TIME_SECONDS ||
    opts.cpuTimeSeconds > SANDBOX_DEFAULTS.MAX_CPU_TIME_SECONDS
  ) {
    throw new RangeError(
      `cpuTimeSeconds (${opts.cpuTimeSeconds}) out of allowed range [1..5] (FAQ-05)`,
    );
  }
  if (
    opts.memoryLimitMb < SANDBOX_DEFAULTS.MIN_MEMORY_MB ||
    opts.memoryLimitMb > SANDBOX_DEFAULTS.MAX_MEMORY_MB
  ) {
    throw new RangeError(
      `memoryLimitMb (${opts.memoryLimitMb}) out of allowed range [64..512] (FAQ-05)`,
    );
  }

  const wallTimeSeconds = opts.cpuTimeSeconds * SANDBOX_DEFAULTS.WALL_TIME_MULTIPLIER;
  const memoryKb = opts.memoryLimitMb * 1024;

  return [
    `--box-id=${opts.boxId}`,
    "--cg",
    `--time=${opts.cpuTimeSeconds}`,
    `--wall-time=${wallTimeSeconds}`,
    `--cg-mem=${memoryKb}`,
    `--processes=${SANDBOX_DEFAULTS.MAX_PROCESSES}`,
    `--fsize=${SANDBOX_DEFAULTS.MAX_OUTPUT_KB}`,
    "--env=PATH=/usr/bin:/bin",
    "--stdin=input.txt",
    "--stdout=output.txt",
    "--stderr=stderr.txt",
    `--meta=${opts.metaFilePath}`,
    "--run",
    "--",
    "./main",
  ];
}

export interface IsolateMeta {
  status?: "RE" | "SG" | "TO" | "XX";
  exitcode?: number;
  exitsig?: number;
  time?: number;
  wallTime?: number;
  cgMemKb?: number;
  cgOomKilled?: boolean;
  message?: string;
}

export function parseIsolateMeta(rawMeta: string): IsolateMeta {
  const meta: IsolateMeta = {};
  for (const line of rawMeta.split(/\r?\n/)) {
    const idx = line.indexOf(":");
    if (idx === -1) continue;
    const key = line.slice(0, idx).trim();
    const val = line.slice(idx + 1).trim();

    switch (key) {
      case "status":
        if (val === "RE" || val === "SG" || val === "TO" || val === "XX") meta.status = val;
        break;
      case "exitcode":
        meta.exitcode = Number(val);
        break;
      case "exitsig":
        meta.exitsig = Number(val);
        break;
      case "time":
        meta.time = Number(val);
        break;
      case "time-wall":
        meta.wallTime = Number(val);
        break;
      case "cg-mem":
        meta.cgMemKb = Number(val);
        break;
      case "cg-oom-killed":
        meta.cgOomKilled = val === "1";
        break;
      case "message":
        meta.message = val;
        break;
    }
  }
  return meta;
}

export function normalizeProgramOutput(text: string): string {
  return text
    .split(/\r?\n/)
    .map((line) => line.trimEnd())
    .join("\n")
    .trimEnd();
}

/**
 * Maps `isolate` execution metadata + stdout comparison into FAQ-05 Judge verdicts.
 */
export function evaluateRunVerdict(opts: {
  meta: IsolateMeta;
  memoryLimitMb: number;
  actualStdout: string;
  expectedStdout: string;
}): JudgeTestCaseVerdict["verdict"] {
  const memoryLimitKb = opts.memoryLimitMb * 1024;

  if (
    opts.meta.cgOomKilled ||
    (opts.meta.cgMemKb !== undefined && opts.meta.cgMemKb >= memoryLimitKb)
  ) {
    return "MLE";
  }

  if (opts.meta.status === "TO") {
    return "TLE";
  }

  if (opts.meta.status === "RE" || opts.meta.status === "SG" || opts.meta.status === "XX") {
    // Includes SIGXFSZ (signal 25) when output exceeds 1 MB (FAQ-05 -> RE), fork bomb EAGAIN, segfault
    return "RE";
  }

  if (opts.meta.exitcode !== undefined && opts.meta.exitcode !== 0) {
    return "RE";
  }

  const normalizedActual = normalizeProgramOutput(opts.actualStdout);
  const normalizedExpected = normalizeProgramOutput(opts.expectedStdout);

  return normalizedActual === normalizedExpected ? "AC" : "WA";
}
