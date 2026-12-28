/** Bounds of `maxCostUsd` accepted by POST /api/v1/labs (labs.routes.ts: positive, max 10, default 1.0). */
export const LAB_MAX_COST_USD_LIMIT = 10;
export const LAB_DEFAULT_MAX_COST_USD = 1.0;

export type MaxCostUsdParse =
  { ok: true; value: number | undefined } | { ok: false; error: string };

/**
 * Parses the optional per-lab model cost cap typed by the TA (G4).
 * Empty input -> `undefined` so the API applies its default of 1.0 USD.
 */
export function parseMaxCostUsdInput(raw: string): MaxCostUsdParse {
  const text = raw.trim();
  if (text === "") return { ok: true, value: undefined };
  const value = Number(text);
  if (!Number.isFinite(value) || value <= 0 || value > LAB_MAX_COST_USD_LIMIT) {
    return {
      ok: false,
      error: `Trần chi phí mô hình phải lớn hơn 0 và không quá ${LAB_MAX_COST_USD_LIMIT} USD.`,
    };
  }
  return { ok: true, value };
}
