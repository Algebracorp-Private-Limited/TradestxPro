/**
 * XReversal Intelligence (Phase 4.1B package B.53) — an ORIGINAL TradestXPro methodology.
 *
 * It does not reproduce, and is not claimed to reproduce, any third-party reversal study. It combines evidence that
 * existing, separately tested TradestXPro engines already produce, and follows each potential reversal through a
 * documented lifecycle. Nothing here is a forecast, a signal to trade, or a probability.
 *
 * Evidence ("components"), each attached to a bar and a side ("top" = a potential reversal down from a high,
 * "bottom" = a potential reversal up from a low):
 *  - volume exhaustion: B.23 volume climax (a volume spike on a wide bar that closes at a 20-bar closing extreme);
 *  - failed breakout: B.41 stop-run sweep (traded beyond a prior extreme and closed back inside), at its confirm bar;
 *  - candlestick confirmation: a bearish (bullish) B.17 candlestick detection, supplied by the caller;
 *  - OI reversal: on a bar that makes a 20-bar closing high (low), futures OI falls — conventionally "short covering"
 *    ("long unwinding"). OI does not identify who traded; the label is the conventional name only;
 *  - absorption, delta divergence, large trades and liquidity withdrawal: only from a trades file or depth recording
 *    the user loaded (B.34–B.41). They are never inferred from bars;
 *  - gamma concentration: the formation extreme lies within `gammaAtr` ATR of a modelled gamma wall or flip (B.44).
 *    The chain is a current snapshot, so it is used only for formations on or after the bar it was taken at, and it
 *    never decides the side: modelled gamma is not dealer positioning, and neither sign is bullish or bearish.
 *
 * Components are grouped so that correlated evidence is counted once: price (failed breakout, candlestick), volume
 * (exhaustion, large trades), flow (absorption, delta divergence), open interest, liquidity and gamma. The score of a
 * formation is the number of distinct groups present — a documented additive count, not a probability.
 *
 * Lifecycle, all decided from completed bars, each bar using only itself and earlier bars:
 *  - FORMING: at bar i, components from at least `minGroups` distinct groups fall in the window [i − window + 1, i] on
 *    the same side, and the window's extreme (highest high for a top) is the highest high of the last `extremeLookback`
 *    bars. Trigger = the lowest low (top) / highest high (bottom) of the window.
 *  - CONFIRMED: a later bar, within `confirmBars`, closes beyond the trigger.
 *  - INVALIDATED: a bar closes beyond the formation extreme (before or after confirmation).
 *  - EXPIRED: not confirmed within `confirmBars`.
 * Conditional target = the most recent swing pivot (B.04 pivots, confirmed by the formation bar) on the far side of
 * the trigger. Outcome (confirmed formations only, over `outcomeBars` after confirmation): "target" if price reaches
 * the target before closing beyond the extreme, "invalidated" if the reverse, "ambiguous" if both happen on one bar,
 * "neither" otherwise, "pending" while the window is open. A baseline applies the same rule to every bar that made a
 * new `extremeLookback` extreme without a formation, so the frequencies can be compared. Frequencies are this
 * history's counts with Wilson intervals, not probabilities.
 */
import { pivots, type OBar, type Pivot } from "../analytics/core.ts";
import { windowAtr } from "../analytics/channel.ts";
import { volumeEvents } from "../analytics/xvolume.ts";
import { wilson } from "../analytics/forecast.ts";
import { stopRunSweeps } from "../liquidity/sweeps.ts";

export const XREVERSAL_VERSION = "xreversal-1";

export type RevSide = "top" | "bottom";
export type ComponentKind =
  | "volume-exhaustion" | "failed-breakout" | "candlestick" | "oi-reversal"
  | "absorption" | "delta-divergence" | "large-trade" | "liquidity-withdrawal" | "gamma-concentration";
export type ComponentGroup = "price" | "volume" | "flow" | "oi" | "liquidity" | "gamma";

export const COMPONENT_GROUP: Record<ComponentKind, ComponentGroup> = {
  "failed-breakout": "price", candlestick: "price",
  "volume-exhaustion": "volume", "large-trade": "volume",
  absorption: "flow", "delta-divergence": "flow",
  "oi-reversal": "oi", "liquidity-withdrawal": "liquidity", "gamma-concentration": "gamma",
};
export const COMPONENT_LABEL: Record<ComponentKind, string> = {
  "volume-exhaustion": "Volume exhaustion", "failed-breakout": "Failed breakout", candlestick: "Candlestick",
  "oi-reversal": "OI reversal", absorption: "Absorption", "delta-divergence": "Delta divergence",
  "large-trade": "Large trade", "liquidity-withdrawal": "Liquidity withdrawal", "gamma-concentration": "Gamma concentration",
};

export type Evidence = { kind: ComponentKind; side: RevSide; index: number; note: string };

/** Caller-supplied evidence. Flow evidence carries a time and is placed on the chart bar that contains it. */
export type CandleInput = { index: number; direction: "bullish" | "bearish" | "neutral"; name: string };
export type FlowInput = { t: number; kind: "absorption" | "delta-divergence" | "large-trade" | "liquidity-withdrawal"; side: RevSide; note: string; basis: string };
export type GammaInput = { levels: { price: number; label: string }[]; fromIndex: number };

export type XReversalOptions = {
  window?: number; minGroups?: number; extremeLookback?: number; confirmBars?: number; outcomeBars?: number;
  atrN?: number; gammaAtr?: number; pivotK?: number;
};
export const XREVERSAL_DEFAULTS: Required<XReversalOptions> = {
  window: 3, minGroups: 2, extremeLookback: 20, confirmBars: 5, outcomeBars: 20, atrN: 14, gammaAtr: 0.5, pivotK: 3,
};

export type Outcome = "target" | "invalidated" | "ambiguous" | "neither" | "pending" | "no-target";
export type RevState = "forming" | "confirmed" | "invalidated" | "expired";

export type Formation = {
  side: RevSide;
  /** Bar at which the formation became known. */
  index: number;
  /** First bar of the evidence window. */
  from: number;
  extreme: number;
  extremeIndex: number;
  trigger: number;
  evidence: Evidence[];
  groups: ComponentGroup[];
  score: number;
  target: number | null;
  state: RevState;
  confirmedAt: number | null;
  /** Bar at which the state became invalidated or expired. */
  endedAt: number | null;
  outcome: Outcome | null;
  outcomeAt: number | null;
};

export type OutcomeStats = { n: number; target: number; invalidated: number; ambiguous: number; neither: number; pending: number; noTarget: number; targetShare: number | null; ci: [number, number] | null };

export type ComponentStatus = { kind: ComponentKind; available: boolean; count: number; reason: string };

export type XReversalResult = {
  version: typeof XREVERSAL_VERSION;
  options: Required<XReversalOptions>;
  bars: number;
  components: ComponentStatus[];
  evidence: Evidence[];
  formations: Formation[];
  stats: { formations: OutcomeStats; byScore: Record<string, OutcomeStats>; baseline: OutcomeStats };
  label: string;
};

/** Index of the bar whose [t, nextT) contains time t (null when outside the bars). */
export function barIndexAt(times: readonly number[], t: number): number | null {
  if (!times.length || t < times[0]) return null;
  let lo = 0, hi = times.length - 1;
  while (lo < hi) { const m = (lo + hi + 1) >> 1; if (times[m] <= t) lo = m; else hi = m - 1; }
  return lo;
}

function closingExtreme(bars: readonly OBar[], i: number, n: number, side: RevSide): boolean {
  if (i < n - 1) return false;
  for (let j = i - n + 1; j < i; j++) if (side === "top" ? bars[j].c > bars[i].c : bars[j].c < bars[i].c) return false;
  return true;
}

function emptyStats(): OutcomeStats {
  return { n: 0, target: 0, invalidated: 0, ambiguous: 0, neither: 0, pending: 0, noTarget: 0, targetShare: null, ci: null };
}
function addOutcome(s: OutcomeStats, o: Outcome) {
  s.n++;
  if (o === "target") s.target++; else if (o === "invalidated") s.invalidated++; else if (o === "ambiguous") s.ambiguous++;
  else if (o === "neither") s.neither++; else if (o === "pending") s.pending++; else s.noTarget++;
}
function finish(s: OutcomeStats): OutcomeStats {
  const decided = s.target + s.invalidated + s.ambiguous + s.neither;
  if (decided > 0) { s.targetShare = s.target / decided; s.ci = wilson(s.target, decided); }
  return s;
}

/** Outcome of a move away from `extreme` toward `target`, judged on bars start..start+len-1. */
function judge(bars: readonly OBar[], side: RevSide, extreme: number, target: number | null, start: number, len: number): { outcome: Outcome; at: number | null } {
  if (target === null) return { outcome: "no-target", at: null };
  const end = Math.min(bars.length - 1, start + len - 1);
  for (let j = start; j <= end; j++) {
    const b = bars[j];
    const hit = side === "top" ? b.l <= target : b.h >= target;
    const broke = side === "top" ? b.c > extreme : b.c < extreme;
    if (hit && broke) return { outcome: "ambiguous", at: j };
    if (hit) return { outcome: "target", at: j };
    if (broke) return { outcome: "invalidated", at: j };
  }
  return start + len - 1 <= bars.length - 1 ? { outcome: "neither", at: start + len - 1 } : { outcome: "pending", at: null };
}

/**
 * The latest pivot confirmed by bar i beyond the trigger (a swing low below it for a top, a swing high above it for a
 * bottom). `piv` is every pivot of the series in bar order; pivots(bars, i, k) is exactly its entries with
 * confirmedAt <= i, so searching backwards from the last of those gives the same answer without rescanning the bars.
 */
function targetFor(piv: readonly Pivot[], i: number, side: RevSide, trigger: number): number | null {
  let lo = 0, hi = piv.length; // first pivot confirmed after i
  while (lo < hi) { const m = (lo + hi) >> 1; if (piv[m].confirmedAt <= i) lo = m + 1; else hi = m; }
  for (let j = lo - 1; j >= 0; j--) {
    const p = piv[j];
    if (side === "top" ? p.kind === "low" && p.price < trigger : p.kind === "high" && p.price > trigger) return p.price;
  }
  return null;
}

/**
 * Runs XReversal on completed bars. `oi` is futures OI aligned to the bars (NaN where missing); candlestick, flow and
 * gamma inputs are optional. Every component that has no input is reported as unavailable with the reason.
 */
export function xreversal(
  bars: readonly OBar[],
  inputs: { oi?: readonly number[]; candles?: readonly CandleInput[]; flow?: readonly FlowInput[]; gamma?: GammaInput | null } = {},
  opts: XReversalOptions = {},
): XReversalResult {
  const o = { ...XREVERSAL_DEFAULTS, ...opts };
  if (!(o.window >= 1 && o.minGroups >= 1 && o.extremeLookback >= 2 && o.confirmBars >= 1 && o.outcomeBars >= 1)) throw new Error("xreversal: invalid options");
  const n = bars.length;
  const ev: Evidence[] = [];
  const status = new Map<ComponentKind, ComponentStatus>();
  const set = (kind: ComponentKind, available: boolean, reason: string) => status.set(kind, { kind, available, count: 0, reason });

  // Volume exhaustion (B.23 climax events).
  const hasVol = bars.some((b) => (b.v ?? 0) > 0);
  set("volume-exhaustion", hasVol, hasVol ? "B.23 volume climax" : "No volume on these bars");
  if (hasVol) {
    for (const e of volumeEvents(bars.map((b) => ({ t: b.t, o: b.o, h: b.h, l: b.l, c: b.c, v: b.v ?? 0 })))) {
      if (e.kind === "climax-up") ev.push({ kind: "volume-exhaustion", side: "top", index: e.index, note: `Volume climax at a 20-bar closing high (z ${e.z})` });
      if (e.kind === "climax-down") ev.push({ kind: "volume-exhaustion", side: "bottom", index: e.index, note: `Volume climax at a 20-bar closing low (z ${e.z})` });
    }
  }

  // Failed breakout (B.41 sweeps, known at the confirm bar).
  set("failed-breakout", true, "B.41 stop-run sweep");
  if (n >= o.extremeLookback + 2) {
    for (const s of stopRunSweeps(bars, { lookback: o.extremeLookback }).sweeps) {
      ev.push({ kind: "failed-breakout", side: s.kind === "high-sweep" ? "top" : "bottom", index: s.confirmIndex, note: `Traded ${s.kind === "high-sweep" ? "above" : "below"} the ${o.extremeLookback}-bar extreme ${s.level} and closed back inside` });
    }
  }

  // Candlestick detections (B.17), supplied by the caller.
  set("candlestick", !!inputs.candles, inputs.candles ? "B.17 candlestick detections" : "Candlestick detections not loaded");
  for (const c of inputs.candles ?? []) {
    if (c.index < 0 || c.index >= n || c.direction === "neutral") continue;
    ev.push({ kind: "candlestick", side: c.direction === "bearish" ? "top" : "bottom", index: c.index, note: `${c.name} (${c.direction})` });
  }

  // OI reversal: OI falls on a bar that makes a closing extreme.
  const oi = inputs.oi;
  const oiOk = !!oi && oi.length === n && oi.filter(Number.isFinite).length >= 2;
  set("oi-reversal", oiOk, oiOk ? "Futures OI (end of day)" : "Open interest not available for these bars (daily F&O only)");
  if (oiOk) {
    for (let i = 1; i < n; i++) {
      if (!Number.isFinite(oi![i]) || !Number.isFinite(oi![i - 1]) || !(oi![i] < oi![i - 1])) continue;
      if (closingExtreme(bars, i, o.extremeLookback, "top")) ev.push({ kind: "oi-reversal", side: "top", index: i, note: "Closing high with falling OI (conventionally short covering; OI does not show who traded)" });
      else if (closingExtreme(bars, i, o.extremeLookback, "bottom")) ev.push({ kind: "oi-reversal", side: "bottom", index: i, note: "Closing low with falling OI (conventionally long unwinding; OI does not show who traded)" });
    }
  }

  // Flow evidence from a loaded trades file or depth recording.
  const times = bars.map((b) => b.t);
  const flowKinds = ["absorption", "delta-divergence", "large-trade", "liquidity-withdrawal"] as const;
  for (const k of flowKinds) {
    const have = (inputs.flow ?? []).some((f) => f.kind === k);
    set(k, have, have ? "From the loaded file" : k === "liquidity-withdrawal" ? "Needs a depth recording (no live depth feed)" : "Needs a trades file (no live trade feed)");
  }
  for (const f of inputs.flow ?? []) {
    const i = barIndexAt(times, f.t);
    if (i === null) continue;
    ev.push({ kind: f.kind, side: f.side, index: i, note: `${f.note} [${f.basis}]` });
  }

  // Gamma concentration: decided per formation below.
  const g = inputs.gamma;
  set("gamma-concentration", !!g && g.levels.length > 0, g && g.levels.length ? "Modelled gamma walls and flip (B.44); current snapshot only" : "Gamma levels not loaded");

  ev.sort((a, b) => a.index - b.index || a.kind.localeCompare(b.kind));
  for (const e of ev) status.get(e.kind)!.count++;

  const atr = windowAtr(bars, o.atrN);
  const piv = pivots(bars, n - 1, o.pivotK); // every pivot, once; targetFor reads those confirmed by each bar
  const formations: Formation[] = [];
  const byIndex: Evidence[][] = Array.from({ length: n }, () => []);
  for (const e of ev) byIndex[e.index].push(e);
  const busyUntil: Record<RevSide, number> = { top: -1, bottom: -1 };

  for (let i = 0; i < n; i++) {
    for (const side of ["top", "bottom"] as const) {
      if (i <= busyUntil[side]) continue;
      const from = Math.max(0, i - o.window + 1);
      const inWin: Evidence[] = [];
      for (let j = from; j <= i; j++) for (const e of byIndex[j]) if (e.side === side) inWin.push(e);
      if (!inWin.some((e) => e.index === i)) continue; // becomes known only when new evidence arrives
      let ext = side === "top" ? -Infinity : Infinity, extI = from, trig = side === "top" ? Infinity : -Infinity;
      for (let j = from; j <= i; j++) {
        if (side === "top" ? bars[j].h > ext : bars[j].l < ext) { ext = side === "top" ? bars[j].h : bars[j].l; extI = j; }
        trig = side === "top" ? Math.min(trig, bars[j].l) : Math.max(trig, bars[j].h);
      }
      if (i < o.extremeLookback - 1) continue;
      let isExt = true;
      for (let j = i - o.extremeLookback + 1; j <= i; j++) if (side === "top" ? bars[j].h > ext : bars[j].l < ext) { isExt = false; break; }
      if (!isExt) continue;
      const evidence = [...inWin];
      if (g && g.levels.length && i >= g.fromIndex && Number.isFinite(atr[i])) {
        const near = g.levels.find((l) => Math.abs(l.price - ext) <= o.gammaAtr * atr[i]);
        if (near) evidence.push({ kind: "gamma-concentration", side, index: i, note: `Extreme within ${o.gammaAtr} ATR of modelled ${near.label} ${near.price} (not dealer positioning)` });
      }
      const groups = [...new Set(evidence.map((e) => COMPONENT_GROUP[e.kind]))].sort();
      if (groups.length < o.minGroups) continue;

      const f: Formation = { side, index: i, from, extreme: ext, extremeIndex: extI, trigger: trig, evidence, groups, score: groups.length, target: targetFor(piv, i, side, trig), state: "forming", confirmedAt: null, endedAt: null, outcome: null, outcomeAt: null };
      let j = i + 1;
      for (; j < n && j <= i + o.confirmBars; j++) {
        const c = bars[j].c;
        if (side === "top" ? c > ext : c < ext) { f.state = "invalidated"; f.endedAt = j; break; }
        if (side === "top" ? c < trig : c > trig) { f.state = "confirmed"; f.confirmedAt = j; break; }
      }
      if (f.state === "forming" && i + o.confirmBars <= n - 1) { f.state = "expired"; f.endedAt = i + o.confirmBars; }
      if (f.confirmedAt !== null) {
        const r = judge(bars, side, ext, f.target, f.confirmedAt + 1, o.outcomeBars);
        f.outcome = r.outcome; f.outcomeAt = r.at;
        if (r.outcome === "invalidated") { f.state = "invalidated"; f.endedAt = r.at; }
      }
      busyUntil[side] = f.endedAt ?? (f.outcomeAt ?? n - 1);
      if (f.state === "confirmed" && f.outcome === "pending") busyUntil[side] = n - 1;
      formations.push(f);
    }
  }

  // Statistics: confirmed formations, by score, and the new-extreme baseline.
  const all = emptyStats();
  const byScore: Record<string, OutcomeStats> = {};
  const formedAt = new Set(formations.map((f) => `${f.side}:${f.extremeIndex}`));
  for (const f of formations) {
    if (f.confirmedAt === null || f.outcome === null) continue;
    addOutcome(all, f.outcome);
    addOutcome((byScore[String(f.score)] ??= emptyStats()), f.outcome);
  }
  const base = emptyStats();
  for (let i = o.extremeLookback - 1; i < n; i++) {
    for (const side of ["top", "bottom"] as const) {
      let isExt = true;
      for (let j = i - o.extremeLookback + 1; j < i; j++) if (side === "top" ? bars[j].h >= bars[i].h : bars[j].l <= bars[i].l) { isExt = false; break; }
      if (!isExt || formedAt.has(`${side}:${i}`)) continue;
      const ext = side === "top" ? bars[i].h : bars[i].l;
      const tgt = targetFor(piv, i, side, side === "top" ? bars[i].l : bars[i].h);
      addOutcome(base, judge(bars, side, ext, tgt, i + 1, o.outcomeBars).outcome);
    }
  }
  for (const s of Object.values(byScore)) finish(s);

  return {
    version: XREVERSAL_VERSION,
    options: o,
    bars: n,
    components: [...status.values()],
    evidence: ev,
    formations,
    stats: { formations: finish(all), byScore, baseline: finish(base) },
    label: "XReversal (original TradestXPro methodology): potential reversals where independent evidence agrees. Counts are this history's frequencies, not probabilities.",
  };
}

/** Flow evidence from a footprint's flow events, delta divergences and big trades (B.35, B.36, B.38). */
export function flowEvidence(src: {
  basis: string;
  events?: readonly { kind: string; context: "bullish" | "bearish"; t0: number; note: string; provisional?: boolean }[];
  deltaBars?: readonly { t0: number; divergences: readonly { side: "bullish" | "bearish"; note: string }[]; final: boolean }[];
  bigTrades?: readonly { t0: number; qty: number; price: number; side: string }[];
  bigTradeSide?: (t: { side: string }) => RevSide | null;
  withdrawals?: readonly { t: number; side: "bid" | "ask"; note: string }[];
}): FlowInput[] {
  const out: FlowInput[] = [];
  for (const e of src.events ?? []) {
    if (e.kind !== "absorption" || e.provisional) continue;
    out.push({ t: e.t0, kind: "absorption", side: e.context === "bearish" ? "top" : "bottom", note: e.note, basis: src.basis });
  }
  for (const b of src.deltaBars ?? []) {
    if (!b.final) continue;
    for (const d of b.divergences) out.push({ t: b.t0, kind: "delta-divergence", side: d.side === "bearish" ? "top" : "bottom", note: d.note, basis: src.basis });
  }
  for (const t of src.bigTrades ?? []) {
    const side = src.bigTradeSide ? src.bigTradeSide(t) : null;
    if (side) out.push({ t: t.t0, kind: "large-trade", side, note: `Large ${t.side} print ${t.qty} at ${t.price}`, basis: src.basis });
  }
  // Withdrawn bid liquidity under a high and withdrawn ask liquidity over a low are recorded descriptively; the side
  // follows the book side that thinned (bid thinning → top, ask thinning → bottom).
  for (const w of src.withdrawals ?? []) out.push({ t: w.t, kind: "liquidity-withdrawal", side: w.side === "bid" ? "top" : "bottom", note: w.note, basis: src.basis });
  return out;
}
