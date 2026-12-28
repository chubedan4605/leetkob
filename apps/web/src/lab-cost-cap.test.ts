import { describe, expect, it } from "vitest";
import { parseMaxCostUsdInput } from "./lab-cost-cap.js";

describe("parseMaxCostUsdInput (G4 per-lab model cost cap on the create-lab form)", () => {
  it("leaves the cap out when the field is empty so the API default 1.0 applies", () => {
    expect(parseMaxCostUsdInput("")).toEqual({ ok: true, value: undefined });
    expect(parseMaxCostUsdInput("   ")).toEqual({ ok: true, value: undefined });
  });

  it("accepts a positive cap up to 10 USD, including a tiny demo cap", () => {
    expect(parseMaxCostUsdInput("0.001")).toEqual({ ok: true, value: 0.001 });
    expect(parseMaxCostUsdInput("2.5")).toEqual({ ok: true, value: 2.5 });
    expect(parseMaxCostUsdInput("10")).toEqual({ ok: true, value: 10 });
  });

  it("rejects zero, negative, over-limit and non-numeric caps like the API does", () => {
    for (const bad of ["0", "-1", "10.01", "abc", "Infinity"]) {
      expect(parseMaxCostUsdInput(bad).ok).toBe(false);
    }
  });
});
