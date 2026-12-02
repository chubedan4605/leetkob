import { describe, expect, it } from "vitest";
import {
  computePassSampleTarget,
  createSeededRng,
  selectRandomPassSample,
} from "./pass-sampler.js";

describe("PA#4 Criterion 4 — Random 10% Pass Sampling (Rounded Up, Fixed Seed)", () => {
  it("rounds up 10% of pass verdicts (Math.ceil) including small labs", () => {
    expect(computePassSampleTarget(0)).toBe(0);
    expect(computePassSampleTarget(1)).toBe(1);
    expect(computePassSampleTarget(5)).toBe(1);
    expect(computePassSampleTarget(10)).toBe(1);
    expect(computePassSampleTarget(11)).toBe(2);
    expect(computePassSampleTarget(21)).toBe(3);
    expect(computePassSampleTarget(80)).toBe(8);
  });

  it("draws a reproducible non-prefix random sample with a fixed seed (not the first ones)", () => {
    const passIds = Array.from({ length: 25 }, (_, i) => `pass-${String(i + 1).padStart(2, "0")}`);

    const sampleA1 = selectRandomPassSample({
      unsampledPassIds: passIds,
      alreadySampledCount: 0,
      totalPassCount: passIds.length,
      rng: createSeededRng(20261202),
    });
    const sampleA2 = selectRandomPassSample({
      unsampledPassIds: passIds,
      alreadySampledCount: 0,
      totalPassCount: passIds.length,
      rng: createSeededRng(20261202),
    });
    const sampleB = selectRandomPassSample({
      unsampledPassIds: passIds,
      alreadySampledCount: 0,
      totalPassCount: passIds.length,
      rng: createSeededRng(999999),
    });

    // ceil(25 * 0.1) = 3
    expect(sampleA1).toHaveLength(3);
    // Reproducible for the same fixed seed
    expect(sampleA1).toEqual(sampleA2);
    // Different seed selects a different random subset
    expect(sampleA1).not.toEqual(sampleB);
    // Must NOT just pick the first 3 items
    expect(sampleA1).not.toEqual(["pass-01", "pass-02", "pass-03"]);
    // All selected items must be unique and from the input pool
    expect(new Set(sampleA1).size).toBe(3);
    for (const id of sampleA1) {
      expect(passIds).toContain(id);
    }
  });

  it("tops up only the missing count when additional pass verdicts arrive later", () => {
    const remainingUnsampled = Array.from(
      { length: 10 },
      (_, i) => `pass-${String(i + 2).padStart(2, "0")}`,
    );

    // 11 total passes -> target = ceil(1.1) = 2; 1 already sampled -> need exactly 1 more
    const topUp = selectRandomPassSample({
      unsampledPassIds: remainingUnsampled,
      alreadySampledCount: 1,
      totalPassCount: 11,
      rng: createSeededRng(42),
    });
    expect(topUp).toHaveLength(1);
    expect(remainingUnsampled).toContain(topUp[0]);

    // Already at or above target -> selects 0
    const noneNeeded = selectRandomPassSample({
      unsampledPassIds: remainingUnsampled,
      alreadySampledCount: 2,
      totalPassCount: 11,
      rng: createSeededRng(42),
    });
    expect(noneNeeded).toEqual([]);
  });
});
