/**
 * Shared research core of the XI.11 commodity, XI.12 forex and XI.13 crypto agents (pure; no data access).
 * Reused, not rebuilt:
 *  - technical research runs the XI.06 engine (`analyzeFrame`, `combineProfile`) on the asset's own bars;
 *  - positioning uses the XI.09 price/OI matrix (`positioning`), an inference, not proof of who traded;
 *  - the conditional plan is the futures engine's ATR rule (`atrPlan`), sizing is `sizePosition`;
 *  - withheld levels are redacted from the narrative as in XI.08–XI.10 (`redact.ts`).
 * Added here: the futures curve (contango / backwardation, carry), rollover share, seasonality, realised volatility
 * and return correlation with a stability check. Every figure comes from the feed passed in; nothing is estimated
 * when the feed lacks it, and margin is only "verified" when the feed supplies it from the broker or exchange.
 */
import type { Provenance } from "../core/types.ts";
import type { Bar } from "../market-data/data.ts";
import { atrPlan } from "../futures/analyze.ts";
import { sizePosition, type RiskConstraints } from "../risk/sizing.ts";
import * as ta from "../../ta/indicators.ts";
import { analyzeFrame, combineProfile, PROFILES, type ExternalVote, type FrameResult, type Horizon, type Lean, type MtfResult, type Timeframe } from "./mtf.ts";
import { positioning, type Positioning } from "./futures-positioning.ts";
import { redactAll, redactLevels } from "./redact.ts";
import { PROVIDERS, type Field } from "../market-data/provider-matrix.ts";

export const r2 = (v: number | null | undefined) => (v === null || v === undefined || !Number.isFinite(v) ? null : Math.round(v * 100) / 100);
const DAY_MS = 86_400_000;

/** One listed contract of the asset (futures, or a spot / perpetual with `expiry` null). */
export type AssetContract = {
  id: string; symbol: string; expiry: string | null; price: number; prevClose: number | null;
  oi: number | null; oiChange: number | null; volume: number | null;
  /** Units of the underlying per lot (contract multiplier), from the instrument master. */
  lot: number; unit: string; currency: "INR" | "USD";
};

export type FrameSet = Partial<Record<Timeframe, Bar[]>>;

/** XI.06 technical research of a horizon on the asset's own bars; a missing frame is reported, never filled in. */
export function technicalOnBars(horizon: Horizon, frames: FrameSet, source: string, external: ExternalVote[] = []): MtfResult {
  const profile = PROFILES[horizon];
  const results: FrameResult[] = profile.frames.map(({ tf, role }) => {
    const bars = frames[tf];
    if (!bars?.length) return { tf, role, source, analysis: null, unavailable: `${source} has no ${tf} bars` };
    const a = analyzeFrame(bars, tf);
    return "insufficient" in a ? { tf, role, source, analysis: null, unavailable: a.insufficient } : { tf, role, source, analysis: a, unavailable: null };
  });
  return combineProfile(profile, results, external);
}

/** ATR(14) of the last bar, or null with fewer than 15 bars. */
export function lastAtr(bars: readonly Bar[]): number | null {
  if (bars.length < 15) return null;
  const v = ta.atr(bars.map((x) => x.h), bars.map((x) => x.l), bars.map((x) => x.c), 14).at(-1);
  return v !== undefined && Number.isFinite(v) ? v : null;
}

export type CurveRow = { id: string; expiry: string; days: number; price: number; basis: number | null; basisPct: number | null; carryPct: number | null; spreadPrev: number | null };
export type CurveShape = "contango" | "backwardation" | "flat" | "mixed" | "single" | "none";

/**
 * Futures curve: basis to spot and annualised carry per expiry, and the shape across expiries. Carry annualises
 * the basis by calendar days to expiry; it is a description of prices, not a forecast.
 */
export function curve(contracts: readonly AssetContract[], spot: number | null, now: Date): { rows: CurveRow[]; shape: CurveShape; note: string } {
  const today = now.toISOString().slice(0, 10);
  const fut = contracts.filter((c) => c.expiry !== null && c.expiry >= today).sort((a, b) => (a.expiry! < b.expiry! ? -1 : 1));
  const rows: CurveRow[] = fut.map((c, i) => {
    const days = Math.max(0, Math.round((Date.parse(c.expiry! + "T00:00:00Z") - Date.parse(today + "T00:00:00Z")) / DAY_MS));
    const basis = spot ? c.price - spot : null, basisPct = spot ? ((c.price - spot) / spot) * 100 : null;
    return { id: c.id, expiry: c.expiry!, days, price: c.price, basis: r2(basis), basisPct: r2(basisPct), carryPct: basisPct !== null && days > 0 ? r2((basisPct * 365) / days) : null, spreadPrev: i ? r2(c.price - fut[i - 1].price) : null };
  });
  if (!rows.length) return { rows, shape: "none", note: "No listed futures in the feed." };
  if (rows.length === 1) return { rows, shape: "single", note: "One expiry only: the curve shape needs two or more." };
  const steps = rows.slice(1).map((r) => r.spreadPrev ?? 0);
  const tol = rows[0].price * 0.0005;
  const up = steps.every((s) => s > tol), down = steps.every((s) => s < -tol), flat = steps.every((s) => Math.abs(s) <= tol);
  const shape: CurveShape = up ? "contango" : down ? "backwardation" : flat ? "flat" : "mixed";
  const note = shape === "contango" ? "Later expiries trade higher (contango): carry and storage are priced in, and rolling a long costs the spread."
    : shape === "backwardation" ? "Later expiries trade lower (backwardation): often a sign of tight near-term supply; rolling a long earns the spread."
      : shape === "flat" ? "Expiries trade within 0.05% of each other." : "The curve is not monotonic across expiries.";
  return { rows, shape, note };
}

export type PositionRow = { id: string; expiry: string | null; price: number; changePct: number | null; oi: number | null; oiChange: number | null; positioning: { label: Positioning; lean: Lean; text: string } | null };

/** Price/OI positioning per contract and the share of OI beyond the nearest expiry (rollover). */
export function positionRows(contracts: readonly AssetContract[]): { rows: PositionRow[]; rolloverPct: number | null; totalOi: number | null; aggregate: { label: Positioning; lean: Lean; text: string } | null } {
  const rows = [...contracts].sort((a, b) => ((a.expiry ?? "") < (b.expiry ?? "") ? -1 : 1)).map((c) => {
    const changePct = c.prevClose ? r2(((c.price - c.prevClose) / c.prevClose) * 100) : null;
    return { id: c.id, expiry: c.expiry, price: c.price, changePct, oi: c.oi, oiChange: c.oiChange, positioning: c.oiChange === null || changePct === null ? null : positioning(changePct, c.oiChange) };
  });
  const withOi = rows.filter((r) => r.oi !== null);
  const totalOi = withOi.length ? withOi.reduce((s, r) => s + r.oi!, 0) : null;
  const dated = withOi.filter((r) => r.expiry !== null);
  const rolloverPct = dated.length > 1 && totalOi ? r2((dated.slice(1).reduce((s, r) => s + r.oi!, 0) / totalOi) * 100) : null;
  const near = rows[0];
  const oiCh = withOi.every((r) => r.oiChange !== null) && withOi.length ? withOi.reduce((s, r) => s + r.oiChange!, 0) : null;
  const aggregate = near?.changePct !== null && near?.changePct !== undefined && oiCh !== null ? positioning(near.changePct, oiCh) : null;
  return { rows, rolloverPct, totalOi, aggregate };
}

export type Seasonality = { available: boolean; years: number; months: { month: number; meanPct: number; medianPct: number; upShare: number; n: number }[]; current: { month: number; meanPct: number; upShare: number; n: number } | null; note: string };
const MONTH = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export const monthName = (m: number) => MONTH[m - 1] ?? String(m);

/**
 * Calendar-month returns of the daily series (first to last close of each complete month). Needs `minYears` of
 * history; a seasonal average is a description of the past, not a forecast, and small samples are flagged.
 */
export function seasonality(daily: readonly Bar[], now: Date, minYears = 3): Seasonality {
  const byMonth = new Map<string, { first: number; last: number }>();
  for (const b of daily) {
    const k = new Date(b.t * 1000).toISOString().slice(0, 7);
    const e = byMonth.get(k);
    if (!e) byMonth.set(k, { first: b.o || b.c, last: b.c }); else e.last = b.c;
  }
  const thisMonth = now.toISOString().slice(0, 7);
  const complete = [...byMonth].filter(([k]) => k < thisMonth);
  const years = new Set(complete.map(([k]) => k.slice(0, 4))).size;
  const none: Seasonality = { available: false, years, months: [], current: null, note: `Seasonality needs ${minYears} years of daily history; the feed has ${years}.` };
  if (complete.length < minYears * 12) return none;
  const bucket = new Map<number, number[]>();
  for (const [k, v] of complete) if (v.first > 0) { const m = Number(k.slice(5, 7)); (bucket.get(m) ?? bucket.set(m, []).get(m)!).push(((v.last - v.first) / v.first) * 100); }
  const months = [...bucket].sort((a, b) => a[0] - b[0]).map(([month, xs]) => {
    const s = [...xs].sort((a, b) => a - b);
    return { month, meanPct: r2(xs.reduce((a, b) => a + b, 0) / xs.length)!, medianPct: r2(s[Math.floor(s.length / 2)])!, upShare: r2(xs.filter((x) => x > 0).length / xs.length)!, n: xs.length };
  });
  const cm = Number(thisMonth.slice(5, 7));
  const cur = months.find((m) => m.month === cm) ?? null;
  return { available: true, years, months, current: cur, note: `Average of ${complete.length} complete months across ${years} years. A seasonal average describes past years only; with ${Math.min(...months.map((m) => m.n))}–${Math.max(...months.map((m) => m.n))} observations per month it is weak evidence.` };
}

/** Annualised realised volatility (%) of daily close-to-close log returns over `window` days. */
export function realisedVol(daily: readonly Bar[], window = 20, periodsPerYear = 252): number | null {
  if (daily.length < window + 1) return null;
  const xs = daily.slice(-window - 1);
  const r = xs.slice(1).map((b, i) => Math.log(b.c / xs[i].c)).filter(Number.isFinite);
  if (r.length < window) return null;
  const m = r.reduce((a, b) => a + b, 0) / r.length;
  const v = r.reduce((a, b) => a + (b - m) ** 2, 0) / (r.length - 1);
  return r2(Math.sqrt(v * periodsPerYear) * 100);
}

export type Correlation = { corr: number | null; n: number; firstHalf: number | null; secondHalf: number | null; stable: boolean | null; note: string };

const pearson = (x: number[], y: number[]) => {
  const n = x.length;
  if (n < 3) return null;
  const mx = x.reduce((a, b) => a + b, 0) / n, my = y.reduce((a, b) => a + b, 0) / n;
  let c = 0, vx = 0, vy = 0;
  for (let i = 0; i < n; i++) { c += (x[i] - mx) * (y[i] - my); vx += (x[i] - mx) ** 2; vy += (y[i] - my) ** 2; }
  return vx && vy ? c / Math.sqrt(vx * vy) : null;
};

/**
 * Correlation of daily returns over the last `window` dates both series traded (aligned by date, never by index),
 * with the two halves compared: a relationship that changes sign or by more than 0.4 between halves is unstable.
 * A correlation describes the window only; it is not a permanent or predictive rule.
 */
export function returnsCorrelation(a: readonly { d: string; c: number }[], b: readonly { d: string; c: number }[], window = 60, minN = 30): Correlation {
  const mb = new Map(b.map((x) => [x.d, x.c]));
  const common = a.filter((x) => mb.has(x.d)).sort((x, y) => (x.d < y.d ? -1 : 1));
  const xs: number[] = [], ys: number[] = [];
  for (let i = 1; i < common.length; i++) {
    const pa = common[i - 1], ca = common[i];
    const pb = mb.get(pa.d)!, cb = mb.get(ca.d)!;
    if (pa.c > 0 && pb > 0) { xs.push(ca.c / pa.c - 1); ys.push(cb / pb - 1); }
  }
  const x = xs.slice(-window), y = ys.slice(-window);
  const n = x.length;
  if (n < minN) return { corr: null, n, firstHalf: null, secondHalf: null, stable: null, note: `Needs ${minN} common sessions; ${n} available.` };
  const h = Math.floor(n / 2);
  const corr = pearson(x, y), f = pearson(x.slice(0, h), y.slice(0, h)), s = pearson(x.slice(h), y.slice(h));
  const stable = f === null || s === null ? null : Math.sign(f) === Math.sign(s) && Math.abs(f - s) <= 0.4;
  return { corr: r2(corr), n, firstHalf: r2(f), secondHalf: r2(s), stable, note: stable === false ? "The relationship changed between the two halves of the window: treat it as unstable." : `Over the last ${n} common sessions; not a permanent or predictive relationship.` };
}

export const daily = (bars: readonly Bar[]) => bars.map((b) => ({ d: new Date(b.t * 1000).toISOString().slice(0, 10), c: b.c }));

export type AssetStatus = "qualified" | "watch" | "not-qualified" | "insufficient";

export type AssetOpportunity = {
  horizon: Horizon; label: string; status: AssetStatus; side: "LONG" | "SHORT" | null;
  contract: { id: string; expiry: string | null; lot: number; unit: string; currency: "INR" | "USD" } | null;
  thesis: string; entryTrigger: number | null; entryZone: { low: number; high: number } | null; stop: number | null;
  targets: { label: string; price: number }[]; trailing: string | null; holding: string;
  perLot: { notional: number | null; lossAtStop: number | null; profitT1: number | null; profitT2: number | null } | null;
  sizing: { lots: number | null; plannedRisk: number | null } | null;
  margin: { verified: boolean; perLot: number | null; note: string };
  rewardRisk: number | null; reversal: string[]; risk: string[]; supporting: string[]; contradicting: string[]; unmet: string[];
};

export type OpportunityInput = {
  horizon: Horizon; label: string; holding: string; mtf: MtfResult; front: AssetContract | null; atr: number | null;
  /** Whether the prices are recent enough to act on, and why not. */
  live: { ok: boolean; reason: string };
  positioning: { label: Positioning; lean: Lean } | null;
  margin: { perLot: number; source: string } | null;
  constraints: RiskConstraints | null;
  extraRisk?: string[];
};

/**
 * One conditional opportunity on the front contract: qualifies only when the horizon's XI.06 profile qualifies a
 * direction, the prices are live enough, and positioning does not oppose it (long or short buildup against it).
 */
export function assetOpportunity(i: OpportunityInput): AssetOpportunity {
  const margin = i.margin ? { verified: true, perLot: r2(i.margin.perLot), note: `Margin per lot from ${i.margin.source}.` } : { verified: false, perLot: null, note: "No verified margin source is configured: required margin is not shown. Notional is not margin, and margin is not the maximum loss." };
  const base: AssetOpportunity = {
    horizon: i.horizon, label: i.label, status: "insufficient", side: null, contract: null, thesis: "No data.", entryTrigger: null, entryZone: null, stop: null, targets: [], trailing: null,
    holding: i.holding, perLot: null, sizing: null, margin, rewardRisk: null, reversal: [], risk: [], supporting: [], contradicting: [], unmet: [],
  };
  const q = i.mtf.qualification;
  if (!i.front) return { ...base, unmet: ["No contract in the feed."] };
  const contract = { id: i.front.id, expiry: i.front.expiry, lot: i.front.lot, unit: i.front.unit, currency: i.front.currency };
  const want = q.direction === "bullish" || q.direction === "bearish" ? q.direction : null;
  const side = want === "bullish" ? "LONG" : want === "bearish" ? "SHORT" : null;
  const supporting: string[] = [], contradicting: string[] = [], unmet: string[] = [];
  for (const v of i.mtf.votes) {
    if (!v.directional || !v.lean || v.lean === "neutral" || !want) continue;
    (v.lean === want ? supporting : contradicting).push(`${v.label}${v.tf ? ` (${v.tf})` : ""}: ${v.lean}`);
  }
  if (i.positioning && i.positioning.label !== "no change" && want) (i.positioning.lean === want ? supporting : contradicting).push(`Positioning: ${i.positioning.label} (inference)`);
  if (q.status !== "qualified") unmet.push(`Multi-timeframe: ${q.summary}`);
  if (!i.live.ok) unmet.push(i.live.reason);
  if (i.atr === null) unmet.push("ATR needs 15 bars of the execution timeframe.");
  const posOpposes = !!i.positioning && !!want && (i.positioning.label === "long buildup" || i.positioning.label === "short buildup") && i.positioning.lean !== want;
  if (posOpposes) unmet.push(`Positioning: ${i.positioning!.label} opposes a ${side!.toLowerCase()}`);
  const status: AssetStatus = q.status === "insufficient" ? "insufficient" : !side ? "not-qualified" : q.status === "qualified" && i.live.ok && i.atr !== null && !posOpposes ? "qualified" : "watch";
  if (!side || i.atr === null) return { ...base, status, contract, thesis: side ? `${side === "LONG" ? "Long" : "Short"} ${i.front.symbol}: ${q.summary}` : `No directional case: ${q.summary}`, risk: [...(i.extraRisk ?? [])], supporting, contradicting, unmet };
  const p = atrPlan(i.front.price, i.atr, side);
  const sg = side === "SHORT" ? -1 : 1;
  const zone = { low: r2(Math.min(p.entry, p.entry + sg * 0.25 * Math.abs(p.entry - p.stop)))!, high: r2(Math.max(p.entry, p.entry + sg * 0.25 * Math.abs(p.entry - p.stop)))! };
  const lot = i.front.lot;
  const perLot = { notional: r2(p.entry * lot), lossAtStop: r2(Math.abs(p.entry - p.stop) * lot), profitT1: r2(Math.abs(p.t1 - p.entry) * lot), profitT2: r2(Math.abs(p.t2 - p.entry) * lot) };
  const sz = i.constraints ? sizePosition(p.entry, p.stop, i.constraints, lot, i.margin ? i.margin.perLot / lot : null) : null;
  const cur = i.front.currency === "USD" ? "$" : "₹";
  return {
    ...base, status, side, contract,
    thesis: `${side === "LONG" ? "Long" : "Short"} ${i.front.symbol}: ${q.summary}`,
    entryTrigger: r2(p.entry), entryZone: zone, stop: r2(p.stop),
    targets: [{ label: "Target 1", price: r2(p.t1)! }, { label: "Target 2", price: r2(p.t2)! }],
    trailing: "After Target 1, move the stop to the entry; then trail one ATR behind the close.",
    perLot, sizing: sz ? { lots: sz.lots, plannedRisk: r2(sz.plannedRisk) } : null, rewardRisk: r2(p.rr),
    reversal: [
      `A close ${side === "LONG" ? "below" : "above"} the stop ${r2(p.stop)}.`,
      `Positioning turns to ${side === "LONG" ? "short buildup or long unwinding" : "long buildup or short covering"}.`,
      `The ${i.horizon} profile qualifies ${side === "LONG" ? "bearish" : "bullish"}.`,
    ],
    risk: [
      `Notional per lot ${cur}${perLot.notional!.toLocaleString("en-IN")} (${lot} ${i.front.unit}): exposure, not capital at risk.`,
      ...(i.extraRisk ?? []),
      "A stop-loss is not a guarantee against a larger loss: prices can gap through it.",
    ],
    supporting, contradicting, unmet,
  };
}

/** Removes levels (and the narrative that restates them) unless actionable; sizing unless personalised. */
export function withholdOpportunity(o: AssetOpportunity, actionable: boolean, blocking: string[], personalized: boolean): AssetOpportunity {
  const x: AssetOpportunity = { ...o, supporting: [...o.supporting], contradicting: [...o.contradicting], unmet: [...o.unmet], reversal: [...o.reversal] };
  if (blocking.length && (x.status === "qualified" || x.status === "watch")) { x.status = "not-qualified"; x.unmet.unshift(`Verification blocks the data (${blocking.length} issue${blocking.length === 1 ? "" : "s"}).`); }
  if (!actionable || blocking.length) {
    x.entryTrigger = null; x.entryZone = null; x.stop = null; x.targets = []; x.sizing = null; x.trailing = x.trailing ? "withheld" : null;
    x.perLot = x.perLot ? { ...x.perLot, lossAtStop: null, profitT1: null, profitT2: null } : null;
    if (x.side) x.reversal[0] = `A close ${x.side === "LONG" ? "below" : "above"} the stop (level withheld).`;
    x.thesis = redactLevels(x.thesis); x.unmet = redactAll(x.unmet); x.supporting = redactAll(x.supporting); x.contradicting = redactAll(x.contradicting); x.reversal = redactAll(x.reversal);
  } else if (!personalized) x.sizing = null;
  return x;
}

/** Prices are live enough to act on when the feed's provenance is real-time, or delayed by at most `maxAgeSeconds`. */
export function liveEnough(p: Provenance | null, maxAgeSeconds: number): { ok: boolean; reason: string } {
  if (!p) return { ok: false, reason: "No price provenance." };
  if (p.freshness === "real-time") return { ok: true, reason: "" };
  if (p.freshness === "delayed" && p.ageSeconds !== null && p.ageSeconds <= maxAgeSeconds) return { ok: true, reason: "" };
  return { ok: false, reason: `Prices are ${p.freshness}${p.ageSeconds !== null ? ` (${Math.round(p.ageSeconds / 60)} min old)` : ""}: confirm a live quote before acting (no entry from this data).` };
}

/** A research driver that needs its own source; `value` is null when the source is not configured. */
export type Driver = { id: string; label: string; status: "available" | "not-configured"; value: string | null; lean: Lean | null; source: string | null; note: string };
export const notConfigured = (id: string, label: string, needs: string): Driver => ({ id, label, status: "not-configured", value: null, lean: null, source: null, note: `Not configured: needs ${needs}.` });

/**
 * Why the platform has no source for an asset class, read from the XI.02 provider matrix (the same register the
 * admin data-capabilities page shows): providers that offer it but are not called yet, and the integrated ones.
 */
export function sourceGap(field: Field): { integrated: string[]; gaps: string[] } {
  const integrated = PROVIDERS.filter((p) => p.cells[field].status === "integrated").map((p) => p.name);
  const gaps = PROVIDERS.filter((p) => p.cells[field].status === "not-integrated").map((p) => `${p.name}: ${p.cells[field].note}`);
  return { integrated, gaps: gaps.length ? gaps : [`No provider in the data-capability register offers ${field}.`] };
}

/** A market-data feed of one asset: contracts, bars per timeframe, an optional spot reference and verified margin. */
export type AssetFeed = {
  source: string; provenance: Provenance;
  contracts: AssetContract[];
  /** Front-contract (or spot / perpetual) bars per timeframe. */
  frames: FrameSet;
  spot: { price: number; source: string } | null;
  margin: { perLot: number; source: string } | null;
  /** Research drivers a configured source supplies; the rest stay not configured. */
  drivers?: Driver[];
};

export type FeedResearch = {
  front: AssetContract | null; price: number | null; priceTime: string | null;
  curve: ReturnType<typeof curve>; positioning: ReturnType<typeof positionRows>;
  volume: { front: number | null; total: number | null };
  volatility: { realised20: number | null; atr: number | null; atrPct: number | null };
  seasonality: Seasonality; live: { ok: boolean; reason: string };
  opportunities: AssetOpportunity[]; verification: { blocking: string[]; warnings: string[] }; provenance: Provenance[];
};

/**
 * The shared research of one feed (XI.11–XI.13): curve, positioning, volume, volatility, seasonality and one gated
 * opportunity per horizon on the front contract. `front` picks the contract (default: nearest expiry).
 */
export function researchFeed(feed: AssetFeed, o: {
  name: string; horizons: { h: Horizon; label: string; holding: string }[]; extraRisk: string[]; maxAgeSeconds: number; periodsPerYear?: number;
  actionable: boolean; personalized: boolean; constraints: RiskConstraints | null; now: Date; verifyFn: (p: Provenance[]) => { blocking: string[]; warnings: string[] };
  front?: (cs: AssetContract[]) => AssetContract | null; external?: ExternalVote[];
}): FeedResearch {
  const today = o.now.toISOString().slice(0, 10);
  const contracts = feed.contracts.filter((c) => c.expiry === null || c.expiry >= today);
  const front = o.front ? o.front(contracts) : [...contracts].filter((c) => c.expiry).sort((a, b) => (a.expiry! < b.expiry! ? -1 : 1))[0] ?? null;
  const d1 = feed.frames["1D"] ?? [];
  const cv = curve(contracts, feed.spot?.price ?? null, o.now);
  const pos = positionRows(contracts);
  const atr = lastAtr(d1);
  const live = liveEnough(feed.provenance, o.maxAgeSeconds);
  const posFront = pos.rows.find((r) => r.id === front?.id)?.positioning ?? null;
  const prov = [feed.provenance];
  const ver = o.verifyFn(prov);
  const opportunities = o.horizons.map(({ h, label, holding }) => {
    const mtf = technicalOnBars(h, feed.frames, feed.source, o.external);
    const exec = mtf.frames.find((f) => f.role === "execution");
    const opp = assetOpportunity({
      horizon: h, label: `${label} (${o.name})`, holding, mtf, front, atr: lastAtr(exec ? feed.frames[exec.tf] ?? [] : []), live,
      positioning: posFront, margin: feed.margin, constraints: o.personalized ? o.constraints : null, extraRisk: o.extraRisk,
    });
    return withholdOpportunity(opp, o.actionable, ver.blocking, o.personalized);
  });
  return {
    front, price: r2(front?.price ?? null), priceTime: feed.provenance.exchangeTime, curve: cv, positioning: pos,
    volume: { front: front?.volume ?? null, total: contracts.some((c) => c.volume !== null) ? contracts.reduce((s, c) => s + (c.volume ?? 0), 0) : null },
    volatility: { realised20: realisedVol(d1, 20, o.periodsPerYear ?? 252), atr: r2(atr), atrPct: atr && front ? r2((atr / front.price) * 100) : null },
    seasonality: seasonality(d1, o.now), live, opportunities, verification: ver, provenance: prov,
  };
}
