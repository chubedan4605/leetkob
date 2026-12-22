import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { CheckerProposalItemSchema, type CheckerProposalItem } from "@leetkob/contracts";
import type { LabConstraintRecord } from "../submissions/submissions.repository.js";

const CheckerCliOutputSchema = z.object({
  model: z.string(),
  promptVersion: z.string(),
  estimatedCostUsd: z.number().nonnegative().optional(),
  results: z.array(CheckerProposalItemSchema),
});

export interface CheckerInvocationInput {
  statementMd: string;
  constraints: LabConstraintRecord[];
  sourceCode: string;
}

export interface CheckerInvocationOutput {
  model: string;
  promptVersion: string;
  results: CheckerProposalItem[];
}

export interface ConstraintCheckerClient {
  checkAcceptedSubmission(input: CheckerInvocationInput): Promise<CheckerInvocationOutput>;
}

function resolveDefaultPythonBin(): string {
  const currentFile = fileURLToPath(import.meta.url);
  const repoRoot = path.resolve(path.dirname(currentFile), "../../../../..");
  const winVenv = path.join(repoRoot, "apps", "checker", ".venv", "Scripts", "python.exe");
  if (fs.existsSync(winVenv)) return winVenv;
  const unixVenv = path.join(repoRoot, "apps", "checker", ".venv", "bin", "python");
  if (fs.existsSync(unixVenv)) return unixVenv;
  return "python";
}

/**
 * Invokes the Python `leetkob_checker` CLI (`tree-sitter-cpp` hard rules -> Gemini semantic -> guardrails).
 * Runs inside Core API / Checker trust zone (NEVER inside `apps/judge` sandbox!).
 * Respects `MODEL_OFF=1` for zero-network hard-rules-only evaluation.
 */
export class PythonSubprocessCheckerClient implements ConstraintCheckerClient {
  private readonly pythonBin: string;
  private readonly provider: "gemini" | "mock" | "unsure";
  private readonly modelOff: boolean;

  constructor(
    opts: {
      pythonBin?: string;
      provider?: "gemini" | "mock" | "unsure";
      modelOff?: boolean;
    } = {},
  ) {
    this.pythonBin = opts.pythonBin ?? resolveDefaultPythonBin();
    this.provider = opts.provider ?? "gemini";
    this.modelOff = opts.modelOff ?? process.env.MODEL_OFF === "1";
  }

  async checkAcceptedSubmission(input: CheckerInvocationInput): Promise<CheckerInvocationOutput> {
    const env: NodeJS.ProcessEnv = {
      ...process.env,
      PYTHONUTF8: "1",
      PYTHONIOENCODING: "utf-8",
      ...(this.modelOff ? { MODEL_OFF: "1" } : {}),
    };

    const rawStdout = await new Promise<string>((resolve, reject) => {
      const child = spawn(
        this.pythonBin,
        ["-m", "leetkob_checker.cli", "--check-one-stdin", "--provider", this.provider],
        { env, stdio: ["pipe", "pipe", "pipe"] },
      );

      let stdout = "";
      let stderr = "";
      child.stdout.on("data", (c: Buffer) => {
        stdout += c.toString("utf8");
      });
      child.stderr.on("data", (c: Buffer) => {
        stderr += c.toString("utf8");
      });
      child.on("error", reject);
      child.on("close", (code) => {
        if (code !== 0) {
          reject(new Error(`Python checker exited with code ${code}: ${stderr.trim()}`));
          return;
        }
        resolve(stdout);
      });

      child.stdin.write(JSON.stringify(input), "utf8");
      child.stdin.end();
    });

    const parsed = CheckerCliOutputSchema.parse(JSON.parse(rawStdout));
    return {
      model: parsed.model,
      promptVersion: parsed.promptVersion,
      results: parsed.results,
    };
  }
}
