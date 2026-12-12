/**
 * XGamma options flow and premium flow (B.45). Descriptive statistics of one option-chain snapshot:
 * - Session volume, OI change and an ESTIMATED premium per strike and side: volume × a reference price.
 * - Call/put premium split, premium put-call ratio, split by moneyness (ITM / near the money / OTM).
 * - Premium of the net OI change (OI change × reference price): the notional of positions opened or closed in the session.
 * - A volume-relative-to-OI screen: contracts whose session volume is large compared with their open interest.
 *
 * What it is not:
 * - Not trades. The chain carries cumulative session volume and one price per contract; there are no individual executions,
 *   no aggressor side (bought vs sold) and no participant identity. Nothing here says who bought or sold, or why.
 * - Not the exchange's turnover. The reference price is the bhavcopy close (end of day) or the current mid (live chain), not the
 *   volume-weighted traded price, so the estimate differs from the turnover NSE reports. The gap is reported as a limitation.
 * - Not directional. Call premium larger than put premium does not mean buyers were bullish: every contract traded has a buyer and a seller.
 */
import type { AnalyzeResponse } from "./exposure.ts";

export const OPTIONS_FLOW_VERSION = "xflow-premium-1";

type Result<T> = { status: "ok"; value: T } | { status: "unavailable"; reason: string };
export type FlowLeg = { volume: number | null; oiChange: number | null; oi: number | null; price: number | null };
export type FlowChain = {
  underlying: string; expiry: string; spot: number | null; lotSize: number | null;
  source: "broker" | "eod"; provider: string; exchangeTime: number | null;
  rows: { strike: number; ce: FlowLeg | null; pe: FlowLeg | null }[];
};
export type Moneyness = "itm" | "atm" | "otm";
export type FlowStrike = {
  strike: number;
  call: { volume: number; premium: number; oiChange: number | null; oiChangePremium: number | null; volOi: number | null; price: number | null };
  put: FlowStrike["call"];
};
export type FlowOptions = { atmBandPct?: number; unusualRatio?: number; minVolumeShare?: number; top?: number };
export type PremiumFlow = {
  version: string;
  underlying: string; expiry: string; spot: number; lotSize: number | null; source: "broker" | "eod"; provider: string; exchangeTime: number | null;
  priceBasis: string;
  byStrike: FlowStrike[];
  totals: {
    callVolume: number; putVolume: number; callPremium: number; putPremium: number;
    premiumPcr: number | null; volumePcr: number | null;
    callOiChangePremium: number; putOiChangePremium: number;
  };
  moneyness: Record<"call" | "put", Record<Moneyness, { premium: number; share: number }>>;
  top: { strike: number; side: "call" | "put"; premium: number; share: number; volume: number }[];
  activity: { strike: number; side: "call" | "put"; volume: number; oi: number; volOi: number; premium: number; volumeShare: number }[];
  coverage: { legsWithVolume: number; priced: number; unpriced: number; pricedVolumeShare: number };
  settings: Required<FlowOptions>;
  text: string;
};

const DEFAULTS: Required<FlowOptions> = { atmBandPct: 1, unusualRatio: 1, minVolumeShare: 0.02, top: 5 };
/** Words that would describe flow as something it is not (trades, participants, direction). */
export const FLOW_FORBIDDEN = [/\bsmart money\b/i, /\binstitution(al|s)?\b/i, /\bwhales?\b/i, /\bbullish\b/i, /\bbearish\b/i, /\bsweeps?\b/i, /\bbought\b/i, /\bsold\b/i, /\baggress/i, /\bdealers? (are|is)\b/i];
export const flowTextIssues = (s: string) => FLOW_FORBIDDEN.filter((r) => r.test(s)).map((r) => r.source);

const r2 = (x: number) => Math.round(x * 100) / 100;
const fin = (x: number | null | undefined): x is number => typeof x === "number" && Number.isFinite(x);

/** The analyze route's rows → FlowChain (volume, OI change and OI are quantities of the underlying; price is the leg's mid, which is the close on EOD data). */
export function flowChainFromAnalyze(d: AnalyzeResponse): FlowChain {
  const x = d.provenance?.exchangeTime ? Date.parse(d.provenance.exchangeTime.length === 10 ? `${d.provenance.exchangeTime}T10:00:00Z` : d.provenance.exchangeTime) / 1000 : NaN;
  const leg = (l: AnalyzeResponse["analytics"]["rows"][number]["ce"]): FlowLeg | null => (l ? { volume: l.volume ?? null, oiChange: l.oiChange ?? null, oi: l.oi, price: l.mid ?? null } : null);
  return {
    underlying: d.analytics.underlying, expiry: d.expiry, spot: d.analytics.spot, lotSize: d.lotSize, source: d.source,
    provider: d.provenance?.source ?? d.source, exchangeTime: Number.isFinite(x) ? x : null,
    rows: d.analytics.rows.map((r) => ({ strike: r.strike, ce: leg(r.ce), pe: leg(r.pe) })),
  };
}

export function moneynessOf(side: "call" | "put", strike: number, spot: number, atmBandPct: number): Moneyness {
  if (Math.abs(strike - spot) / spot <= atmBandPct / 100) return "atm";
  return (side === "call" ? strike < spot : strike > spot) ? "itm" : "otm";
}

/** Premium flow of one chain snapshot. Deterministic; uses only the observed fields of the snapshot. */
export function premiumFlow(c: FlowChain, opts: FlowOptions = {}): Result<PremiumFlow> {
  const s = { ...DEFAULTS, ...opts };
  if (!fin(c.spot) || c.spot <= 0) return { status: "unavailable", reason: "No underlying price in the option chain." };
  const spot = c.spot;
  let legsWithVolume = 0, priced = 0, unpriced = 0, volAll = 0, volPriced = 0;
  const side = (l: FlowLeg | null): FlowStrike["call"] => {
    const v = l && fin(l.volume) && l.volume > 0 ? l.volume : 0;
    const p = l && fin(l.price) && l.price > 0 ? l.price : null;
    if (v > 0) { legsWithVolume++; volAll += v; if (p !== null) { priced++; volPriced += v; } else unpriced++; }
    const oc = l && fin(l.oiChange) ? l.oiChange : null;
    return {
      volume: v, price: p, premium: p !== null ? v * p : 0,
      oiChange: oc, oiChangePremium: oc !== null && p !== null ? oc * p : null,
      volOi: l && fin(l.oi) && l.oi > 0 ? v / l.oi : null,
    };
  };
  const byStrike: FlowStrike[] = [...c.rows].sort((a, b) => a.strike - b.strike).map((r) => ({ strike: r.strike, call: side(r.ce), put: side(r.pe) }));
  if (legsWithVolume === 0) return { status: "unavailable", reason: "The option chain carries no traded volume for this expiry (no session yet, or volume not supplied)." };
  if (priced === 0) return { status: "unavailable", reason: "No contract with volume has a price, so premium cannot be estimated." };
  const sum = (f: (x: FlowStrike) => number) => byStrike.reduce((a, x) => a + f(x), 0);
  const callPremium = sum((x) => x.call.premium), putPremium = sum((x) => x.put.premium);
  const callVolume = sum((x) => x.call.volume), putVolume = sum((x) => x.put.volume);
  const total = callPremium + putPremium;
  const mz = (k: "call" | "put") => {
    const o: Record<Moneyness, { premium: number; share: number }> = { itm: { premium: 0, share: 0 }, atm: { premium: 0, share: 0 }, otm: { premium: 0, share: 0 } };
    for (const x of byStrike) o[moneynessOf(k, x.strike, spot, s.atmBandPct)].premium += x[k].premium;
    const t = k === "call" ? callPremium : putPremium;
    for (const m of ["itm", "atm", "otm"] as const) o[m].share = t > 0 ? o[m].premium / t : 0;
    return o;
  };
  const legs = byStrike.flatMap((x) => (["call", "put"] as const).map((k) => ({ strike: x.strike, side: k, ...x[k] })));
  const top = legs.filter((l) => l.premium > 0).sort((a, b) => b.premium - a.premium || a.strike - b.strike).slice(0, s.top)
    .map((l) => ({ strike: l.strike, side: l.side, premium: l.premium, share: total > 0 ? l.premium / total : 0, volume: l.volume }));
  const sideVol = { call: callVolume, put: putVolume };
  const rows = new Map(c.rows.map((r) => [r.strike, r]));
  const activity = legs
    .filter((l) => l.volOi !== null && l.volOi >= s.unusualRatio && sideVol[l.side] > 0 && l.volume / sideVol[l.side] >= s.minVolumeShare)
    .map((l) => ({ strike: l.strike, side: l.side, volume: l.volume, oi: (l.side === "call" ? rows.get(l.strike)?.ce : rows.get(l.strike)?.pe)?.oi ?? 0, volOi: r2(l.volOi!), premium: l.premium, volumeShare: l.volume / sideVol[l.side] }))
    .sort((a, b) => b.volOi - a.volOi || b.premium - a.premium).slice(0, s.top);
  const value: PremiumFlow = {
    version: OPTIONS_FLOW_VERSION,
    underlying: c.underlying, expiry: c.expiry, spot, lotSize: c.lotSize, source: c.source, provider: c.provider, exchangeTime: c.exchangeTime,
    priceBasis: c.source === "eod" ? "bhavcopy close of each contract" : "current mid (bid/ask midpoint, else last price) of each contract",
    byStrike,
    totals: {
      callVolume, putVolume, callPremium, putPremium,
      premiumPcr: callPremium > 0 ? r2(putPremium / callPremium) : null, volumePcr: callVolume > 0 ? r2(putVolume / callVolume) : null,
      callOiChangePremium: sum((x) => x.call.oiChangePremium ?? 0), putOiChangePremium: sum((x) => x.put.oiChangePremium ?? 0),
    },
    moneyness: { call: mz("call"), put: mz("put") },
    top, activity,
    coverage: { legsWithVolume, priced, unpriced, pricedVolumeShare: volAll > 0 ? volPriced / volAll : 0 },
    settings: s,
    text: "",
  };
  value.text = describeFlow(value);
  return { status: "ok", value };
}

/** Neutral one-paragraph description. Never names participants, sides or direction. */
export function describeFlow(f: PremiumFlow): string {
  const pct = (x: number) => `${(x * 100).toFixed(0)}%`;
  const t = f.totals, tot = t.callPremium + t.putPremium;
  const lead = tot > 0 ? `Calls ${pct(t.callPremium / tot)} and puts ${pct(t.putPremium / tot)} of the estimated premium` : "No estimated premium";
  const otm = `out of the money: calls ${pct(f.moneyness.call.otm.share)}, puts ${pct(f.moneyness.put.otm.share)}`;
  const act = f.activity.length ? ` ${f.activity.length} contract${f.activity.length > 1 ? "s" : ""} traded at least ${f.settings.unusualRatio}× ${f.activity.length > 1 ? "their" : "its"} open interest.` : "";
  return `${lead} (${otm}).${act} Every contract traded has a buyer and a seller; the chain does not show which side started the trade or who traded.`;
}
