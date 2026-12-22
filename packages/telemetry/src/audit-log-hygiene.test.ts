import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";

const SCRIPT = new URL("../../../scripts/audit-log-hygiene.mjs", import.meta.url).pathname;
const run = (input: string) => spawnSync(process.execPath, [SCRIPT], { input, encoding: "utf8" });

describe("scripts/audit-log-hygiene.mjs", () => {
  it("passes clean structured logs", () => {
    const r = run(
      JSON.stringify({
        level: "info",
        time: "t",
        service: "s",
        msg: "ok",
        submissionId: "u",
        key: "[REDACTED]",
      }) + "\n",
    );
    expect(r.status).toBe(0);
  });

  it("fails on each leak class and never prints the secret", () => {
    const leaks = [
      "x https://h/v1?key=AIzaSyD-FAKEFAKEFAKEFAKEFAKEFAKEFAKE123",
      "Authorization: Bearer abcdefgh12345678",
      "connect redis://user:hunter2pw@redis:6379",
      "password=hunter2pw",
      "prompt <student_code>int main(){}</student_code>",
      "student 21127123 submitted",
    ];
    for (const leak of leaks) {
      const r = run(leak + "\n");
      expect(r.status, leak).toBe(1);
      expect(r.stdout).not.toMatch(/AIza|hunter2pw|abcdefgh12345678|21127123|int main/);
    }
  });
});
