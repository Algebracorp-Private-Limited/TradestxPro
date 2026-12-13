/**
 * XSmart Zones (B.57): an original TradestXPro methodology that merges price zones from independent sources into one
 * set. Each zone states the factors it came from, when it formed, how strong it is (a documented 0–100 rank, never a
 * probability), its lifecycle and what invalidates it. It does not reproduce, and is not claimed to reproduce, any
 * third-party study.
 *
 * Factors (each a price band with the bar index at which it became known):
 *   market structure      confirmed swing pivots (B.04 `pivots`), known k bars after the pivot
 *   supply and demand     base-and-departure zones (`supplyDemandZones`), known at the departure bar
 *   previous session      high, low and close of each completed period (IST session intraday, month on daily bars)
 *   anchored VWAP         VWAP anchored at each completed period's open, taken at the period's end
 *   volume profile        POC and value-area edges of each completed period (B.11 approximation)
 *   Fibonacci confluence  B.06 Fibonacci cluster zones evaluated at every period boundary
 *   multi-timeframe       pivots on 5-bar resampled bars; confirms a zone, never forms one
 *   open interest, modelled GEX, order-flow imbalance, liquidity concentration
 *                         snapshot inputs supplied by other modules: they join at the bar they are given for (normally
 *                         the last bar) and have no history, so they never enter the historical test statistics
 *
 * Merging. Factors are processed in a fixed order (known bar, family, price, id), so the same factors give the same
 * zones whatever order they are supplied in. A factor joins the nearest live zone within `tolAtr`·ATR; otherwise it
 * starts one. The zone band is the union of its members' bands, capped at `maxWidthAtr`·ATR around their median.
 *
 * Correlated factors are de-duplicated before scoring: families that measure the same thing share a group (swing:
 * structure and supply/demand; volume: VWAP and volume profile; options: OI and modelled GEX; flow: imbalance and
 * resting liquidity), and a group counts once however many members it has. Strength at bar i = number of distinct
 * groups among members known at i, plus one if a higher-timeframe pivot known at i lies in the zone; score =
 * 100 × points / 7, capped at 100. A zone becomes ACTIVE when it has at least `minGroups` groups (fixed before
 * testing), so a single source never makes a zone.
 *
 * Lifecycle, monotone and recorded with the bar it became known: FORMING (one group) → ACTIVE (≥ minGroups; its role
 * is support if the close is above it, resistance if below, else decided at the first close outside) → TESTED (price
 * returns after `awayBars` bars away) → INVALIDATED (a close beyond the zone on the far side by `invalidAtr`·ATR) or
 * EXPIRED (no new factor for `maxAge` bars). Test outcomes (held / broken / inside after `holdBars`) are compared with
 * random-level controls: for each active zone, a band of the same width at a seeded random price inside the previous
 * 100 bars' range, walked by the same rules. Frequencies with Wilson intervals; not probabilities or forecasts.
 */
import { atrSeries, pivots, type OBar } from "../analytics/core.ts";
import { fibClusters } from "../analytics/fib.ts";
import { wilson } from "../analytics/forecast.ts";
import { resample, supplyDemandZones } from "../analytics/trend.ts";
import { periodKey, periodProfiles, volumeUnavailable, type ProfilePeriod } from "../analytics/xvolume.ts";
import type { SmartZone } from "../contracts/zones.ts";

export const XSZ_VERSION = "xsmartzones-1";

export const FACTOR_FAMILIES = [
  "market-structure", "supply-demand", "previous-session", "anchored-vwap", "fib-confluence", "volume-profile",
  "open-interest", "modelled-gex", "order-flow-imbalance", "liquidity-concentration",
] as const;
export type FactorFamily = (typeof FACTOR_FAMILIES)[number];
export type SnapshotFamily = "open-interest" | "modelled-gex" | "order-flow-imbalance" | "liquidity-concentration";
/** Correlation groups: families in one group measure the same thing and count once. */
export const FACTOR_GROUP: Record<FactorFamily, string> = {
  "market-structure": "swing", "supply-demand": "swing", "anchored-vwap": "volume", "volume-profile": "volume",
  "previous-session": "session", "fib-confluence": "fibonacci", "open-interest": "options", "modelled-gex": "options",
  "order-flow-imbalance": "flow", "liquidity-concentration": "flow",
};
export const FAMILY_LABEL: Record<FactorFamily | "mtf-confirmation", string> = {
  "market-structure": "Market structure", "supply-demand": "Supply and demand", "previous-session": "Previous-period levels",
  "anchored-vwap": "Anchored VWAP", "fib-confluence": "Fibonacci confluence", "volume-profile": "Volume profile",
  "open-interest": "Open interest", "modelled-gex": "Modelled GEX", "order-flow-imbalance": "Order-flow imbalance",
  "liquidity-concentration": "Liquidity concentration", "mtf-confirmation": "Multi-timeframe confirmation",
};
const MAX_POINTS = 7;

export type Factor = { id: string; family: FactorFamily; lo: number; hi: number; knownAt: number; label: string; snapshot: boolean };
export type SnapshotFactor = { family: SnapshotFamily; label: string; price?: number; lo?: number; hi?: number; index?: number };
export type ZoneState = "forming" | "active" | "tested" | "invalidated" | "expired";
export type TestOutcome = "held" | "broken" | "inside" | "pending";
export type ZoneTest = { index: number; from: "above" | "below"; outcome: TestOutcome; decidedAt: number | null };
export type XZone = {
  id: number; lo: number; hi: number; formedAt: number; activeAt: number | null; role: "support" | "resistance" | null;
  state: ZoneState; stateLog: { state: ZoneState; index: number }[]; members: Factor[]; groups: string[]; mtfAt: number | null;
  score: number; tests: ZoneTest[]; endedAt: number | null; lastJoinAt: number; bands: { from: number; lo: number; hi: number }[];
  invalidation: string;
};
export type TestStats = { n: number; held: number; broken: number; inside: number; pending: number; heldShare: number | null; ci: [number, number] | null };
export type XSZComponent = { id: FactorFamily | "mtf-confirmation"; label: string; available: boolean; count: number; reason: string };
export type XSZOptions = {
  pivotK?: number; tolAtr?: number; maxWidthAtr?: number; minGroups?: number; invalidAtr?: number;
  awayBars?: number; holdBars?: number; maxAge?: number; htf?: number; seed?: number;
};
export const XSZ_DEFAULTS: Required<XSZOptions> = {
  pivotK: 3, tolAtr: 0.25, maxWidthAtr: 1, minGroups: 2, invalidAtr: 0.5, awayBars: 3, holdBars: 5, maxAge: 200, htf: 5, seed: 57,
};
export type XSZResult =
  | { status: "unavailable"; reason: string }
  | {
    status: "ok"; version: typeof XSZ_VERSION; period: ProfilePeriod; bars: number; factors: number; zones: XZone[];
    stats: { zones: TestStats; controls: TestStats }; components: XSZComponent[]; options: Required<XSZOptions>; label: string;
  };

export const XSZ_LABEL = "Strength is a documented rank (distinct factor groups plus higher-timeframe confirmation), not a probability. Volume-profile and VWAP factors use bar volume; OI, gamma, flow and liquidity factors are current snapshots with no history.";

const round = (x: number, d = 4) => Math.round(x * 10 ** d) / 10 ** d;
const RANK: Record<ZoneState, number> = { forming: 0, active: 1, tested: 2, invalidated: 3, expired: 3 };

/** The profile period used for a chart timeframe (intraday: IST session; daily: month), or null. */
export function zonePeriod(tf: string): ProfilePeriod | null {
  if (/^\d+m$/.test(tf) || /^\d+h$/i.test(tf) || /^\d+$/.test(tf)) return "session";
  return tf === "1D" || tf === "D" ? "month" : null;
}

/** Every factor that can be known from these bars, each with the bar at which it became known. */
export function collectFactors(bars: readonly OBar[], period: ProfilePeriod, o: Required<XSZOptions>): { factors: Factor[]; mtf: Factor[]; volumeReason: string | null } {
  const n = bars.length, last = n - 1, A = atrSeries(bars, last);
  const at = (i: number) => (Number.isFinite(A[i]) && A[i] > 0 ? A[i] : NaN);
  const out: Factor[] = [];
  const band = (id: string, family: FactorFamily, price: number, w: number, knownAt: number, label: string) => {
    const a = at(knownAt);
    if (!Number.isFinite(a) || knownAt > last) return;
    out.push({ id, family, lo: round(price - w * a), hi: round(price + w * a), knownAt, label, snapshot: false });
  };
  for (const p of pivots(bars, last, o.pivotK)) band(`ms-${p.i}-${p.kind}`, "market-structure", p.price, 0.15, p.confirmedAt, `swing ${p.kind}`);
  for (const z of supplyDemandZones(bars, last, { lookback: n, max: n })) {
    if (!Number.isFinite(at(z.confirmed))) continue;
    out.push({ id: `sd-${z.confirmed}`, family: "supply-demand", lo: round(z.lo), hi: round(z.hi), knownAt: z.confirmed, label: z.kind, snapshot: false });
  }
  // Completed periods: a period is complete when the first bar after it exists.
  const volumeReason = volumeUnavailable(bars as never);
  const prof = volumeReason ? null : new Map(periodProfiles(bars as never, period, { maxPeriods: 10_000 }).periods.map((q) => [q.key, q.profile]));
  const seenFib = new Set<string>();
  let start = 0;
  for (let i = 1; i < n; i++) {
    const key = periodKey(bars[start].t, period);
    if (periodKey(bars[i].t, period) === key) continue;
    const to = i - 1, k = i;
    let H = -Infinity, L = Infinity, pv = 0, vv = 0;
    for (let j = start; j <= to; j++) {
      H = Math.max(H, bars[j].h); L = Math.min(L, bars[j].l);
      const v = bars[j].v ?? NaN;
      if (Number.isFinite(v) && v > 0) { pv += ((bars[j].h + bars[j].l + bars[j].c) / 3) * v; vv += v; }
    }
    band(`ps-${key}-h`, "previous-session", H, 0.1, k, `${key} high`);
    band(`ps-${key}-l`, "previous-session", L, 0.1, k, `${key} low`);
    band(`ps-${key}-c`, "previous-session", bars[to].c, 0.1, k, `${key} close`);
    if (!volumeReason && vv > 0) band(`vw-${key}`, "anchored-vwap", pv / vv, 0.1, k, `${key} VWAP`);
    const p = prof?.get(key);
    if (p) {
      band(`vp-${key}-poc`, "volume-profile", p.pocPrice, 0.1, k, `${key} POC`);
      band(`vp-${key}-vah`, "volume-profile", p.vah, 0.1, k, `${key} VAH`);
      band(`vp-${key}-val`, "volume-profile", p.val, 0.1, k, `${key} VAL`);
    }
    if (k >= 30) {
      for (const c of fibClusters(bars, k)) {
        const sig = `${round(c.lo, 2)}:${round(c.hi, 2)}`;
        if (seenFib.has(sig) || c.confirmedAt > k) continue;
        seenFib.add(sig);
        out.push({ id: `fib-${k}-${sig}`, family: "fib-confluence", lo: round(c.lo), hi: round(c.hi), knownAt: k, label: `${c.members.length} Fibonacci levels`, snapshot: false });
      }
    }
    start = i;
  }
  // Higher-timeframe pivots: known when the resampled bar that confirms them has closed.
  const mtf: Factor[] = [];
  const r = resample(bars, last, o.htf);
  if (r.bars.length > 2 * o.pivotK + 1) {
    for (const p of pivots(r.bars, r.bars.length - 1, o.pivotK)) {
      const k = r.map[p.confirmedAt].end, a = at(k);
      if (Number.isFinite(a)) mtf.push({ id: `mtf-${p.i}-${p.kind}`, family: "market-structure", lo: round(p.price - 0.25 * a), hi: round(p.price + 0.25 * a), knownAt: k, label: `${o.htf}-bar swing ${p.kind}`, snapshot: false });
    }
  }
  return { factors: out, mtf, volumeReason };
}

const order = (a: Factor, b: Factor) => a.knownAt - b.knownAt || a.family.localeCompare(b.family) || a.lo - b.lo || a.hi - b.hi || a.id.localeCompare(b.id);

function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b), m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

/** Strength points and score of a zone at bar i, from members and confirmations known at i only. */
export function strengthAt(z: Pick<XZone, "members" | "mtfAt">, i: number): { groups: string[]; points: number; score: number } {
  const groups = [...new Set(z.members.filter((m) => m.knownAt <= i).map((m) => FACTOR_GROUP[m.family]))].sort();
  const points = groups.length + (z.mtfAt !== null && z.mtfAt <= i ? 1 : 0);
  return { groups, points, score: Math.min(100, Math.round((100 * points) / MAX_POINTS)) };
}

/** Incremental tests, invalidation and role for one band (zones and random-level controls share it). */
class Walker {
  away = 0;
  awaySide: "above" | "below" | null = null;
  tests: ZoneTest[] = [];
  role: "support" | "resistance" | null = null;
  invalidatedAt: number | null = null;
  o: Required<XSZOptions>;
  constructor(o: Required<XSZOptions>) { this.o = o; }
  setRole(c: number, lo: number, hi: number) { if (this.role === null) this.role = c > hi ? "support" : c < lo ? "resistance" : null; }
  step(b: OBar, i: number, lo: number, hi: number, atr: number): void {
    for (const t of this.tests) {
      if (t.outcome !== "pending" || i <= t.index) continue;
      if (t.from === "above" ? b.c < lo : b.c > hi) { t.outcome = "broken"; t.decidedAt = i; continue; }
      if (i >= t.index + this.o.holdBars) { t.outcome = (t.from === "above" ? b.c > hi : b.c < lo) ? "held" : "inside"; t.decidedAt = i; }
    }
    const k = this.o.invalidAtr * (Number.isFinite(atr) ? atr : 0);
    if (this.role === "support" && b.c < lo - k) this.invalidatedAt = i;
    else if (this.role === "resistance" && b.c > hi + k) this.invalidatedAt = i;
    if (b.l <= hi && b.h >= lo) {
      if (this.awaySide && this.away >= this.o.awayBars) {
        const t: ZoneTest = { index: i, from: this.awaySide, outcome: "pending", decidedAt: null };
        if (t.from === "above" ? b.c < lo : b.c > hi) { t.outcome = "broken"; t.decidedAt = i; }
        this.tests.push(t);
      }
      this.away = 0; this.awaySide = null;
    } else {
      const side = b.l > hi ? "above" : "below";
      this.away = side === this.awaySide ? this.away + 1 : 1;
      this.awaySide = side;
    }
    this.setRole(b.c, lo, hi);
  }
}

function testStats(tests: readonly ZoneTest[]): TestStats {
  const c = { held: 0, broken: 0, inside: 0, pending: 0 };
  for (const t of tests) c[t.outcome]++;
  const d = c.held + c.broken;
  return { n: tests.length, ...c, heldShare: d ? round(c.held / d) : null, ci: d ? wilson(c.held, d) : null };
}

/** Seeded uniform in [0, 1) (mulberry32), one stream per zone so controls do not depend on processing order. */
function rand(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * XSmart Zones over completed bars. `snapshots` are factors supplied by other modules (OI strikes, modelled gamma
 * levels, footprint imbalances, resting-liquidity bands); each joins at its `index` (default: the last bar).
 */
export function xsmartzones(bars: readonly OBar[], ctx: { period: ProfilePeriod; snapshots?: readonly SnapshotFactor[]; extraFactors?: readonly Factor[] }, options: XSZOptions = {}): XSZResult {
  const o = { ...XSZ_DEFAULTS, ...options };
  const n = bars.length;
  if (n < 50) return { status: "unavailable", reason: `Needs at least 50 completed bars (have ${n}).` };
  const last = n - 1, A = atrSeries(bars, last);
  const { factors: base, mtf, volumeReason } = collectFactors(bars, ctx.period, o);
  const snaps: Factor[] = [];
  for (const s of ctx.snapshots ?? []) {
    const i = Math.min(last, Math.max(0, s.index ?? last)), a = Number.isFinite(A[i]) ? A[i] : NaN;
    const lo = s.lo ?? (s.price !== undefined && Number.isFinite(a) ? s.price - 0.1 * a : NaN), hi = s.hi ?? (s.price !== undefined && Number.isFinite(a) ? s.price + 0.1 * a : NaN);
    if (Number.isFinite(lo) && Number.isFinite(hi) && lo <= hi) snaps.push({ id: `snap-${s.family}-${round(lo, 2)}-${round(hi, 2)}-${s.label}`, family: s.family, lo: round(lo), hi: round(hi), knownAt: i, label: s.label, snapshot: true });
  }
  // A factor supplied twice (same id) counts once.
  const factors = [...new Map([...base, ...(ctx.extraFactors ?? []), ...snaps].filter((f) => f.knownAt <= last).map((f) => [f.id, f])).values()].sort(order);
  const htf = [...mtf].sort(order);

  type Live = XZone & { walker: Walker; control: { walker: Walker; lo: number; hi: number } | null };
  const zones: Live[] = [];
  let fi = 0, hi2 = 0, nextId = 1;
  const live = (z: Live) => z.state !== "invalidated" && z.state !== "expired";
  const setState = (z: Live, s: ZoneState, i: number) => {
    if (!live(z) || RANK[s] <= RANK[z.state]) return;
    z.state = s; z.stateLog.push({ state: s, index: i });
  };
  const reband = (z: Live, i: number) => {
    const a = Number.isFinite(A[i]) ? A[i] : 0, mids = z.members.map((m) => (m.lo + m.hi) / 2), c = median(mids);
    const lo = round(Math.max(Math.min(...z.members.map((m) => m.lo)), c - (o.maxWidthAtr * a) / 2));
    const hi = round(Math.min(Math.max(...z.members.map((m) => m.hi)), c + (o.maxWidthAtr * a) / 2));
    if (lo !== z.lo || hi !== z.hi) { z.lo = lo; z.hi = hi; const prev = z.bands[z.bands.length - 1]; if (prev?.from === i) { prev.lo = lo; prev.hi = hi; } else z.bands.push({ from: i, lo, hi }); }
  };
  const recentRange = (i: number) => {
    let L = Infinity, H = -Infinity;
    for (let j = Math.max(0, i - 99); j <= i; j++) { L = Math.min(L, bars[j].l); H = Math.max(H, bars[j].h); }
    return [L, H] as const;
  };

  for (let i = 0; i < n; i++) {
    const b = bars[i];
    // 1. Existing zones see bar i (tests, role, invalidation, expiry) before anything known at i's close is added.
    for (const z of zones) {
      if (!live(z)) continue;
      if (z.activeAt !== null && i > z.activeAt) {
        z.walker.step(b, i, z.lo, z.hi, A[i]);
        if (z.control && z.control.walker.invalidatedAt === null) z.control.walker.step(b, i, z.control.lo, z.control.hi, A[i]);
        z.role = z.walker.role;
        if (z.walker.tests.length && z.state === "active") setState(z, "tested", z.walker.tests[0].index);
        if (z.walker.invalidatedAt !== null) { setState(z, "invalidated", i); z.endedAt = i; continue; }
      }
      if (i - z.lastJoinAt > o.maxAge) { setState(z, "expired", i); z.endedAt = i; }
    }
    // 2. Factors known at the close of bar i join the nearest live zone within tolerance, or start one.
    while (fi < factors.length && factors[fi].knownAt === i) {
      const f = factors[fi++], a = Number.isFinite(A[i]) ? A[i] : 0, tol = o.tolAtr * a, fm = (f.lo + f.hi) / 2;
      let best: Live | null = null, bestD = Infinity;
      for (const z of zones) {
        if (!live(z)) continue;
        const gap = Math.max(0, Math.max(f.lo, z.lo) - Math.min(f.hi, z.hi));
        if (gap > tol) continue;
        const d = Math.abs(fm - (z.lo + z.hi) / 2);
        if (d < bestD || (d === bestD && best && z.id < best.id)) { best = z; bestD = d; }
      }
      if (!best) {
        best = {
          id: nextId++, lo: f.lo, hi: f.hi, formedAt: i, activeAt: null, role: null, state: "forming", stateLog: [{ state: "forming", index: i }],
          members: [], groups: [], mtfAt: null, score: 0, tests: [], endedAt: null, lastJoinAt: i, bands: [{ from: i, lo: f.lo, hi: f.hi }],
          invalidation: "", walker: new Walker(o), control: null,
        };
        zones.push(best);
      }
      best.members.push(f); best.lastJoinAt = i;
      reband(best, i);
    }
    // 3. Higher-timeframe pivots known at i confirm overlapping zones.
    while (hi2 < htf.length && htf[hi2].knownAt === i) {
      const h = htf[hi2++];
      for (const z of zones) if (live(z) && z.mtfAt === null && h.lo <= z.hi && h.hi >= z.lo) z.mtfAt = i;
    }
    // 4. Activation once enough distinct groups are known; the control band is drawn at the same moment.
    for (const z of zones) {
      if (!live(z) || z.activeAt !== null) continue;
      if (strengthAt(z, i).groups.length < o.minGroups) continue;
      z.activeAt = i; setState(z, "active", i);
      z.walker.setRole(b.c, z.lo, z.hi); z.role = z.walker.role;
      const [L, H] = recentRange(i), w = z.hi - z.lo, u = rand(o.seed * 7919 + Math.round(z.lo * 100) + i)();
      const c = L + w / 2 + u * Math.max(0, H - L - w);
      const cw = new Walker(o); cw.setRole(b.c, c - w / 2, c + w / 2);
      z.control = { walker: cw, lo: c - w / 2, hi: c + w / 2 };
    }
  }

  const out: XZone[] = zones.filter((z) => z.activeAt !== null).map(({ walker, control: _c, ...z }) => {
    void _c;
    const s = strengthAt(z, last);
    const inv = z.role === "support" ? `a close below ${round(z.lo, 2)} − ${o.invalidAtr}×ATR` : z.role === "resistance" ? `a close above ${round(z.hi, 2)} + ${o.invalidAtr}×ATR` : `a close beyond the zone by ${o.invalidAtr}×ATR on the far side from the first exit`;
    return { ...z, tests: walker.tests, groups: s.groups, score: s.score, invalidation: `${inv}, or no new factor for ${o.maxAge} bars` };
  });
  const ctrl = zones.filter((z) => z.control).flatMap((z) => z.control!.walker.tests);
  const has = (f: FactorFamily) => factors.filter((x) => x.family === f).length;
  const snapReason: Record<SnapshotFamily, string> = {
    "open-interest": "Turn on XInterest on a daily chart of an F&O underlying (end-of-day strike OI).",
    "modelled-gex": "Turn on Gamma Exposure (modelled from the option chain; a snapshot, not dealer positioning).",
    "order-flow-imbalance": "Needs a loaded trades file (stacked imbalances); not taken from the chart.",
    "liquidity-concentration": "Needs a depth recording (persistent resting liquidity); not taken from the chart.",
  };
  const components: XSZComponent[] = [
    ...FACTOR_FAMILIES.map((f) => {
      const count = has(f);
      const vol = (f === "anchored-vwap" || f === "volume-profile") && volumeReason;
      const reason = vol ? volumeReason! : f in snapReason && !count ? snapReason[f as SnapshotFamily] : count ? "" : "No factor of this kind in the loaded bars.";
      return { id: f, label: FAMILY_LABEL[f], available: count > 0, count, reason };
    }),
    { id: "mtf-confirmation" as const, label: FAMILY_LABEL["mtf-confirmation"], available: htf.length > 0, count: htf.length, reason: htf.length ? "" : `Too few ${o.htf}-bar groups for pivots.` },
  ];
  return {
    status: "ok", version: XSZ_VERSION, period: ctx.period, bars: n, factors: factors.length, zones: out,
    stats: { zones: testStats(out.flatMap((z) => z.tests)), controls: testStats(ctrl) }, components, options: o, label: XSZ_LABEL,
  };
}

/** Zones in the shared B.06 SmartZone contract (provenance, formation and confirmation times, lifecycle, evidence). */
export function toSmartZones(r: Extract<XSZResult, { status: "ok" }>, bars: readonly OBar[], instrument: string, timeframe: string): SmartZone[] {
  const t = (i: number) => bars[Math.min(bars.length - 1, i)].t;
  const STATE = { forming: "FORMING", active: "CONFIRMED", tested: "TESTED", invalidated: "INVALIDATED", expired: "EXPIRED" } as const;
  return r.zones.map((z) => ({
    id: `xsz-${z.id}`, kind: z.role ?? "support", low: z.lo, high: z.hi, instrument, timeframe,
    source: { module: "XSmart Zones", tool: "xsmartzones", calculationVersion: XSZ_VERSION },
    formationTime: t(z.formedAt), confirmationTime: z.activeAt === null ? null : t(z.activeAt),
    lifecycle: z.stateLog.map((s) => ({ state: STATE[s.state], time: t(s.index), reason: s.state === "invalidated" ? z.invalidation : s.state })) as never,
    evidence: [
      ...z.members.map((m) => ({ label: `${FAMILY_LABEL[m.family]}: ${m.label}`, value: `${m.lo}–${m.hi}`, time: t(m.knownAt) })),
      ...(z.mtfAt !== null ? [{ label: FAMILY_LABEL["mtf-confirmation"], value: "yes", time: t(z.mtfAt) }] : []),
      { label: "Invalidation", value: z.invalidation },
    ],
    score: z.score,
  }));
}
