import crypto from "node:crypto";

/**
 * Deterministic PRNG (Mulberry32) for fixed-seed tests proving random 10% pass sampling.
 * Theo Brief Sec. 3, FAQ-10 & PA#4 Criterion 4.
 */
export function createSeededRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 0x100000000;
  };
}

/**
 * Server-side cryptographically random generator in [0, 1).
 */
export function createServerRandomRng(): () => number {
  return () => crypto.randomInt(0, 0x100000000) / 0x100000000;
}

/**
 * Computes the required number of sampled `pass` verdicts: 10% rounded UP (`Math.ceil`).
 */
export function computePassSampleTarget(totalPassCount: number, rate = 0.1): number {
  if (totalPassCount <= 0 || rate <= 0) {
    return 0;
  }
  return Math.min(totalPassCount, Math.ceil(totalPassCount * rate));
}

/**
 * Draws a uniform random subset (Fisher-Yates shuffle) from currently unsampled `pass` verdicts
 * so that total sampled passes in the lab equals `Math.ceil(totalPassCount * rate)`.
 */
export function selectRandomPassSample(opts: {
  unsampledPassIds: readonly string[];
  alreadySampledCount: number;
  totalPassCount: number;
  rate?: number;
  rng?: () => number;
}): string[] {
  const rate = opts.rate ?? 0.1;
  const target = computePassSampleTarget(opts.totalPassCount, rate);
  const needed = Math.max(0, target - opts.alreadySampledCount);
  if (needed === 0 || opts.unsampledPassIds.length === 0) {
    return [];
  }

  const rng = opts.rng ?? createServerRandomRng();
  const pool = [...opts.unsampledPassIds];
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = pool[i]!;
    pool[i] = pool[j]!;
    pool[j] = tmp;
  }

  return pool.slice(0, Math.min(needed, pool.length));
}
