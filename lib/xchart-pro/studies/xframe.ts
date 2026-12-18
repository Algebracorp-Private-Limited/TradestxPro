/**
 * XFrame Intelligence (B.52): an original TradestXPro methodology that frames each period (an IST session on
 * intraday charts, a week on daily charts) against the previous period's value and states what happened historically
 * under the same conditions. It does not reproduce, and is not claimed to reproduce, any third-party study.
 *
 * Per completed period k (with a profile for k and k−1; B.11 OHLCV approximation of volume at price):
 *   value         POC, VAH, VAL of k (70% value area)
 *   open          location of k's first open against k−1: above range, above value, in value, below value, below range
 *   acceptance    per edge (VAH, VAL) of k−1: accepted beyond it (`acceptBars` consecutive closes beyond, index
 *                 recorded), rejected (traded beyond, not accepted, period closed back inside value) or not reached
 *   migration     k's value area against k−1's (B.23 `valueMigration` rules)
 *   composite     open against the composite value of the previous `compositeN` periods
 *   higher frame  open against the previous higher period's value (week for sessions, month for weeks); agreement
 *                 with the primary frame is flagged
 *   levels        k−1 VAH + {0.5, 1}·ATR and VAL − {0.5, 1}·ATR, ATR(14) at the bar before k's open
 *   outcome       k's return (close vs open, %), range in ATR, up/down/flat
 *
 * Walk-forward statistics (state = opening location): for period k, the table of earlier completed periods with the
 * same state gives the up share (Wilson 95%), the 10/50/90% return quantiles and the median range. Cells with fewer
 * than `minSample` periods are hidden. Out of sample, each period with a table is scored: did the bias side happen,
 * and did the return fall inside the conditional 10–90% interval (nominal 80% coverage)? Bias persistence is the
 * lag-1 agreement of period direction. The current period's scenario is the conditional distribution for its open
 * location, translated into prices from its open: a historical distribution with its sample size, never a forecast.
 */
import { atrSeries } from "../analytics/core.ts";
import { quantileSorted, wilson } from "../analytics/forecast.ts";
import { volumeProfile } from "../analytics/volume-profile.ts";
import { periodProfiles, valueMigration, volumeUnavailable, type Migration, type PeriodProfile, type ProfilePeriod, type XVBar } from "../analytics/xvolume.ts";

export const XFRAME_VERSION = "xframe-1";
export const OPEN_LOCATIONS = ["above range", "above value", "in value", "below value", "below range"] as const;
export type OpenLocation = (typeof OPEN_LOCATIONS)[number];
export type EdgeResult = { result: "accepted" | "rejected" | "not reached"; index: number | null };
export type Value = { poc: number; vah: number; val: number; high: number; low: number };
export type Frame = {
  key: string; from: number; to: number; prevKey: string; value: Value; prev: Value;
  open: number; openLocation: OpenLocation; vah: EdgeResult; val: EdgeResult; migration: Migration;
  composite: OpenLocation | null; higher: OpenLocation | null; agrees: boolean | null;
  levels: { atr: number | null; up: [number, number] | null; down: [number, number] | null };
  ret: number; rangeAtr: number | null; direction: "up" | "down" | "flat";
  oos: { n: number; upShare: number; bias: "up" | "down" | null; hit: boolean | null; covered: boolean | null } | null;
};
export type Cell = { state: OpenLocation; n: number; up: number; down: number; upShare: number | null; ci: [number, number] | null; q10: number | null; q50: number | null; q90: number | null; rangeAtr: number | null; hidden: boolean };
export type Scenario = {
  key: string; from: number; open: number; openLocation: OpenLocation; prev: Value; cell: Cell;
  prices: { q10: number; q50: number; q90: number } | null; levels: Frame["levels"]; higher: OpenLocation | null; composite: OpenLocation | null;
};
export type XFrameComponent = { id: string; label: string; available: boolean; reason: string };
export type XFrameOptions = { acceptBars?: number; minSample?: number; compositeN?: number; flatPct?: number; maxPeriods?: number };
export const XFRAME_DEFAULTS: Required<XFrameOptions> = { acceptBars: 2, minSample: 8, compositeN: 5, flatPct: 0.05, maxPeriods: 400 };
export type XFrameResult =
  | { status: "unavailable"; reason: string }
  | {
    status: "ok"; version: typeof XFRAME_VERSION; period: ProfilePeriod; higher: ProfilePeriod | null; frames: Frame[]; table: Cell[];
    scenario: Scenario | null; developing: { key: string; from: number } | null;
    validation: { scored: number; hits: number; hitShare: number | null; hitCi: [number, number] | null; baseUpShare: number | null; covered: number; coverage: number | null; nominal: number };
    persistence: { pairs: number; same: number; share: number | null; ci: [number, number] | null };
    components: XFrameComponent[]; options: Required<XFrameOptions>; label: string;
  };

export const XFRAME_LABEL = "Value areas come from approximate volume profiles (bar volume spread over each bar's range). Outcome tables are walk-forward historical frequencies with their sample sizes, not probabilities or forecasts.";

const round = (x: number, d = 4) => Math.round(x * 10 ** d) / 10 ** d;

/** Primary and higher frame periods for a chart timeframe. */
export function framePeriods(tf: string): { period: ProfilePeriod; higher: ProfilePeriod | null } | null {
  if (/^\d+m$/.test(tf) || /^\d+h$/i.test(tf) || /^\d+$/.test(tf)) return { period: "session", higher: "week" };
  if (tf === "1D" || tf === "D") return { period: "week", higher: "month" };
  return null;
}

export function openLocation(open: number, v: Value): OpenLocation {
  if (open > v.high) return "above range";
  if (open > v.vah) return "above value";
  if (open < v.low) return "below range";
  if (open < v.val) return "below value";
  return "in value";
}

/** Value area and range of a profiled period (exported for the B.69 strategy adapter). */
export const valueOf = (q: PeriodProfile, bars: readonly XVBar[]): Value => {
  let high = -Infinity, low = Infinity;
  for (let i = q.from; i <= q.to; i++) { high = Math.max(high, bars[i].h); low = Math.min(low, bars[i].l); }
  return { poc: q.profile!.pocPrice, vah: q.profile!.vah, val: q.profile!.val, high, low };
};

/** Acceptance beyond an edge within [from, to]: `n` consecutive closes beyond it; rejection: traded beyond, closed back inside value. */
export function edgeResult(bars: readonly XVBar[], from: number, to: number, level: number, side: "above" | "below", n: number, insideAtEnd: boolean): EdgeResult {
  let run = 0, traded = false;
  for (let i = from; i <= to; i++) {
    const b = bars[i];
    if (side === "above" ? b.h > level : b.l < level) traded = true;
    run = (side === "above" ? b.c > level : b.c < level) ? run + 1 : 0;
    if (run >= n) return { result: "accepted", index: i };
  }
  return traded && insideAtEnd ? { result: "rejected", index: to } : { result: "not reached", index: null };
}

function cellOf(state: OpenLocation, past: readonly Frame[], minSample: number): Cell {
  const xs = past.filter((f) => f.openLocation === state);
  const up = xs.filter((f) => f.direction === "up").length, down = xs.filter((f) => f.direction === "down").length;
  const rs = xs.map((f) => f.ret).sort((a, b) => a - b), rg = xs.map((f) => f.rangeAtr).filter((x): x is number => x !== null).sort((a, b) => a - b);
  const hidden = xs.length < minSample;
  return {
    state, n: xs.length, up, down,
    upShare: !hidden && up + down ? round(up / (up + down)) : null, ci: !hidden && up + down ? wilson(up, up + down) : null,
    q10: hidden ? null : round(quantileSorted(rs, 0.1)), q50: hidden ? null : round(quantileSorted(rs, 0.5)), q90: hidden ? null : round(quantileSorted(rs, 0.9)),
    rangeAtr: hidden || !rg.length ? null : round(quantileSorted(rg, 0.5), 2), hidden,
  };
}

export function xframe(bars: readonly XVBar[], ctx: { period: ProfilePeriod; higher?: ProfilePeriod | null }, options: XFrameOptions = {}): XFrameResult {
  const o = { ...XFRAME_DEFAULTS, ...options };
  const why = volumeUnavailable(bars);
  if (why) return { status: "unavailable", reason: why };
  const pp = periodProfiles(bars, ctx.period, { maxPeriods: o.maxPeriods });
  const done = pp.periods.filter((q) => !q.developing && q.profile);
  if (done.length < 3) return { status: "unavailable", reason: pp.reason ?? `Needs at least 3 completed ${ctx.period}s with a profile (have ${done.length}).` };
  const A = atrSeries(bars, bars.length - 1);
  const hp = ctx.higher ? periodProfiles(bars, ctx.higher, { maxPeriods: o.maxPeriods }).periods.filter((q) => !q.developing && q.profile) : [];
  const compositeValue = (k: number): Value | null => {
    const prevs = pp.periods.slice(Math.max(0, k - o.compositeN), k).filter((q) => q.profile);
    if (prevs.length < 2) return null;
    const from = prevs[0].from, to = prevs[prevs.length - 1].to;
    const p = volumeProfile(bars.slice(from, to + 1).map((b) => ({ o: b.o, h: b.h, l: b.l, c: b.c, v: b.v })));
    if (!p) return null;
    let high = -Infinity, low = Infinity;
    for (let i = from; i <= to; i++) { high = Math.max(high, bars[i].h); low = Math.min(low, bars[i].l); }
    return { poc: p.pocPrice, vah: p.vah, val: p.val, high, low };
  };
  const higherValue = (at: number): Value | null => {
    // The latest higher period that ended before `at`.
    const q = [...hp].reverse().find((x) => x.to < at);
    return q ? valueOf(q, bars) : null;
  };
  const levelsAt = (i: number, prev: Value): Frame["levels"] => {
    const a = i > 0 && Number.isFinite(A[i - 1]) ? A[i - 1] : null;
    return { atr: a === null ? null : round(a), up: a === null ? null : [round(prev.vah + 0.5 * a), round(prev.vah + a)], down: a === null ? null : [round(prev.val - 0.5 * a), round(prev.val - a)] };
  };

  const frames: Frame[] = [];
  const idx = new Map(pp.periods.map((q, k) => [q.key, k]));
  for (let j = 1; j < done.length; j++) {
    const q = done[j], p = done[j - 1];
    const k = idx.get(q.key)!;
    if (idx.get(p.key)! !== k - 1) continue; // the previous period has no profile: no frame
    const prev = valueOf(p, bars), value = valueOf(q, bars), open = bars[q.from].o, close = bars[q.to].c;
    const insideAtEnd = close <= prev.vah && close >= prev.val;
    const ret = round(((close - open) / open) * 100);
    const lv = levelsAt(q.from, prev);
    const cv = compositeValue(k), hv = higherValue(q.from);
    const loc = openLocation(open, prev);
    const higher = hv ? openLocation(open, hv) : null;
    const side = (l: OpenLocation) => (l.startsWith("above") ? 1 : l.startsWith("below") ? -1 : 0);
    frames.push({
      key: q.key, from: q.from, to: q.to, prevKey: p.key, value, prev, open, openLocation: loc,
      vah: edgeResult(bars, q.from, q.to, prev.vah, "above", o.acceptBars, insideAtEnd),
      val: edgeResult(bars, q.from, q.to, prev.val, "below", o.acceptBars, insideAtEnd),
      migration: valueMigration([p, q])[0].relation,
      composite: cv ? openLocation(open, cv) : null, higher, agrees: higher === null ? null : side(higher) === side(loc),
      levels: lv, ret, rangeAtr: lv.atr ? round((value.high - value.low) / lv.atr, 2) : null,
      direction: Math.abs(ret) < o.flatPct ? "flat" : ret > 0 ? "up" : "down", oos: null,
    });
  }
  // Walk-forward scoring: each frame against the table of earlier frames only.
  let scored = 0, hits = 0, covered = 0, covN = 0;
  for (let k = 0; k < frames.length; k++) {
    const f = frames[k], c = cellOf(f.openLocation, frames.slice(0, k), o.minSample);
    if (c.hidden) continue;
    const bias = c.upShare === null || c.upShare === 0.5 ? null : c.upShare > 0.5 ? "up" : "down";
    const hit = bias === null || f.direction === "flat" ? null : f.direction === bias;
    const cov = c.q10 !== null && c.q90 !== null ? f.ret >= c.q10 && f.ret <= c.q90 : null;
    f.oos = { n: c.n, upShare: c.upShare ?? NaN, bias, hit, covered: cov };
    if (hit !== null) { scored++; if (hit) hits++; }
    if (cov !== null) { covN++; if (cov) covered++; }
  }
  const dirs = frames.filter((f) => f.direction !== "flat");
  const ups = dirs.filter((f) => f.direction === "up").length;
  let pairs = 0, same = 0;
  for (let k = 1; k < frames.length; k++) {
    const a = frames[k - 1].direction, b = frames[k].direction;
    if (a === "flat" || b === "flat") continue;
    pairs++; if (a === b) same++;
  }
  const table = OPEN_LOCATIONS.map((s) => cellOf(s, frames, o.minSample));

  // The developing period: its open is known at its first bar; its scenario uses completed frames only.
  const last = pp.periods[pp.periods.length - 1];
  const lastDone = done[done.length - 1];
  let scenario: Scenario | null = null;
  const developing = last.developing ? { key: last.key, from: last.from } : null;
  if (developing && idx.get(lastDone.key) === pp.periods.length - 2) {
    const prev = valueOf(lastDone, bars), open = bars[last.from].o, loc = openLocation(open, prev);
    const cell = cellOf(loc, frames, o.minSample), hv = higherValue(last.from), cv = compositeValue(pp.periods.length - 1);
    scenario = {
      key: last.key, from: last.from, open, openLocation: loc, prev, cell, levels: levelsAt(last.from, prev),
      prices: cell.hidden ? null : { q10: round(open * (1 + cell.q10! / 100), 2), q50: round(open * (1 + cell.q50! / 100), 2), q90: round(open * (1 + cell.q90! / 100), 2) },
      higher: hv ? openLocation(open, hv) : null, composite: cv ? openLocation(open, cv) : null,
    };
  }
  const has = (b: boolean, why2: string) => ({ available: b, reason: b ? "" : why2 });
  const components: XFrameComponent[] = [
    { id: "session-profile", label: "Session volume-profile distribution", ...has(true, "") },
    { id: "poc", label: "Point of control", ...has(true, "") },
    { id: "value-area", label: "VAH and VAL", ...has(true, "") },
    { id: "opening-location", label: "Opening location", ...has(true, "") },
    { id: "value-migration", label: "Value-area migration", ...has(true, "") },
    { id: "acceptance-rejection", label: "Acceptance and rejection", ...has(true, "") },
    { id: "directional-bias", label: "Statistical directional bias", ...has(table.some((c) => !c.hidden), `No opening location has ${o.minSample} past periods yet.`) },
    { id: "bias-persistence", label: "Historical bias persistence", ...has(pairs > 0, "Too few consecutive periods.") },
    { id: "conditional-ranges", label: "Conditional price ranges", ...has(table.some((c) => !c.hidden), `No opening location has ${o.minSample} past periods yet.`) },
    { id: "outcome-distributions", label: "Historical outcome distributions", ...has(covN > 0, "No walk-forward period has been scored yet.") },
    { id: "multi-session", label: "Multi-session framing", ...has(frames.some((f) => f.composite !== null), `Needs ${o.compositeN} earlier periods.`) },
    { id: "multi-timeframe", label: "Multi-timeframe framing", ...has(frames.some((f) => f.higher !== null), ctx.higher ? `No completed ${ctx.higher} with a profile yet.` : "No higher frame for this timeframe.") },
    { id: "volatility-levels", label: "Volatility-adjusted levels", ...has(frames.some((f) => f.levels.atr !== null), "ATR(14) needs 15 bars.") },
    { id: "scenario-projections", label: "Conditional scenario projections", ...has(!!scenario?.prices, scenario ? `Fewer than ${o.minSample} past periods opened ${scenario.openLocation}.` : "No developing period after a profiled one.") },
  ];
  return {
    status: "ok", version: XFRAME_VERSION, period: ctx.period, higher: ctx.higher ?? null, frames, table, scenario, developing,
    validation: {
      scored, hits, hitShare: scored ? round(hits / scored) : null, hitCi: scored ? wilson(hits, scored) : null,
      baseUpShare: dirs.length ? round(ups / dirs.length) : null, covered, coverage: covN ? round(covered / covN) : null, nominal: 0.8,
    },
    persistence: { pairs, same, share: pairs ? round(same / pairs) : null, ci: pairs ? wilson(same, pairs) : null },
    components, options: o, label: XFRAME_LABEL,
  };
}
