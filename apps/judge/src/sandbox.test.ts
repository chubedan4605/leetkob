import { describe, expect, it } from "vitest";
import {
  assertZeroSecretsInJudgeEnv,
  buildCleanChildEnv,
  buildIsolateCompileArgs,
  buildIsolateRunArgs,
  evaluateRunVerdict,
  parseIsolateMeta,
} from "./sandbox.js";
import { processJudgeJob } from "./worker.js";

describe("Sandbox Security Policy & Attack Vector Defense Suite (Feature D3 & FAQ-05)", () => {
  it("Attack 1 (Secret Exfiltration): refuses to boot if LLM key, DB URL, or Docker socket is in Judge env", () => {
    expect(() =>
      assertZeroSecretsInJudgeEnv({ PATH: "/usr/bin", JUDGE_REDIS_URL: "redis://redis:6379" }),
    ).not.toThrow();

    expect(() => assertZeroSecretsInJudgeEnv({ GEMINI_API_KEY: "AIzaSySecret" })).toThrow(
      /SECURITY VIOLATION/,
    );
    expect(() =>
      assertZeroSecretsInJudgeEnv({ DATABASE_URL: "postgresql://user:pw@db/leetkob" }),
    ).toThrow(/SECURITY VIOLATION/);
    expect(() =>
      assertZeroSecretsInJudgeEnv({ DOCKER_HOST: "unix:///var/run/docker.sock" }),
    ).toThrow(/SECURITY VIOLATION/);

    const childEnv = buildCleanChildEnv();
    expect(Object.keys(childEnv)).toEqual(["PATH", "LANG"]);
  });

  it("Attack 2 (Network Access & Host Mounts): never passes --share-net, host dirs, or root flags", () => {
    const args = buildIsolateRunArgs({
      boxId: 1,
      cpuTimeSeconds: 2,
      memoryLimitMb: 256,
      metaFilePath: "/tmp/box1.meta",
    });

    expect(args).not.toContain("--share-net");
    expect(args.some((a) => a.includes("docker.sock"))).toBe(false);
    expect(args.some((a) => a.startsWith("--dir=/etc") || a.startsWith("--dir=/root"))).toBe(false);
    expect(args).toContain("--cg");
    expect(args).toContain("--time=2");
    expect(args).toContain("--wall-time=6"); // 3x CPU time per FAQ-05
    expect(args).toContain("--cg-mem=262144"); // 256 MB
    expect(args).toContain("--processes=16"); // Fork bomb limit per FAQ-05
    expect(args).toContain("--fsize=1024"); // 1 MB output cap per FAQ-05
  });

  it("Attack 3 (Compile Bomb): compiles inside isolate with C++17 -O2, 10s timeout & 16 process cap", () => {
    const compileArgs = buildIsolateCompileArgs(2, "/tmp/compile.meta");
    expect(compileArgs).toContain("--time=10");
    expect(compileArgs).toContain("--wall-time=30");
    expect(compileArgs).toContain("--processes=16");
    expect(compileArgs.slice(-6)).toEqual([
      "/usr/bin/g++",
      "-std=c++17",
      "-O2",
      "main.cpp",
      "-o",
      "main",
    ]);
  });

  it("Attack 4 (Memory Bomb / 1 GB malloc): classifies cgroup OOM kill distinctly as MLE", () => {
    const meta = parseIsolateMeta("status:SG\nexitsig:9\ncg-oom-killed:1\ncg-mem:262144\n");
    const verdict = evaluateRunVerdict({
      meta,
      memoryLimitMb: 256,
      actualStdout: "",
      expectedStdout: "1 2 3",
    });
    expect(verdict).toBe("MLE");
  });

  it("Attack 5 (Output Bomb > 1 MB & Fork Bomb): classifies SIGXFSZ / non-zero signal as RE", () => {
    const outputBombMeta = parseIsolateMeta(
      "status:SG\nexitsig:25\nmessage:Caught fatal signal 25\n",
    );
    expect(
      evaluateRunVerdict({
        meta: outputBombMeta,
        memoryLimitMb: 256,
        actualStdout: "x".repeat(1000),
        expectedStdout: "ok",
      }),
    ).toBe("RE");
  });

  it("Attack 6 (Infinite Loop / Sleep): classifies CPU or Wall timeout as TLE", () => {
    const tleMeta = parseIsolateMeta("status:TO\ntime:1.05\ntime-wall:3.01\n");
    expect(
      evaluateRunVerdict({
        meta: tleMeta,
        memoryLimitMb: 256,
        actualStdout: "",
        expectedStdout: "42",
      }),
    ).toBe("TLE");
  });

  it("Processes JudgeJobPayload without leaking test case inputs/outputs in result (FAQ-02)", async () => {
    const result = await processJudgeJob(
      {
        jobId: "00000000-0000-4000-8000-000000000001",
        submissionId: "00000000-0000-4000-8000-000000000002",
        labId: "00000000-0000-4000-8000-000000000003",
        sourceCode: "int main() { return 0; }",
        cpuTimeLimitSeconds: 1,
        memoryLimitMb: 256,
        testCases: [
          {
            testCaseId: "tc-1",
            orderIndex: 0,
            input: "5\n5 4 3 2 1\n",
            expectedOutput: "1 2 3 4 5\n",
            isSample: false,
          },
        ],
      },
      {
        async compile() {
          return { ok: true };
        },
        async runTestCase() {
          return { verdict: "AC", cpuTimeMs: 12.4, memoryKb: 3420 };
        },
      },
    );

    expect(result.overallVerdict).toBe("AC");
    expect(JSON.stringify(result)).not.toContain("5 4 3 2 1");
    expect(JSON.stringify(result)).not.toContain("1 2 3 4 5");
  });
});
