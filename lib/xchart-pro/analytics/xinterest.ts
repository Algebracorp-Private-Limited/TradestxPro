/**
 * XInterest Intelligence (B.24): open-interest analytics on end-of-day NSE F&O bhavcopy data.
 *
 * Data honesty:
 * - Daily totals per underlying (all expiries summed): futures OI and call/put option OI. No per-contract OI history and
 *   no intraday OI are stored, so intraday charts get an unavailable reason.
 * - Open interest does not show who holds long or short positions. Price/OI combinations are described with their
 *   conventional names (long build-up, short covering, …) and the note that they do not identify participants.
 *   Nothing here estimates dealer or institutional positioning.
 * - Summed futures OI drops when a series expires; changes around expiry mostly reflect expiry and rollover.
 * - The strike profile is the latest session's chain; it is a snapshot, not a history, and is not support or resistance.
 *
 * Causality: every per-day statistic at day i uses days ≤ i only. Methodology: docs/project/XCHART_XINTEREST_METHODOLOGY.md.
 */
import { priceOiPattern } from "../../intelligence/futures/analyze.ts";
import { maxPain } from "../../options/bs.ts";
import type { OiChain, OiDay } from "../oi-store.ts";

export type XIBar = { t: number; c: number };
const IST = 19800;
const istDate = (t: number) => new Date((t + IST) * 1000).toISOString().slice(0, 10);

export type AlignedOi = { futOi: number[]; ceOi: number[]; peOi: number[]; pcr: number[]; futContracts: number[]; date: (string | null)[]; matched: number };

/**
 * Aligns daily OI to chart bars. Daily bars match by IST date. Weekly and monthly bars take the last session inside the
 * bar (OI is a stock, not a flow). Bars without a session get NaN; OI is never carried forward or interpolated.
 */
export function alignOi(bars: readonly XIBar[], days: readonly OiDay[], tf: "1D" | "1W" | "1M"): AlignedOi {
  const n = bars.length, out: AlignedOi = { futOi: new Array(n).fill(NaN), ceOi: new Array(n).fill(NaN), peOi: new Array(n).fill(NaN), pcr: new Array(n).fill(NaN), futContracts: new Array(n).fill(NaN), date: new Array(n).fill(null), matched: 0 };
  const dates = bars.map((b) => istDate(b.t));
  let j = 0;
  for (let i = 0; i < n; i++) {
    const start = dates[i], end = i + 1 < n ? dates[i + 1] : "9999-12-31";
    let pick: OiDay | null = null;
    if (tf === "1D") {
      while (j < days.length && days[j].d < start) j++;
      if (j < days.length && days[j].d === start) pick = days[j];
    } else {
      while (j < days.length && days[j].d < start) j++;
      while (j < days.length && days[j].d < end) { pick = days[j]; j++; }
    }
    if (!pick) continue;
    out.futOi[i] = pick.futOi; out.ceOi[i] = pick.ceOi; out.peOi[i] = pick.peOi; out.futContracts[i] = pick.futContracts;
    out.pcr[i] = pick.ceOi > 0 ? pick.peOi / pick.ceOi : NaN;
    out.date[i] = pick.d; out.matched++;
  }
  return out;
}

/** Change against the previous bar with OI (NaN when either side is missing; never bridged over gaps). */
export function oiChange(oi: readonly number[]): { abs: number[]; pct: number[] } {
  const abs = oi.map((x, i) => (i > 0 && Number.isFinite(x) && Number.isFinite(oi[i - 1]) ? x - oi[i - 1] : NaN));
  const pct = oi.map((x, i) => (i > 0 && Number.isFinite(x) && oi[i - 1] > 0 ? ((x - oi[i - 1]) / oi[i - 1]) * 100 : NaN));
  return { abs, pct };
}

export type PriceOiDay = { index: number; label: string; conventional: string | null; priceChangePct: number; oiChangePct: number };
/** Price/OI combination per bar (reuses the Futures AI wording). Price is the chart's close (the underlying, not the future). */
export function priceOiDays(bars: readonly XIBar[], oi: readonly number[]): PriceOiDay[] {
  const { pct } = oiChange(oi), out: PriceOiDay[] = [];
  for (let i = 1; i < bars.length; i++) {
    if (!Number.isFinite(pct[i]) || !(bars[i - 1].c > 0)) continue;
    const pc = ((bars[i].c - bars[i - 1].c) / bars[i - 1].c) * 100;
    const p = priceOiPattern(pc, pct[i]);
    if (!p) continue;
    const conv = /"([^"]+)"/.exec(p.note)?.[1] ?? null;
    out.push({ index: i, label: p.label, conventional: conv, priceChangePct: Math.round(pc * 100) / 100, oiChangePct: Math.round(pct[i] * 100) / 100 });
  }
  return out;
}

export type OiEvent = { index: number; kind: "expansion" | "contraction"; z: number; oiChangePct: number; conventional: string | null };
/**
 * Unusual OI changes (causal): z of the bar's OI % change against the previous `lookback` finite changes (at least half
 * present). expansion: z ≥ zMin; contraction: z ≤ −zMin.
 */
export function oiEvents(bars: readonly XIBar[], oi: readonly number[], lookback = 50, zMin = 2): OiEvent[] {
  const { pct } = oiChange(oi), conv = new Map(priceOiDays(bars, oi).map((d) => [d.index, d.conventional]));
  const out: OiEvent[] = [];
  for (let i = 1; i < pct.length; i++) {
    if (!Number.isFinite(pct[i])) continue;
    const w = pct.slice(Math.max(0, i - lookback), i).filter(Number.isFinite);
    if (w.length < lookback / 2) continue;
    const m = w.reduce((a, x) => a + x, 0) / w.length, sd = Math.sqrt(w.reduce((a, x) => a + (x - m) ** 2, 0) / w.length);
    if (!(sd > 0)) continue;
    const z = (pct[i] - m) / sd;
    if (Math.abs(z) >= zMin) out.push({ index: i, kind: z > 0 ? "expansion" : "contraction", z: Math.round(z * 100) / 100, oiChangePct: Math.round(pct[i] * 100) / 100, conventional: conv.get(i) ?? null });
  }
  return out;
}

/** Percentile rank (0–100) of the value at i among the previous `lookback` finite values plus itself (causal). */
export function percentileRank(x: readonly number[], lookback = 250, minSamples = 20): number[] {
  return x.map((v, i) => {
    if (!Number.isFinite(v)) return NaN;
    const w = x.slice(Math.max(0, i - lookback), i + 1).filter(Number.isFinite);
    if (w.length < minSamples) return NaN;
    return Math.round((w.filter((y) => y <= v).length / w.length) * 1000) / 10;
  });
}

export type StrikeProfile = {
  d: string; expiry: string; underlyingPx: number | null;
  strikes: OiChain["strikes"]; ceTotal: number; peTotal: number; pcr: number | null;
  topCalls: { strike: number; oi: number; sharePct: number }[]; topPuts: { strike: number; oi: number; sharePct: number }[];
  maxPain: number | null; ceChange: number; peChange: number;
};
/** Latest-session strike profile for one expiry. Max pain reuses lib/options/bs.ts. */
export function strikeProfile(chain: OiChain): StrikeProfile {
  const s = chain.strikes;
  const ceTotal = s.reduce((a, r) => a + r.ceOi, 0), peTotal = s.reduce((a, r) => a + r.peOi, 0);
  const top = (k: "ceOi" | "peOi", tot: number) => [...s].filter((r) => r[k] > 0).sort((a, b) => b[k] - a[k]).slice(0, 3).map((r) => ({ strike: r.strike, oi: r[k], sharePct: tot ? Math.round((r[k] / tot) * 1000) / 10 : 0 }));
  return {
    d: chain.d, expiry: chain.expiry, underlyingPx: chain.underlyingPx, strikes: s, ceTotal, peTotal,
    pcr: ceTotal > 0 ? Math.round((peTotal / ceTotal) * 100) / 100 : null,
    topCalls: top("ceOi", ceTotal), topPuts: top("peOi", peTotal),
    maxPain: maxPain(s.map((r) => ({ strike: r.strike, ce: { oi: r.ceOi }, pe: { oi: r.peOi } })) as never),
    ceChange: s.reduce((a, r) => a + r.ceChg, 0), peChange: s.reduce((a, r) => a + r.peChg, 0),
  };
}

export const XI_NOTES = [
  "Open interest is the number of open contracts; it does not show who is long or short. Conventional names such as \"long build-up\" describe price and OI changes only.",
  "Futures OI is summed across expiries; it falls when a series expires, so changes around expiry mostly reflect expiry and rollover.",
  "End-of-day NSE F&O bhavcopy data; no intraday or per-contract OI history.",
];

export type XInterestSummary = ReturnType<typeof xinterestSummary>;
/** Everything the XInterest strip and panes show for one bar set. */
export function xinterestSummary(bars: readonly XIBar[], days: readonly OiDay[], chains: readonly OiChain[], tf: string, expiry?: string) {
  if (tf !== "1D" && tf !== "1W" && tf !== "1M") return { status: "unavailable" as const, reason: "Open interest is end-of-day: switch to a daily, weekly or monthly chart. Intraday OI needs a per-contract feed (not integrated)." };
  const a = alignOi(bars, days, tf);
  if (a.matched < 2) return { status: "unavailable" as const, reason: "The loaded bars do not overlap the stored F&O sessions." };
  const fut = oiChange(a.futOi);
  const pattern = priceOiDays(bars, a.futOi);
  const events = oiEvents(bars, a.futOi);
  const pct = percentileRank(a.futOi), pcrPct = percentileRank(a.pcr);
  let last = bars.length - 1;
  while (last > 0 && !Number.isFinite(a.futOi[last])) last--;
  const chain = chains.find((c) => c.expiry === expiry) ?? chains[0] ?? null;
  return {
    status: "ok" as const, aligned: a, futChange: fut, pattern, events,
    last: {
      index: last, date: a.date[last], futOi: a.futOi[last], futChange: fut.abs[last], futChangePct: fut.pct[last], futPercentile: pct[last],
      pcr: a.pcr[last], pcrPercentile: pcrPct[last], ceOi: a.ceOi[last], peOi: a.peOi[last],
      pattern: pattern.find((p) => p.index === last) ?? null,
      stale: last !== bars.length - 1,
    },
    profile: chain ? strikeProfile(chain) : null,
    expiries: chains.map((c) => c.expiry),
    notes: XI_NOTES,
  };
}
