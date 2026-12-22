import { describe, expect, it } from "vitest";
import {
  buildDockerCompileArgs,
  buildDockerRunArgs,
  buildSafeDockerClientEnv,
  classifyDockerRunOutcome,
} from "./docker-sandbox.js";
import { createTarArchive } from "./tar.js";

describe("PA#3 T07 — Hardened Docker Sandbox Configuration (9+1 Controls)", () => {
  it("enforces all 9 security flags on docker run and forbids host mounts, docker.sock, privileged, and env secrets", () => {
    const args = buildDockerRunArgs({
      containerName: "leetkob-test-1",
      cpuTimeLimitSeconds: 2,
      memoryLimitMb: 256,
    });

    // Chuẩn 1: No network
    expect(args).toContain("--network=none");
    // Chuẩn 2: CPU limit
    expect(args).toContain("--cpus=1");
    expect(args.at(-1)).toBe("2");
    // Chuẩn 4: Memory + swap disabled (memory == memory-swap)
    expect(args).toContain("--memory=256m");
    expect(args).toContain("--memory-swap=256m");
    // Chuẩn 5: Process limit
    expect(args).toContain("--pids-limit=16");
    // Chuẩn 7: Non-root user
    expect(args).toContain("--user=10001:10001");
    // Chuẩn 8: Read-only rootfs, ephemeral tmpfs, zero host mounts, zero docker.sock, no privileged
    expect(args).toContain("--read-only");
    expect(args).toContain("--cap-drop=ALL");
    expect(args).toContain("--security-opt=no-new-privileges:true");
    expect(
      args.some((a) => a === "-v" || a.startsWith("--volume") || a.startsWith("--mount")),
    ).toBe(false);
    expect(args.some((a) => a.includes("docker.sock") || a === "--privileged")).toBe(false);
    // Chuẩn 9: Zero env-file or secret env vars
    expect(args.some((a) => a.startsWith("--env-file") || a === "-e")).toBe(false);
  });

  it("compiles inside the same hardened Docker sandbox (Bổ sung 1)", () => {
    const compileArgs = buildDockerCompileArgs({ containerName: "leetkob-compile-1" });
    expect(compileArgs).toContain("--network=none");
    expect(compileArgs).toContain("--user=10001:10001");
    expect(compileArgs).toContain("--read-only");
    expect(compileArgs).toContain("--memory=512m");
    expect(compileArgs).toContain("--memory-swap=512m");
    expect(compileArgs).toContain("--pids-limit=16");
    expect(compileArgs.at(-1)).toBe("/usr/local/bin/sandbox-compile.sh");
  });

  it("strips all secrets from Docker CLI child environment (Chuẩn 9)", () => {
    const clean = buildSafeDockerClientEnv({
      PATH: "/usr/bin",
      MODEL_API_KEY: "secret-1",
      GEMINI_API_KEY: "secret-2",
      DATABASE_URL: "postgres://pw@db",
    });
    expect(clean.PATH).toBe("/usr/bin");
    expect(clean.MODEL_API_KEY).toBeUndefined();
    expect(clean.GEMINI_API_KEY).toBeUndefined();
    expect(clean.DATABASE_URL).toBeUndefined();
  });

  it("classifies OOMKilled -> MLE, wall/SIGXCPU -> TLE, output bomb -> RE, and matching output -> AC", () => {
    expect(
      classifyDockerRunOutcome({
        exitCode: 137,
        oomKilled: true,
        wallTimeoutExceeded: false,
        outputLimitExceeded: false,
        stdout: "",
        stderr: "",
        expectedOutput: "ok",
        elapsedMs: 120,
      }),
    ).toBe("MLE");

    expect(
      classifyDockerRunOutcome({
        exitCode: 137,
        oomKilled: false,
        wallTimeoutExceeded: true,
        outputLimitExceeded: false,
        stdout: "",
        stderr: "",
        expectedOutput: "ok",
        elapsedMs: 3005,
      }),
    ).toBe("TLE");

    expect(
      classifyDockerRunOutcome({
        exitCode: 152,
        oomKilled: false,
        wallTimeoutExceeded: false,
        outputLimitExceeded: false,
        stdout: "",
        stderr: "",
        expectedOutput: "ok",
        elapsedMs: 1050,
      }),
    ).toBe("TLE");

    expect(
      classifyDockerRunOutcome({
        exitCode: 137,
        oomKilled: false,
        wallTimeoutExceeded: false,
        outputLimitExceeded: true,
        stdout: "",
        stderr: "",
        expectedOutput: "ok",
        elapsedMs: 80,
      }),
    ).toBe("RE");

    expect(
      classifyDockerRunOutcome({
        exitCode: 0,
        oomKilled: false,
        wallTimeoutExceeded: false,
        outputLimitExceeded: false,
        stdout: "1 2 3 \r\n",
        stderr: "",
        expectedOutput: "1 2 3\n",
        elapsedMs: 14,
      }),
    ).toBe("AC");
  });

  it("classifies exit 137 without OOMKilled flag: below CPU threshold -> MLE, at/above 0.9*cpu -> TLE", () => {
    const base = {
      exitCode: 137,
      oomKilled: false,
      wallTimeoutExceeded: false,
      outputLimitExceeded: false,
      stdout: "",
      stderr: "",
      expectedOutput: "ok",
      cpuTimeLimitSeconds: 2,
    };
    // Child of sandbox-run.sh killed by the cgroup OOM killer: Docker may not set OOMKilled.
    expect(classifyDockerRunOutcome({ ...base, elapsedMs: 400 })).toBe("MLE");
    expect(classifyDockerRunOutcome({ ...base, elapsedMs: 1800 })).toBe("TLE");
  });

  it("builds valid 512-byte aligned POSIX ustar tar archive for zero-mount stdin streaming", () => {
    const tar = createTarArchive([
      { name: "main", content: Buffer.from("ELF"), mode: 0o700 },
      { name: "input.txt", content: Buffer.from("3\n3 2 1\n"), mode: 0o644 },
    ]);
    expect(tar.length % 512).toBe(0);
    expect(tar.subarray(0, 4).toString("utf8")).toBe("main");
    expect(tar.subarray(257, 262).toString("ascii")).toBe("ustar");
  });
});
