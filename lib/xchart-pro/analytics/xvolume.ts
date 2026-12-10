/**
 * XVolume Intelligence (B.23): volume and volume-profile analytics from OHLCV bars.
 *
 * Data honesty:
 * - Profiles reuse the B.11 `volumeProfile` routine: each bar's volume is spread uniformly over its high–low range.
 *   That is a labelled approximation of volume-at-price, not traded volume-at-price (which needs trade-level data, B.34).
 * - Volume events are statistical statements about **bar volume** relative to its own recent history. They are not
 *   identified trades, not buyer- or seller-initiated volume and not institutional activity.
 * - Indices and derived series often carry no volume; every function then returns an explicit unavailable reason.
 *
 * Causality: relative volume and volume events at bar i use bars ≤ i only. A period profile uses the bars of that
 * period; the last period is marked `developing` (it changes as bars arrive). Naked-POC tests use bars after the period.
 *
 * Methodology: docs/project/XCHART_XVOLUME_METHODOLOGY.md.
 */
import { DEFAULT_ROWS, DEFAULT_VALUE_AREA, MIN_VOLUME_SHARE, volumeProfile, type VolumeProfile } from "./volume-profile.ts";

export type XVBar = { t: number; o: number; h: number; l: number; c: number; v: number };
export type ProfilePeriod = "session" | "week" | "month";
export const PROFILE_PERIODS: { id: ProfilePeriod; label: string }[] = [
  { id: "session", label: "Session (IST day)" }, { id: "week", label: "Week" }, { id: "month", label: "Month" },
];
export const MIN_BARS_PER_PROFILE = 5;
const IST = 19800;

/** IST calendar key of a bar time (seconds). Weeks start on Monday. */
export function periodKey(t: number, p: ProfilePeriod): string {
  const d = new Date((t + IST) * 1000);
  if (p === "session") return d.toISOString().slice(0, 10);
  if (p === "month") return d.toISOString().slice(0, 7);
  const day = (d.getUTCDay() + 6) % 7; // Monday = 0
  const monday = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - day));
  return `W${monday.toISOString().slice(0, 10)}`;
}

/** Share of bars with positive volume. */
export function volumeShare(bars: readonly XVBar[]): number {
  return bars.length ? bars.filter((b) => Number.isFinite(b.v) && b.v > 0).length / bars.length : 0;
}
export function volumeUnavailable(bars: readonly XVBar[]): string | null {
  if (!bars.length) return "no bars";
  return volumeShare(bars) < MIN_VOLUME_SHARE ? "This series has no reliable volume (common for indices and derived series)." : null;
}

export type PeriodProfile = { key: string; from: number; to: number; developing: boolean; profile: VolumeProfile | null; reason?: string };

/** Volume profile per IST session, week or month. Periods with fewer than MIN_BARS_PER_PROFILE bars get no profile. */
export function periodProfiles(bars: readonly XVBar[], p: ProfilePeriod, opts: { rows?: number; valueArea?: number; maxPeriods?: number } = {}): { periods: PeriodProfile[]; reason?: string } {
  const why = volumeUnavailable(bars);
  if (why) return { periods: [], reason: why };
  const out: PeriodProfile[] = [];
  let start = 0;
  for (let i = 1; i <= bars.length; i++) {
    if (i < bars.length && periodKey(bars[i].t, p) === periodKey(bars[start].t, p)) continue;
    out.push({ key: periodKey(bars[start].t, p), from: start, to: i - 1, developing: i === bars.length, profile: null });
    start = i;
  }
  const keep = out.slice(-(opts.maxPeriods ?? 120));
  for (const q of keep) {
    const n = q.to - q.from + 1;
    if (n < MIN_BARS_PER_PROFILE) { q.reason = `only ${n} bar(s) in this period; use a shorter timeframe`; continue; }
    q.profile = volumeProfile(bars.slice(q.from, q.to + 1).map((b) => ({ o: b.o, h: b.h, l: b.l, c: b.c, v: b.v })), opts.rows ?? DEFAULT_ROWS, opts.valueArea ?? DEFAULT_VALUE_AREA);
  }
  const usable = keep.filter((q) => q.profile).length;
  return { periods: keep, ...(usable ? {} : { reason: `fewer than ${MIN_BARS_PER_PROFILE} bars per ${p}; use a shorter timeframe` }) };
}

export type NakedPoc = { key: string; price: number; fromIndex: number; testedAt: number | null };

/** POCs of completed periods and the first later bar whose range touched them (null = still naked / untested). */
export function pocTests(periods: readonly PeriodProfile[], bars: readonly XVBar[]): NakedPoc[] {
  return periods.filter((q) => !q.developing && q.profile).map((q) => {
    const price = q.profile!.pocPrice;
    let testedAt: number | null = null;
    for (let i = q.to + 1; i < bars.length; i++) if (bars[i].l <= price && price <= bars[i].h) { testedAt = i; break; }
    return { key: q.key, price, fromIndex: q.to + 1, testedAt };
  });
}

export type Migration = "higher" | "lower" | "overlapping higher" | "overlapping lower" | "inside" | "outside" | "unchanged";
/** Value-area placement of each profiled period against the previous profiled one. */
export function valueMigration(periods: readonly PeriodProfile[]): { key: string; relation: Migration }[] {
  const ps = periods.filter((q) => q.profile);
  const out: { key: string; relation: Migration }[] = [];
  for (let k = 1; k < ps.length; k++) {
    const a = ps[k - 1].profile!, b = ps[k].profile!;
    let relation: Migration;
    if (b.val > a.vah) relation = "higher";
    else if (b.vah < a.val) relation = "lower";
    else if (b.vah <= a.vah && b.val >= a.val) relation = b.vah === a.vah && b.val === a.val ? "unchanged" : "inside";
    else if (b.vah >= a.vah && b.val <= a.val) relation = "outside";
    else relation = b.pocPrice >= a.pocPrice ? "overlapping higher" : "overlapping lower";
    out.push({ key: ps[k].key, relation });
  }
  return out;
}

const istMinute = (t: number) => Math.floor(((t + IST) % 86400) / 60);
const istDay = (t: number) => Math.floor((t + IST) / 86400);

/**
 * Relative volume (causal). Daily and higher: volume / mean volume of the previous `lookback` bars. Intraday: volume /
 * mean volume of the same IST time-of-day slot over up to `lookback` previous sessions (at least `minSamples`), plus the
 * session-to-date ratio: cumulative volume so far today / mean cumulative volume to the same slot on those sessions.
 */
export function relativeVolume(bars: readonly XVBar[], intraday: boolean, lookback = 20, minSamples = 5): { bar: number[]; session: number[] } {
  const n = bars.length, bar = new Array(n).fill(NaN), session = new Array(n).fill(NaN);
  if (!intraday) {
    let sum = 0;
    for (let i = 0; i < n; i++) {
      if (i >= lookback) { const m = sum / lookback; bar[i] = m > 0 ? bars[i].v / m : NaN; sum -= bars[i - lookback].v; }
      sum += bars[i].v;
    }
    return { bar, session: bar.slice() };
  }
  const slots = new Map<number, number[]>(), cums = new Map<number, number[]>();
  let day = -1, cum = 0;
  const pendingDay: [number, number, number][] = [];
  const flush = () => { for (const [m, v, c] of pendingDay) { (slots.get(m) ?? slots.set(m, []).get(m)!).push(v); (cums.get(m) ?? cums.set(m, []).get(m)!).push(c); } pendingDay.length = 0; };
  for (let i = 0; i < n; i++) {
    const d = istDay(bars[i].t), m = istMinute(bars[i].t);
    if (d !== day) { flush(); day = d; cum = 0; }
    cum += bars[i].v;
    const hist = (slots.get(m) ?? []).slice(-lookback), ch = (cums.get(m) ?? []).slice(-lookback);
    if (hist.length >= minSamples) {
      const mv = hist.reduce((a, x) => a + x, 0) / hist.length, mc = ch.reduce((a, x) => a + x, 0) / ch.length;
      bar[i] = mv > 0 ? bars[i].v / mv : NaN;
      session[i] = mc > 0 ? cum / mc : NaN;
    }
    pendingDay.push([m, bars[i].v, cum]);
  }
  return { bar, session };
}

export type VolumeEvent = { index: number; kind: "spike" | "climax-up" | "climax-down" | "dry-up"; z: number; barDirection: "up" | "down" | "flat" };

/**
 * Statistical bar-volume events (causal): z of ln(1 + volume) against the previous `lookback` bars.
 * - spike: z ≥ spikeZ;
 * - climax-up / climax-down: a spike on a bar whose range is ≥ 1.5× the mean range of the previous `lookback` bars and
 *   that closes at the highest / lowest close of the last 20 bars (a high-volume extreme, not a reversal call);
 * - dry-up: z ≤ dryZ.
 */
export function volumeEvents(bars: readonly XVBar[], lookback = 50, spikeZ = 2.5, dryZ = -1.5): VolumeEvent[] {
  const lv = bars.map((b) => Math.log1p(Math.max(0, b.v))), out: VolumeEvent[] = [];
  for (let i = lookback; i < bars.length; i++) {
    if (!(bars[i].v > 0)) continue;
    let s = 0, s2 = 0, r = 0;
    for (let j = i - lookback; j < i; j++) { s += lv[j]; s2 += lv[j] * lv[j]; r += bars[j].h - bars[j].l; }
    const m = s / lookback, sd = Math.sqrt(Math.max(0, s2 / lookback - m * m));
    if (!(sd > 0)) continue;
    const z = (lv[i] - m) / sd, b = bars[i];
    const dir = b.c > b.o ? "up" : b.c < b.o ? "down" : "flat";
    if (z >= spikeZ) {
      let hi = -Infinity, lo = Infinity;
      for (let j = Math.max(0, i - 19); j <= i; j++) { hi = Math.max(hi, bars[j].c); lo = Math.min(lo, bars[j].c); }
      const wide = b.h - b.l >= 1.5 * (r / lookback);
      const kind = wide && b.c >= hi ? "climax-up" : wide && b.c <= lo ? "climax-down" : "spike";
      out.push({ index: i, kind, z: Math.round(z * 100) / 100, barDirection: dir });
    } else if (z <= dryZ) out.push({ index: i, kind: "dry-up", z: Math.round(z * 100) / 100, barDirection: dir });
  }
  return out;
}

/**
 * Price movement per unit of volume (causal): |close − open| / volume at bar i, divided by the median of the same
 * quantity over the previous `lookback` bars. Above 1: price moved more than usual for its volume.
 */
export function priceEfficiency(bars: readonly XVBar[], lookback = 50): number[] {
  const e = bars.map((b) => (b.v > 0 ? Math.abs(b.c - b.o) / b.v : NaN));
  return e.map((x, i) => {
    if (i < lookback || !Number.isFinite(x)) return NaN;
    const w = e.slice(i - lookback, i).filter(Number.isFinite).sort((a, b) => a - b);
    if (w.length < lookback / 2) return NaN;
    const med = w.length % 2 ? w[(w.length - 1) / 2] : (w[w.length / 2 - 1] + w[w.length / 2]) / 2;
    return med > 0 ? x / med : NaN;
  });
}

export type XVolumeSummary = ReturnType<typeof xvolumeSummary>;

/** Everything the XVolume strip shows, computed once per bar set and settings. */
export function xvolumeSummary(bars: readonly XVBar[], o: { intraday: boolean; period: ProfilePeriod; rows?: number; valueArea?: number; lookback?: number }) {
  const why = volumeUnavailable(bars);
  if (why) return { status: "unavailable" as const, reason: why };
  const prof = periodProfiles(bars, o.period, { rows: o.rows, valueArea: o.valueArea });
  const tests = pocTests(prof.periods, bars);
  const rv = relativeVolume(bars, o.intraday, o.lookback ?? 20);
  const events = volumeEvents(bars);
  const eff = priceEfficiency(bars);
  const last = bars.length - 1, close = bars[last].c;
  const naked = tests.filter((x) => x.testedAt === null);
  const above = naked.filter((x) => x.price > close).sort((a, b) => a.price - b.price)[0] ?? null;
  const below = naked.filter((x) => x.price < close).sort((a, b) => b.price - a.price)[0] ?? null;
  const profiled = prof.periods.filter((q) => q.profile);
  return {
    status: "ok" as const,
    period: o.period, periods: prof.periods, periodReason: prof.reason ?? null,
    current: profiled.find((q) => q.developing) ?? null,
    previous: [...profiled].reverse().find((q) => !q.developing) ?? null,
    migration: valueMigration(prof.periods),
    pocTests: tests, naked, nearestNakedAbove: above, nearestNakedBelow: below,
    rvol: { bar: rv.bar[last], session: rv.session[last], series: rv.bar },
    events, recentEvents: events.filter((e) => e.index > last - 50),
    efficiency: eff[last],
    volumeShare: volumeShare(bars),
    notes: [
      "Profiles spread each bar's volume evenly over its high–low range: an approximation from OHLCV, not traded volume at each price.",
      "Volume events compare a bar's volume with its own recent history; they are not identified trades or buyer/seller activity.",
    ],
  };
}
