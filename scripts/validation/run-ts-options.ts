/**
 * Cross-engine validation, TypeScript side, for option pricing: runs the app's pricing code
 * (lib/options/bs.ts and lib/intelligence/options/pricing.ts) on a fixed grid and writes the results for
 * the Python comparator (services/quant-engine/validation/derivatives.py).
 *   node --experimental-strip-types scripts/validation/run-ts-options.ts
 * Output: services/quant-engine/validation/ts-output/options.json
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { black76Greeks, black76Price, iv } from "../../lib/intelligence/options/pricing.ts";
import { bsGreeks, bsPrice, impliedVol, type Right } from "../../lib/options/bs.ts";

const ROOT = new URL("../../", import.meta.url).pathname;
const OUT = join(ROOT, "services/quant-engine/validation/ts-output");
mkdirSync(OUT, { recursive: true });

export type Case = { model: "bsm" | "black76"; S: number; K: number; days: number; r: number; q: number; sigma: number; right: Right };
const cases: Case[] = [];
for (const model of ["bsm", "black76"] as const)
  for (const S of [100, 24000])
    for (const m of [0.7, 0.9, 1, 1.1, 1.3])
      for (const days of [1, 7, 30, 91, 365, 730])
        for (const sigma of [0, 0.05, 0.2, 0.6, 1.5]) // 0: the zero-volatility limit (discounted intrinsic value)
          for (const [r, q] of [[0, 0], [0.065, 0.012]])
            for (const right of ["CE", "PE"] as const) cases.push({ model, S, K: S * m, days, r, q: model === "bsm" ? q : 0, sigma, right });

const rows = cases.map((c) => {
  const T = c.days / 365;
  if (c.model === "bsm") {
    const i = { S: c.S, K: c.K, T, r: c.r, q: c.q, sigma: c.sigma, right: c.right };
    const p = bsPrice(i);
    return { ...c, price: p, ...bsGreeks(i), iv: impliedVol(p, { S: c.S, K: c.K, T, r: c.r, q: c.q, right: c.right }) };
  }
  const p = black76Price(c.S, c.K, T, c.r, c.sigma, c.right);
  return { ...c, price: p, ...black76Greeks(c.S, c.K, T, c.r, c.sigma, c.right), iv: iv(p, { model: "black76", underlying: c.S, K: c.K, T, r: c.r, right: c.right }) };
});
writeFileSync(join(OUT, "options.json"), JSON.stringify(rows.map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, typeof v === "number" && !Number.isFinite(v) ? null : v])))));
console.log(`TypeScript option pricing: ${rows.length} cases`);
