/**
 * XFlow absorption, exhaustion and imbalance zones (B.36), computed from B.34 footprint bars.
 *
 * Original, transparent rules over public order-flow concepts. Every event is a description of what the bars
 * contain: not a signal, probability or confidence score, and not a claim about who traded. Events inherit the
 * footprint basis; on `snapshot-approximation` input each event says it is approximate.
 *
 * Rules (all thresholds are options; "row" = one footprint price row, "mean row volume" = bar volume / rows):
 *  - Absorption at an extreme ("extreme"): within the bottom (top) `edgeRows` rows, a row's sell-aggressor
 *    (buy-aggressor) volume is ≥ `absorbMult` × mean row volume and ≥ `minVolume`, and the bar closes at least
 *    `closeAwayRows` rows away from that extreme. Heavy selling at the low did not hold price down (bullish
 *    context), or heavy buying at the high did not hold price up (bearish context).
 *  - Absorption by effort without result ("effort"): |delta| ≥ `effortMult` × median |delta| of the previous
 *    `lookback` bars (at least 5 needed), while the bar body moves ≤ `resultRows` rows. The side is the delta's.
 *  - Exhaustion: in a bar of ≥ 3 rows, the total volume at the extreme row is ≤ `exhaustPct` × mean row volume.
 *    Trade thinned out at the top (buyers, bearish context) or bottom (sellers, bullish context).
 *  - Unfinished auction: the extreme row has both bid and ask volume (two-sided trade at the high or low).
 *    `revisitedAt` is set when a later bar trades beyond that extreme.
 *  - Imbalance zone: each B.34 stacked imbalance becomes a zone [from, to]. `testedAt` is set when a later bar's
 *    range overlaps it. Untested zones are "active".
 *
 * Causality: an event for bar i uses bars ≤ i only. The status fields `revisitedAt` / `testedAt` are filled in by
 * later bars and are never read back into any event. Events on a bar that is still forming are `provisional`.
 */
import type { Footprint, FootprintBar, FootprintBasis } from "./footprint.ts";

export const FLOW_EVENTS_VERSION = "xflow-events-1";

export type FlowEventKind = "absorption" | "exhaustion" | "unfinished-auction";
export type FlowEvent = {
  kind: FlowEventKind;
  /** "extreme" or "effort" for absorption; "high" or "low" for the others. */
  rule: "extreme" | "effort" | "high" | "low";
  /** The aggressor side the event is about. */
  side: "buy" | "sell";
  /** Descriptive context only; not a forecast. */
  context: "bullish" | "bearish";
  bar: number;
  t0: number;
  /** Row price (extreme events) or bar close (effort). */
  price: number;
  /** Aggressive volume the rule measured (row volume, or |delta| for effort). */
  volume: number;
  /** The measured multiple or share the threshold was applied to. */
  measure: number;
  provisional: boolean;
  /** Unfinished auctions only: index of the first later bar that traded beyond the extreme. */
  revisitedAt?: number | null;
  note: string;
};
export type ImbalanceZone = {
  side: "buy" | "sell";
  from: number;
  to: number;
  rows: number;
  bar: number;
  t0: number;
  provisional: boolean;
  /** Index of the first later bar whose range overlaps the zone; null while untested. */
  testedAt: number | null;
};
export type FlowEventsOptions = {
  edgeRows?: number;
  absorbMult?: number;
  minVolume?: number;
  closeAwayRows?: number;
  effortMult?: number;
  resultRows?: number;
  lookback?: number;
  exhaustPct?: number;
};
export type FlowEvents = {
  basis: FootprintBasis;
  label: string;
  instrument: string;
  options: Required<FlowEventsOptions>;
  events: FlowEvent[];
  zones: ImbalanceZone[];
  version: typeof FLOW_EVENTS_VERSION;
};

export const FLOW_EVENT_DEFAULTS: Required<FlowEventsOptions> = {
  edgeRows: 2, absorbMult: 2.5, minVolume: 1, closeAwayRows: 2, effortMult: 2, resultRows: 1, lookback: 20, exhaustPct: 0.1,
};

function check(o: Required<FlowEventsOptions>) {
  const pos = (k: keyof FlowEventsOptions, v: number) => { if (!(Number.isFinite(v) && v > 0)) throw new Error(`flowEvents: ${k} must be positive`); };
  pos("absorbMult", o.absorbMult); pos("effortMult", o.effortMult); pos("minVolume", o.minVolume);
  for (const k of ["edgeRows", "closeAwayRows", "lookback"] as const) if (!(Number.isInteger(o[k]) && o[k] >= 1)) throw new Error(`flowEvents: ${k} must be a positive integer`);
  if (!(Number.isInteger(o.resultRows) && o.resultRows >= 0)) throw new Error("flowEvents: resultRows must be a non-negative integer");
  if (!(o.exhaustPct >= 0 && o.exhaustPct < 1)) throw new Error("flowEvents: exhaustPct must be within 0…1");
}

const median = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

/** Absorption, exhaustion, unfinished-auction events and imbalance zones for a footprint, in time order. */
export function flowEvents(fp: Footprint, opts: FlowEventsOptions = {}): FlowEvents {
  const o = { ...FLOW_EVENT_DEFAULTS, ...opts };
  check(o);
  const approx = fp.basis === "snapshot-approximation";
  const tag = (s: string) => (approx ? `Approximate: ${s}` : s);
  const rs = fp.rowSize, eps = rs * 1e-6;
  const rowsBetween = (a: number, b: number) => Math.round(Math.abs(a - b) / rs);
  const events: FlowEvent[] = [];
  const zones: ImbalanceZone[] = [];
  const openAuctions: FlowEvent[] = [];

  fp.bars.forEach((b: FootprintBar, i) => {
    // Status updates from this bar for earlier zones and auctions (never read back into events).
    for (const z of zones) if (z.testedAt === null && z.bar < i && b.low <= z.to + eps && b.high >= z.from - eps) z.testedAt = i;
    for (const e of openAuctions) if (e.revisitedAt === null && e.bar < i && (e.rule === "high" ? b.high > e.price + eps : b.low < e.price - eps)) e.revisitedAt = i;

    const prov = !b.final;
    const n = b.cells.length;
    const mean = n ? b.volume / n : 0;
    const top = b.cells[0], bottom = b.cells[n - 1];
    const ev = (e: Omit<FlowEvent, "bar" | "t0" | "provisional">) => { const x: FlowEvent = { ...e, bar: i, t0: b.t0, provisional: prov }; events.push(x); return x; };

    if (n >= 3 && mean > 0) {
      // Absorption at the extremes.
      const lowRows = b.cells.slice(-o.edgeRows), highRows = b.cells.slice(0, o.edgeRows);
      const sellAt = lowRows.reduce((m, c) => (c.bid > m.bid ? c : m), lowRows[0]);
      if (sellAt.bid >= o.absorbMult * mean && sellAt.bid >= o.minVolume && rowsBetween(b.close, b.low) >= o.closeAwayRows)
        ev({ kind: "absorption", rule: "extreme", side: "sell", context: "bullish", price: sellAt.price, volume: sellAt.bid, measure: sellAt.bid / mean, note: tag(`Selling of ${sellAt.bid} at ${sellAt.price} (${(sellAt.bid / mean).toFixed(1)}× mean row) near the low; the bar closed ${rowsBetween(b.close, b.low)} rows above the low`) });
      const buyAt = highRows.reduce((m, c) => (c.ask > m.ask ? c : m), highRows[0]);
      if (buyAt.ask >= o.absorbMult * mean && buyAt.ask >= o.minVolume && rowsBetween(b.high, b.close) >= o.closeAwayRows)
        ev({ kind: "absorption", rule: "extreme", side: "buy", context: "bearish", price: buyAt.price, volume: buyAt.ask, measure: buyAt.ask / mean, note: tag(`Buying of ${buyAt.ask} at ${buyAt.price} (${(buyAt.ask / mean).toFixed(1)}× mean row) near the high; the bar closed ${rowsBetween(b.high, b.close)} rows below the high`) });
      // Exhaustion: thin aggressive volume at the extreme row.
      if (top.volume <= o.exhaustPct * mean)
        ev({ kind: "exhaustion", rule: "high", side: "buy", context: "bearish", price: top.price, volume: top.volume, measure: top.volume / mean, note: tag(`Only ${top.volume} traded at the high ${top.price} (${Math.round((100 * top.volume) / mean)}% of mean row)`) });
      if (bottom.volume <= o.exhaustPct * mean)
        ev({ kind: "exhaustion", rule: "low", side: "sell", context: "bullish", price: bottom.price, volume: bottom.volume, measure: bottom.volume / mean, note: tag(`Only ${bottom.volume} traded at the low ${bottom.price} (${Math.round((100 * bottom.volume) / mean)}% of mean row)`) });
    }
    if (n >= 2) {
      // Unfinished auctions: two-sided trade at the extreme.
      if (top.bid > 0 && top.ask > 0) openAuctions.push(ev({ kind: "unfinished-auction", rule: "high", side: "buy", context: "bearish", price: top.price, volume: top.bid + top.ask, measure: Math.min(top.bid, top.ask), revisitedAt: null, note: tag(`Both sides traded at the high ${top.price} (${top.bid} × ${top.ask})`) }));
      if (bottom.bid > 0 && bottom.ask > 0) openAuctions.push(ev({ kind: "unfinished-auction", rule: "low", side: "sell", context: "bullish", price: bottom.price, volume: bottom.bid + bottom.ask, measure: Math.min(bottom.bid, bottom.ask), revisitedAt: null, note: tag(`Both sides traded at the low ${bottom.price} (${bottom.bid} × ${bottom.ask})`) }));
    }
    // Effort without result, against the previous `lookback` bars only.
    const prev = fp.bars.slice(Math.max(0, i - o.lookback), i);
    if (prev.length >= 5 && b.delta !== 0) {
      const med = median(prev.map((p) => Math.abs(p.delta)));
      const body = rowsBetween(b.close, b.open);
      if (med > 0 && Math.abs(b.delta) >= o.effortMult * med && body <= o.resultRows) {
        const side = b.delta > 0 ? "buy" : "sell";
        ev({ kind: "absorption", rule: "effort", side, context: side === "buy" ? "bearish" : "bullish", price: b.close, volume: Math.abs(b.delta), measure: Math.abs(b.delta) / med, note: tag(`Delta ${b.delta > 0 ? "+" : ""}${b.delta} (${(Math.abs(b.delta) / med).toFixed(1)}× median of ${prev.length} prior bars) moved the bar ${body} row${body === 1 ? "" : "s"}`) });
      }
    }
    for (const s of b.stacked) zones.push({ side: s.side, from: s.from, to: s.to, rows: s.rows, bar: i, t0: b.t0, provisional: prov, testedAt: null });
  });

  return { basis: fp.basis, label: approx ? `Approximate order-flow events: ${fp.label}` : fp.label, instrument: fp.instrument, options: o, events, zones, version: FLOW_EVENTS_VERSION };
}
