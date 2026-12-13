/**
 * XVolume Tracker (B.55): an original TradestXPro methodology that follows significant volume zones through their
 * life. It does not reproduce, and is not claimed to reproduce, any third-party study.
 *
 * Inputs are completed OHLCV bars. Every profile is the B.11 approximation (each bar's volume spread uniformly over its
 * high–low range), so zones are wider and less exact than traded volume at price; the label stays on every zone.
 *
 * Pipeline, walked bar by bar so that nothing at bar i uses a later bar:
 * 1. Clusters: at the end of each completed period (IST session for intraday bars, month for daily bars) the period's
 *    profile high-volume nodes (B.46 `volumeNodes`) whose smoothed volume is at least the period's 90th percentile row.
 *    Each cluster's band spans the adjacent rows holding at least 70% of the node's smoothed volume, and the band must
 *    hold at least `minConcentration` times the volume a flat profile would put in a band that wide.
 * 2. Persistent zones: a cluster joins a live zone whose band it overlaps (most overlap wins) when the zone's last
 *    cluster is at most `maxGap` periods old; otherwise it starts a new zone. The zone's band follows its latest cluster.
 * 3. Lifecycle (monotone; each state recorded once with its bar): FORMING (first cluster) → CONFIRMED (a second
 *    cluster joins) → TESTED (first test after confirmation) → WEAKENED (`weakenTests` tests, or a test that closed
 *    through) → INVALIDATED (at the end of a completed period whose value area lies entirely on the far side of the
 *    band from the side of the latest test: the market accepted prices beyond it).
 * 4. Test: a bar that reaches the band after at least `awayBars` consecutive bars entirely on one side of it. Outcome
 *    after `holdBars` bars: broken (a close beyond the far side), held (close back on the approach side), inside, or
 *    pending.
 * Annotations: migration (drift of the cluster centre; B.23 value migration of the periods), accumulation pattern
 * (rising zone volume over three clusters while period ranges contract; descriptive only), exhaustion (B.23 climax
 * bar in the band followed by fading volume), untested POCs (B.23), multi-timeframe (B.46 composite HVNs over 50, 100
 * and 250 bars that overlap the band), OI (end-of-day futures OI change summed over bars closing in the band; daily
 * only, conventional reading), imbalance (stacked footprint imbalances from a loaded trades file).
 *
 * Test outcomes are reported as frequencies with sample sizes and Wilson intervals next to a baseline: the same test
 * rule on bands of the median cluster width so far, centred on each completed period's range midpoint (levels not
 * chosen by volume).
 * Nothing here is a forecast, a probability or evidence of who traded.
 */
import { compositeProfile, volumeNodes, type CompositeRange } from "../analytics/composite-profile.ts";
import { wilson } from "../analytics/forecast.ts";
import { periodProfiles, pocTests, valueMigration, volumeEvents, volumeUnavailable, type Migration, type ProfilePeriod, type XVBar } from "../analytics/xvolume.ts";

export const XVTRACKER_VERSION = "xvtracker-1";

export type ZoneState = "forming" | "confirmed" | "tested" | "weakened" | "invalidated";
const RANK: Record<ZoneState, number> = { forming: 0, confirmed: 1, tested: 2, weakened: 3, invalidated: 4 };
export type TestOutcome = "held" | "broken" | "inside" | "pending";

export type XVTrackerOptions = {
  rows?: number; clusterPct?: number; bandShare?: number; maxGap?: number;
  minConcentration?: number; awayBars?: number; holdBars?: number; weakenTests?: number; fadeBars?: number; maxPeriods?: number;
};
export const XVTRACKER_DEFAULTS: Required<XVTrackerOptions> = {
  rows: 24, clusterPct: 0.9, bandShare: 0.7, minConcentration: 1.3, maxGap: 2, awayBars: 3, holdBars: 5, weakenTests: 3, fadeBars: 3, maxPeriods: 120,
};

export type Cluster = { key: string; period: number; from: number; to: number; lo: number; hi: number; price: number; volume: number; share: number; concentration: number; periodRange: number;
  /** First bar at which the cluster is known: the first bar after its period (the period is then complete). */
  knownAt: number };
export type ZoneTest = { index: number; from: "above" | "below"; outcome: TestOutcome; decidedAt: number | null };
export type Zone = {
  id: number;
  lo: number; hi: number;
  members: Cluster[];
  formedAt: number;
  state: ZoneState;
  transitions: { state: ZoneState; index: number }[];
  tests: ZoneTest[];
  invalidatedAt: number | null;
  /** Latest cluster centre relative to the first, in percent. */
  drift: number;
  accumulationAt: number | null;
  exhaustion: { index: number; knownAt: number; kind: "climax-up" | "climax-down" }[];
  mtf: CompositeRange[];
  oi: { bars: number; change: number; confirmed: boolean } | null;
  imbalance: { buy: number; sell: number } | null;
};
export type ImbalanceInput = { index: number; lo: number; hi: number; side: "buy" | "sell" };
export type TestStats = { n: number; held: number; broken: number; inside: number; pending: number; heldShare: number | null; ci: [number, number] | null };
export type XVTrackerComponent = { id: string; label: string; available: boolean; count: number; reason: string };

export type XVTrackerResult =
  | { status: "unavailable"; reason: string }
  | {
    status: "ok"; version: typeof XVTRACKER_VERSION; period: ProfilePeriod; bars: number;
    clusters: Cluster[]; zones: Zone[];
    untestedPocs: { key: string; price: number; fromIndex: number; age: number }[];
    migration: { key: string; relation: Migration }[];
    stats: { zones: TestStats; baseline: TestStats };
    components: XVTrackerComponent[];
    options: Required<XVTrackerOptions>;
    label: string;
  };

export const XVTRACKER_LABEL = "Zones come from approximate volume profiles (bar volume spread over each bar's range), not traded volume at price. Test outcomes are past frequencies, not probabilities.";

/** Profile period used for a chart timeframe: IST sessions for intraday bars, months for daily bars. */
export function trackerPeriod(tf: string): ProfilePeriod | null {
  if (/^\d+(m|h)$/.test(tf)) return "session";
  if (tf === "1D") return "month";
  return null;
}

function quantile(xs: readonly number[], q: number): number {
  const s = [...xs].sort((a, b) => a - b);
  if (!s.length) return NaN;
  const p = (s.length - 1) * q, i = Math.floor(p);
  return s[i] + (s[Math.min(s.length - 1, i + 1)] - s[i]) * (p - i);
}
const overlap = (a0: number, a1: number, b0: number, b1: number) => Math.max(0, Math.min(a1, b1) - Math.max(a0, b0));
const touches = (b: XVBar, lo: number, hi: number) => b.l <= hi && b.h >= lo;
const round = (x: number, d = 4) => Math.round(x * 10 ** d) / 10 ** d;

/**
 * Incremental test state for one band. A test is a bar reaching the band after at least `awayBars` consecutive bars
 * entirely on one side of it; its outcome is decided by later closes only.
 */
class BandWalker {
  away = 0;
  awaySide: "above" | "below" | null = null;
  tests: ZoneTest[] = [];
  o: Required<XVTrackerOptions>;
  constructor(o: Required<XVTrackerOptions>) { this.o = o; }
  step(bars: readonly XVBar[], i: number, lo: number, hi: number, countTests: boolean): void {
    const b = bars[i];
    for (const t of this.tests) {
      if (t.outcome !== "pending" || i <= t.index) continue;
      if (t.from === "above" ? b.c < lo : b.c > hi) { t.outcome = "broken"; t.decidedAt = i; continue; }
      if (i >= t.index + this.o.holdBars) { t.outcome = (t.from === "above" ? b.c > hi : b.c < lo) ? "held" : "inside"; t.decidedAt = i; }
    }
    if (touches(b, lo, hi)) {
      if (countTests && this.awaySide && this.away >= this.o.awayBars) {
        const t: ZoneTest = { index: i, from: this.awaySide, outcome: "pending", decidedAt: null };
        if (t.from === "above" ? b.c < lo : b.c > hi) { t.outcome = "broken"; t.decidedAt = i; }
        this.tests.push(t);
      }
      this.away = 0; this.awaySide = null;
      return;
    }
    const side = b.l > hi ? "above" : "below";
    this.away = side === this.awaySide ? this.away + 1 : 1;
    this.awaySide = side;
  }
}

/** A completed period's value area lies entirely on the far side of the band from `from`. */
const acceptedBeyond = (va: { val: number; vah: number }, lo: number, hi: number, from: "above" | "below") => (from === "above" ? va.vah < lo : va.val > hi);

function testStats(tests: readonly ZoneTest[]): TestStats {
  const c = { held: 0, broken: 0, inside: 0, pending: 0 };
  for (const t of tests) c[t.outcome]++;
  const decided = c.held + c.broken;
  return { n: tests.length, ...c, heldShare: decided ? round(c.held / decided) : null, ci: decided ? wilson(c.held, decided).map((x) => round(x)) as [number, number] : null };
}

/** Clusters of one completed period profile. */
export function periodClusters(p: NonNullable<ReturnType<typeof periodProfiles>["periods"][number]["profile"]>, meta: Pick<Cluster, "key" | "period" | "from" | "to" | "periodRange" | "knownAt">, o: Required<XVTrackerOptions>): Cluster[] {
  const { smoothed, hvn } = volumeNodes(p);
  const cut = quantile(smoothed, o.clusterPct);
  const out: Cluster[] = [];
  for (const node of hvn) {
    if (!(node.smoothed >= cut) || !(node.smoothed > 0)) continue;
    let a = node.row, z = node.row;
    while (a > 0 && smoothed[a - 1] >= o.bandShare * node.smoothed) a--;
    while (z < smoothed.length - 1 && smoothed[z + 1] >= o.bandShare * node.smoothed) z++;
    let volume = 0;
    for (let r = a; r <= z; r++) volume += p.rows[r].volume;
    const width = p.rows[z].hi - p.rows[a].lo, share = p.total > 0 ? volume / p.total : 0;
    const concentration = meta.periodRange > 0 && width > 0 ? share / Math.min(1, width / meta.periodRange) : 0;
    if (concentration < o.minConcentration) continue;
    out.push({ ...meta, lo: round(p.rows[a].lo), hi: round(p.rows[z].hi), price: round(node.price), volume: Math.round(volume), share: round(share), concentration: round(concentration, 2) });
  }
  return out;
}

export function xvtracker(
  bars: readonly XVBar[],
  o: { period: ProfilePeriod; oi?: readonly number[] | null; imbalances?: readonly ImbalanceInput[] | null },
  options: XVTrackerOptions = {},
): XVTrackerResult {
  const opt = { ...XVTRACKER_DEFAULTS, ...options };
  const why = volumeUnavailable(bars);
  if (why) return { status: "unavailable", reason: why };
  const { periods, reason } = periodProfiles(bars, o.period, { rows: opt.rows, maxPeriods: opt.maxPeriods });
  if (reason && !periods.some((q) => q.profile)) return { status: "unavailable", reason };
  const n = bars.length;

  // Clusters of completed periods, keyed by the bar at which the period ends (when they become known).
  const done = periods.filter((q) => q.profile && !q.developing);
  const clustersAt = new Map<number, Cluster[]>();
  const clusters: Cluster[] = [];
  done.forEach((q, k) => {
    let hi = -Infinity, lo = Infinity;
    for (let j = q.from; j <= q.to; j++) { hi = Math.max(hi, bars[j].h); lo = Math.min(lo, bars[j].l); }
    const cs = periodClusters(q.profile!, { key: q.key, period: k, from: q.from, to: q.to, periodRange: hi - lo, knownAt: q.to + 1 }, opt);
    clusters.push(...cs);
    clustersAt.set(q.to + 1, cs);
  });

  const zones: Zone[] = [];
  const walkers = new Map<number, BandWalker>();
  const move = (z: Zone, s: ZoneState, i: number) => {
    if (RANK[s] <= RANK[z.state]) return;
    z.state = s; z.transitions.push({ state: s, index: i });
  };
  const join = (c: Cluster) => {
    let best: Zone | null = null, bestOv = 0;
    for (const z of zones) {
      if (z.invalidatedAt !== null) continue;
      const last = z.members[z.members.length - 1];
      if (last.period === c.period || c.period - last.period > opt.maxGap) continue;
      const ov = overlap(z.lo, z.hi, c.lo, c.hi);
      if (ov > bestOv) { best = z; bestOv = ov; }
    }
    if (best) {
      const z = best;
      z.members.push(c); z.lo = c.lo; z.hi = c.hi;
      z.drift = round(100 * (c.price / z.members[0].price - 1), 2);
      move(z, "confirmed", c.knownAt);
      const m = z.members.slice(-3);
      if (z.accumulationAt === null && m.length === 3 && m[0].volume < m[1].volume && m[1].volume < m[2].volume && m[0].periodRange > m[1].periodRange && m[1].periodRange > m[2].periodRange) z.accumulationAt = c.knownAt;
      return;
    }
    const z: Zone = {
      id: zones.length + 1, lo: c.lo, hi: c.hi, members: [c], formedAt: c.knownAt, state: "forming", transitions: [{ state: "forming", index: c.knownAt }],
      tests: [], invalidatedAt: null, drift: 0, accumulationAt: null, exhaustion: [], mtf: [], oi: null, imbalance: null,
    };
    zones.push(z);
    walkers.set(z.id, new BandWalker(opt));
  };

  // Baseline bands: the median width of the clusters known so far, centred on each completed period's range midpoint.
  const base: { lo: number; hi: number; formedAt: number; w: BandWalker; dead: boolean }[] = [];
  const widthsSoFar: number[] = [];
  const doneAt = new Map(done.map((q) => [q.to + 1, q]));

  for (let i = 0; i < n; i++) {
    // A period is complete once the first bar after it exists: invalidate zones the period accepted beyond (its value
    // area on the far side of the band from the latest test), then add the period's clusters, both at bar i.
    const q = doneAt.get(i);
    if (q) {
      const va = q.profile!;
      for (const z of zones) {
        if (z.invalidatedAt !== null || !z.tests.length) continue;
        if (acceptedBeyond(va, z.lo, z.hi, z.tests[z.tests.length - 1].from)) { z.invalidatedAt = i; move(z, "invalidated", i); }
      }
      for (const x of base) if (!x.dead && x.w.tests.length && acceptedBeyond(va, x.lo, x.hi, x.w.tests[x.w.tests.length - 1].from)) x.dead = true;
      const cs = clustersAt.get(i) ?? [];
      for (const c of [...cs].sort((a, b) => b.volume - a.volume)) join(c);
      widthsSoFar.push(...cs.map((c) => c.hi - c.lo).filter((w) => w > 0));
      if (widthsSoFar.length) {
        let hi = -Infinity, lo = Infinity;
        for (let j = q.from; j <= q.to; j++) { hi = Math.max(hi, bars[j].h); lo = Math.min(lo, bars[j].l); }
        const mid = (hi + lo) / 2, width = quantile(widthsSoFar, 0.5);
        base.push({ lo: mid - width / 2, hi: mid + width / 2, formedAt: i, w: new BandWalker(opt), dead: false });
      }
    }
    for (const z of zones) {
      if (z.invalidatedAt !== null || i <= z.formedAt) continue;
      const w = walkers.get(z.id)!;
      const counting = RANK[z.state] >= RANK.confirmed;
      w.step(bars, i, z.lo, z.hi, counting);
      z.tests = w.tests;
      if (counting && w.tests.length) move(z, "tested", w.tests[0].index);
      if (RANK[z.state] >= RANK.tested && (w.tests.length >= opt.weakenTests || w.tests.some((t) => t.outcome === "broken"))) move(z, "weakened", i);
    }
    for (const x of base) if (!x.dead && i > x.formedAt) x.w.step(bars, i, x.lo, x.hi, true);
  }

  // Band of a zone at bar j: the latest cluster known by then (the first cluster before the zone formed).
  const bandAt = (z: Zone, j: number) => {
    let m = z.members[0];
    for (const c of z.members) if (c.knownAt < j) m = c;
    return m;
  };

  // Exhaustion: a climax bar trading in a live zone, followed by `fadeBars` bars of fading volume.
  const events = volumeEvents(bars);
  for (const e of events) {
    if (e.kind !== "climax-up" && e.kind !== "climax-down") continue;
    const i = e.index;
    if (i + opt.fadeBars >= n) continue;
    const v = bars[i].v;
    let sum = 0, fades = true;
    for (let j = i + 1; j <= i + opt.fadeBars; j++) { sum += bars[j].v; if (!(bars[j].v < v)) fades = false; }
    if (!fades || sum / opt.fadeBars > 0.6 * v) continue;
    for (const z of zones) {
      if (z.formedAt >= i || (z.invalidatedAt !== null && z.invalidatedAt < i)) continue;
      const b = bandAt(z, i);
      if (touches(bars[i], b.lo, b.hi)) z.exhaustion.push({ index: i, knownAt: i + opt.fadeBars, kind: e.kind });
    }
  }

  // Multi-timeframe: composite high-volume nodes over the last 50, 100 and 250 bars overlapping a live zone's band.
  const ranges: CompositeRange[] = ["50", "100", "250"];
  const comps = ranges.filter((r) => n >= Number(r)).map((r) => ({ r, cp: compositeProfile(bars, r) }));
  for (const z of zones) {
    if (z.invalidatedAt !== null) continue;
    z.mtf = comps.filter(({ cp }) => cp.status === "ok" && cp.value.hvn.some((h) => overlap(z.lo, z.hi, h.lo, h.hi) > 0)).map(({ r }) => r);
  }

  // OI while price traded in the band (end-of-day futures OI; conventional reading only).
  const oi = o.oi && o.oi.length === n ? o.oi : null;
  if (oi) for (const z of zones) {
    const end = z.invalidatedAt ?? n - 1;
    let cnt = 0, ch = 0;
    for (let j = Math.max(1, z.members[0].from); j <= end; j++) {
      const b = bandAt(z, j);
      if (bars[j].c < b.lo || bars[j].c > b.hi || !Number.isFinite(oi[j]) || !Number.isFinite(oi[j - 1])) continue;
      cnt++; ch += oi[j] - oi[j - 1];
    }
    z.oi = { bars: cnt, change: Math.round(ch), confirmed: cnt >= 3 && ch > 0 };
  }

  // Stacked footprint imbalances inside a zone's band (needs a loaded trades file).
  const imb = o.imbalances ?? null;
  if (imb) for (const z of zones) {
    const end = z.invalidatedAt ?? n - 1;
    const c = { buy: 0, sell: 0 };
    for (const x of imb) {
      if (x.index < z.members[0].from || x.index > end) continue;
      const b = bandAt(z, x.index);
      if (overlap(b.lo, b.hi, Math.min(x.lo, x.hi), Math.max(x.lo, x.hi)) > 0 || (x.lo >= b.lo && x.lo <= b.hi)) c[x.side]++;
    }
    z.imbalance = c;
  }

  const baseTests = base.flatMap((x) => x.w.tests);
  const untestedPocs = pocTests(periods, bars).filter((p) => p.testedAt === null).map((p) => ({ key: p.key, price: round(p.price), fromIndex: p.fromIndex, age: n - p.fromIndex }));
  const migration = valueMigration(periods);
  const allTests = zones.flatMap((z) => z.tests);
  const count = (f: (z: Zone) => boolean) => zones.filter(f).length;
  const components: XVTrackerComponent[] = [
    { id: "clusters", label: "Significant volume clusters", available: true, count: clusters.length, reason: "" },
    { id: "persistent-zones", label: "Persistent zones", available: true, count: count((z) => z.members.length >= 2), reason: "" },
    { id: "migration", label: "Migration", available: true, count: count((z) => z.members.length >= 2 && z.drift !== 0), reason: "" },
    { id: "imbalance", label: "Imbalance", available: !!imb, count: imb ? count((z) => !!z.imbalance && z.imbalance.buy + z.imbalance.sell > 0) : 0, reason: imb ? "" : "Needs classified trades: load a trades file in Footprint (not taken from the chart)." },
    { id: "accumulation", label: "Accumulation pattern", available: true, count: count((z) => z.accumulationAt !== null), reason: "" },
    { id: "exhaustion", label: "Exhaustion", available: true, count: count((z) => z.exhaustion.length > 0), reason: "" },
    { id: "untested-poc", label: "Untested POC", available: true, count: untestedPocs.length, reason: "" },
    { id: "lifecycle", label: "Zone lifecycle", available: true, count: zones.length, reason: "" },
    { id: "mtf-clusters", label: "Multi-timeframe clusters", available: comps.length > 0, count: count((z) => z.mtf.length >= 2), reason: comps.length ? "" : "Needs at least 50 bars." },
    { id: "oi-confirmed", label: "OI-confirmed zones", available: !!oi, count: oi ? count((z) => !!z.oi?.confirmed) : 0, reason: oi ? "" : "Needs end-of-day futures OI (daily bars of an NSE F&O underlying, with XInterest on)." },
  ];
  return {
    status: "ok", version: XVTRACKER_VERSION, period: o.period, bars: n, clusters, zones, untestedPocs, migration,
    stats: { zones: testStats(allTests), baseline: testStats(baseTests) }, components, options: opt, label: XVTRACKER_LABEL,
  };
}

/** Stacked imbalances of a footprint as tracker input (bar index from the footprint bar's start time). */
export function imbalanceEvidence(fp: { bars: readonly { t0: number; final?: boolean; stacked: readonly { side: "buy" | "sell"; from: number; to: number }[] }[] }, indexOf: (t: number) => number | null): ImbalanceInput[] {
  const out: ImbalanceInput[] = [];
  for (const b of fp.bars) {
    if (b.final === false) continue;
    const i = indexOf(b.t0);
    if (i === null) continue;
    for (const s of b.stacked) out.push({ index: i, lo: Math.min(s.from, s.to), hi: Math.max(s.from, s.to), side: s.side });
  }
  return out;
}
