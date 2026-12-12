/**
 * Order-flow strategy indicators (B.47). Rule operands that read a B.34 footprint attached to the strategy bars.
 *
 * Each indicator wraps an existing XFlow calculation: bar delta and CVD from B.35 `deltaSeries`, absorption and
 * exhaustion from B.36 `flowEvents`, stacked imbalances from the B.34 footprint. None of them re-implements those
 * calculations. Every output at index i depends only on footprint bars 0..i: the footprint is cut to the bars the
 * strategy sees before anything is computed, and the status fields that later bars fill in (`revisitedAt`,
 * `testedAt`) are never read.
 *
 * Without an attached footprint whose bars line up with the strategy bars, every output is NaN, so a rule that uses
 * one of these is never true. The engine also refuses to run such a strategy unless the caller declares
 * "classified-trades" (see `order-flow.ts`), so ordinary OHLCV charts report the strategy as unavailable.
 */
import * as ta from "../../ta/indicators.ts";
import type { DataCapability } from "../contracts/market-data.ts";
import { flowEvents } from "../flow/absorption.ts";
import { deltaSeries } from "../flow/delta.ts";
import type { Footprint } from "../flow/footprint.ts";
import type { IndicatorParamDef, StrategyBars, StrategyIndicator } from "./indicators.ts";

/** Strategy bars with a B.34 footprint whose bars line up with them (B.47). Only the order-flow indicators read it. */
export type FlowStrategyBars = StrategyBars & { footprint?: Footprint };

export const FLOW_NEEDS: DataCapability[] = ["ohlcv", "volume", "trades", "classified-trades"];
const num = (key: string, def: number, min: number, max: number, integer = false): IndicatorParamDef => ({ key, default: def, min, max, integer });
const nan = (n: number) => new Array<number>(n).fill(NaN);
const flag = (n: number, hits: Iterable<number>) => { const a = new Array<number>(n).fill(0); for (const i of hits) a[i] = 1; return a; };

/** The footprint cut to the first `n` bars, or null when it is missing or its bars do not match the strategy bars. */
export function alignedFootprint(b: StrategyBars): Footprint | null {
  const fp = (b as FlowStrategyBars).footprint, n = b.close.length;
  if (!fp || fp.bars.length < n) return null;
  for (let i = 0; i < n; i++) if (fp.bars[i].t0 !== b.time[i]) return null;
  return fp.bars.length === n ? fp : { ...fp, bars: fp.bars.slice(0, n) };
}

function withFlow<K extends string>(outputs: readonly K[], b: StrategyBars, f: (fp: Footprint, n: number) => Record<K, number[]>): Record<K, number[]> {
  const fp = alignedFootprint(b), n = b.close.length;
  if (!fp) return Object.fromEntries(outputs.map((o) => [o, nan(n)])) as Record<K, number[]>;
  return f(fp, n);
}

/** Bar delta z-score against the previous `length` bars only (the current bar is not in its own baseline). */
function deltaZ(delta: number[], len: number): number[] {
  return delta.map((d, i) => {
    if (i < len) return NaN;
    const w = delta.slice(i - len, i);
    const m = w.reduce((a, b) => a + b, 0) / len;
    const sd = Math.sqrt(w.reduce((a, b) => a + (b - m) ** 2, 0) / (len - 1));
    return sd > 0 ? (d - m) / sd : NaN;
  });
}

const eventsOpts = (p: Record<string, number>) => ({ absorbMult: p.mult ?? 2.5, edgeRows: p.edge ?? 2, closeAwayRows: p.away ?? 2, exhaustPct: p.pct ?? 0.1 });

export const FLOW_INDICATORS: StrategyIndicator[] = [
  {
    id: "of_delta", name: "Order flow: bar delta, delta % and unknown-side share (needs identified trades)", outputs: ["delta", "deltaPct", "unknownShare"], params: [], needs: FLOW_NEEDS, intradayOnly: true,
    compute: (b) => withFlow(["delta", "deltaPct", "unknownShare"] as const, b, (fp) => ({
      delta: fp.bars.map((x) => x.delta),
      deltaPct: fp.bars.map((x) => (x.deltaPct === null ? NaN : x.deltaPct)),
      unknownShare: fp.bars.map((x) => (x.volume > 0 ? x.unknown / x.volume : NaN)),
    })),
  },
  {
    id: "of_delta_z", name: "Order flow: bar delta z-score against the previous n bars (selling = −z)", outputs: ["value", "selling"], params: [num("length", 20, 5, 200, true)], needs: FLOW_NEEDS, intradayOnly: true,
    compute: (b, p) => withFlow(["value", "selling"] as const, b, (fp) => { const z = deltaZ(fp.bars.map((x) => x.delta), p.length); return { value: z, selling: z.map((v) => -v) }; }),
  },
  {
    id: "of_cvd", name: "Order flow: cumulative delta (session reset) and its EMA", outputs: ["cvd", "signal"], params: [num("length", 20, 2, 200, true)], needs: FLOW_NEEDS, intradayOnly: true,
    compute: (b, p) => withFlow(["cvd", "signal"] as const, b, (fp) => {
      const s = deltaSeries(fp, { reset: "session" });
      const cvd = s.bars.map((x) => x.cvdClose);
      // The EMA restarts each session so that yesterday's CVD level does not leak into today's signal line.
      const signal = nan(cvd.length);
      let start = 0;
      for (let i = 1; i <= cvd.length; i++) {
        if (i === cvd.length || s.bars[i].session !== s.bars[start].session) {
          ta.ema(cvd.slice(start, i), p.length).forEach((v, k) => { signal[start + k] = v; });
          start = i;
        }
      }
      return { cvd, signal };
    }),
  },
  {
    id: "of_absorption", name: "Order flow: absorption in the bar (1 = present; bullish = selling absorbed, bearish = buying absorbed)", outputs: ["bull", "bear"],
    params: [num("mult", 2.5, 1.2, 10), num("edge", 2, 1, 5, true), num("away", 2, 1, 10, true)], needs: FLOW_NEEDS, intradayOnly: true,
    compute: (b, p) => withFlow(["bull", "bear"] as const, b, (fp, n) => {
      const ev = flowEvents(fp, eventsOpts(p)).events.filter((e) => e.kind === "absorption");
      return { bull: flag(n, ev.filter((e) => e.context === "bullish").map((e) => e.bar)), bear: flag(n, ev.filter((e) => e.context === "bearish").map((e) => e.bar)) };
    }),
  },
  {
    id: "of_exhaustion", name: "Order flow: exhaustion at the bar extreme (1 = present; bullish = thin trade at the low)", outputs: ["bull", "bear"],
    params: [num("pct", 0.1, 0.01, 0.5)], needs: FLOW_NEEDS, intradayOnly: true,
    compute: (b, p) => withFlow(["bull", "bear"] as const, b, (fp, n) => {
      const ev = flowEvents(fp, eventsOpts(p)).events.filter((e) => e.kind === "exhaustion");
      return { bull: flag(n, ev.filter((e) => e.context === "bullish").map((e) => e.bar)), bear: flag(n, ev.filter((e) => e.context === "bearish").map((e) => e.bar)) };
    }),
  },
  {
    id: "of_stacked", name: "Order flow: stacked imbalances in the bar (count of buy and sell stacks)", outputs: ["buy", "sell"], params: [], needs: FLOW_NEEDS, intradayOnly: true,
    compute: (b) => withFlow(["buy", "sell"] as const, b, (fp) => ({
      buy: fp.bars.map((x) => x.stacked.filter((s) => s.side === "buy").length),
      sell: fp.bars.map((x) => x.stacked.filter((s) => s.side === "sell").length),
    })),
  },
  {
    id: "of_divergence", name: "Order flow: delta divergences (bar: close against delta; cvd: new closing extreme against CVD)", outputs: ["barBull", "barBear", "cvdBull", "cvdBear"],
    params: [num("pct", 0.2, 0, 1)], needs: FLOW_NEEDS, intradayOnly: true,
    compute: (b, p) => withFlow(["barBull", "barBear", "cvdBull", "cvdBear"] as const, b, (fp) => {
      const s = deltaSeries(fp, { reset: "session", divergencePct: p.pct });
      const has = (kind: "bar" | "cvd", side: "bullish" | "bearish") => s.bars.map((x) => (x.divergences.some((d) => d.side === side && (kind === "bar" ? d.kind === "bar" : d.kind !== "bar")) ? 1 : 0));
      return { barBull: has("bar", "bullish"), barBear: has("bar", "bearish"), cvdBull: has("cvd", "bullish"), cvdBear: has("cvd", "bearish") };
    }),
  },
];

export const FLOW_INDICATOR_IDS = new Set<string>(FLOW_INDICATORS.map((d) => d.id));
