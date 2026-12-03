// Input hygiene for every indicator engine (charts, agents, scans, the quant engine).
import type { Bar } from "./catalog.ts";

/**
 * Drops bars that cannot be used: a missing or non-finite open, high, low or close, a non-positive price,
 * or a high below the low. A missing or negative volume is set to 0 (the bar's prices are still valid).
 * Returns the kept bars in order and how many were dropped.
 */
export function cleanBars<T extends Bar>(bars: T[]): { bars: T[]; dropped: number } {
  const out: T[] = [];
  for (const b of bars) {
    const ok = [b.o, b.h, b.l, b.c].every((x) => typeof x === "number" && Number.isFinite(x) && x > 0) && b.h >= b.l && Number.isFinite(b.t);
    if (!ok) continue;
    out.push(typeof b.v === "number" && Number.isFinite(b.v) && b.v >= 0 ? b : { ...b, v: 0 });
  }
  return { bars: out, dropped: bars.length - out.length };
}
