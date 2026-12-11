/**
 * XFlow delta and cumulative volume delta (B.35), computed from B.34 footprint bars.
 *
 * Inherits the footprint's basis: CVD from identified trades is `classified-trades`; CVD from snapshot intervals is
 * `snapshot-approximation` and keeps its label. The two are never combined. Unknown-side volume is excluded from
 * delta and reported as a share so the reader can see how much volume the delta does not cover.
 *
 * Per bar:
 *  - delta = buy-aggressor − sell-aggressor volume; deltaPct = delta / (buy + sell);
 *  - CVD candle: open = CVD before the bar, high/low = open + max/min running delta inside the bar (B.34),
 *    close = open + delta. With `reset: "session"` CVD restarts at the first bar of each IST trading day.
 * Divergences are descriptive observations, not signals or probabilities:
 *  - "bar": the bar closes up with negative delta (or down with positive delta) and |deltaPct| ≥ threshold;
 *  - "cvd-high"/"cvd-low": the bar closes at a new high (low) for the CVD segment while CVD closes below (above) its
 *    value at the previous such high (low). Each uses only bars up to and including the current one.
 */
import type { Footprint, FootprintBasis } from "./footprint.ts";

export const DELTA_VERSION = "xflow-delta-1";
export type CvdReset = "session" | "none";

export type DeltaBar = {
  t0: number;
  t1: number;
  /** IST date of the bar (YYYY-MM-DD). */
  session: string;
  open: number;
  high: number;
  low: number;
  close: number;
  buy: number;
  sell: number;
  unknown: number;
  delta: number;
  deltaPct: number | null;
  /** unknown / total volume (0 when there is no volume). */
  unknownShare: number;
  cvdOpen: number;
  cvdHigh: number;
  cvdLow: number;
  cvdClose: number;
  divergences: DeltaDivergence[];
  final: boolean;
};
export type DeltaDivergence = { kind: "bar" | "cvd-high" | "cvd-low"; side: "bearish" | "bullish"; note: string };

export type DeltaSeries = {
  basis: FootprintBasis;
  label: string;
  instrument: string;
  reset: CvdReset;
  bars: DeltaBar[];
  /** Total volume with a known side / total volume across the series. */
  coverage: number;
  version: typeof DELTA_VERSION;
};

export type DeltaOptions = { reset?: CvdReset; divergencePct?: number; utcOffsetS?: number };

const sessionOf = (t: number, off: number) => new Date((t + off) * 1000).toISOString().slice(0, 10);

/** Delta and CVD for every footprint bar, in time order. */
export function deltaSeries(fp: Footprint, o: DeltaOptions = {}): DeltaSeries {
  const reset = o.reset ?? "session", thr = o.divergencePct ?? 0.2, off = o.utcOffsetS ?? fp.options.utcOffsetS;
  if (!(thr >= 0 && thr <= 1)) throw new Error("deltaSeries: divergencePct must be within 0…1");
  const bars: DeltaBar[] = [];
  let cvd = 0, seg = "", known = 0, total = 0;
  // Running extremes of the current CVD segment: highest close and the CVD at that close (and the same for lows).
  let hiClose = -Infinity, hiCvd = 0, loClose = Infinity, loCvd = 0;
  for (const b of fp.bars) {
    const session = sessionOf(b.t0, off);
    if (reset === "session" && session !== seg) { cvd = 0; hiClose = -Infinity; loClose = Infinity; }
    seg = session;
    const buy = b.ask, sell = b.bid, vol = b.volume;
    known += buy + sell; total += vol;
    const open = cvd, close = cvd + b.delta;
    const divergences: DeltaDivergence[] = [];
    if (b.deltaPct !== null && Math.abs(b.deltaPct) >= thr) {
      if (b.close > b.open && b.delta < 0) divergences.push({ kind: "bar", side: "bearish", note: "Bar closed up with net selling" });
      if (b.close < b.open && b.delta > 0) divergences.push({ kind: "bar", side: "bullish", note: "Bar closed down with net buying" });
    }
    if (b.close > hiClose) {
      if (hiClose > -Infinity && close < hiCvd) divergences.push({ kind: "cvd-high", side: "bearish", note: "New closing high with lower CVD than at the previous closing high" });
      hiClose = b.close; hiCvd = close;
    }
    if (b.close < loClose) {
      if (loClose < Infinity && close > loCvd) divergences.push({ kind: "cvd-low", side: "bullish", note: "New closing low with higher CVD than at the previous closing low" });
      loClose = b.close; loCvd = close;
    }
    bars.push({
      t0: b.t0, t1: b.t1, session, open: b.open, high: b.high, low: b.low, close: b.close, buy, sell, unknown: b.unknown, delta: b.delta, deltaPct: b.deltaPct,
      unknownShare: vol > 0 ? b.unknown / vol : 0, cvdOpen: open, cvdHigh: open + b.maxDelta, cvdLow: open + b.minDelta, cvdClose: close, divergences, final: b.final,
    });
    cvd = close;
  }
  return { basis: fp.basis, label: fp.basis === "snapshot-approximation" ? `Approximate delta: ${fp.label}` : fp.label, instrument: fp.instrument, reset, bars, coverage: total > 0 ? known / total : 0, version: DELTA_VERSION };
}
