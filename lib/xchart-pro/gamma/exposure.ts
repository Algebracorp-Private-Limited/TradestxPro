/**
 * XGamma Exposure engine (B.42 gamma; B.43 delta, vanna, charm, vega). MODELLED Greek exposure of one expiry's
 * option chain.
 *
 * Inputs are the platform's existing chain (observed OI per strike; IV and gamma from the broker or computed by
 * the existing pricer, `lib/intelligence/options/pricing.ts`). This module adds no pricing model of its own.
 *
 * Exposure per contract, per 1% move of the underlying, in rupees:
 *     GEX = Γ · OI · S² · 0.01            (B.03.9 `gammaExposurePerPct` with multiplier 1)
 * NSE reports option OI as a QUANTITY of the underlying (shares or index units), not in lots, so the contract
 * multiplier on OI is 1; the lot size is shown for reference only.
 *
 * Sign: OI does not reveal who is long or short. The default is UNSIGNED (call and put exposure added). A signed
 * figure is a SCENARIO under an explicitly stated assumption about the side opposite public open interest; it is
 * never actual positioning of any participant, and the sign of exposure carries no directional meaning.
 *
 * B.43 adds, per contract and in rupees (S = spot, OI a quantity of the underlying):
 *     Delta exposure  DEX  = Δ · OI · S              (delta notional: rupees of underlying the options behave like)
 *     Vanna exposure  VEX  = vanna · OI · S          (change in delta notional per 1 vol point; vanna = ∂Δ/∂σ ÷ 100)
 *     Charm exposure  CHEX = charm · OI · S          (change in delta notional per calendar day; charm = −∂Δ/∂T ÷ 365)
 *     Vega exposure   VGEX = vega · OI               (rupees per 1 vol point; vega per vol point)
 * Delta and vega come from the broker where supplied, else the chain's model values, else the existing pricer on
 * the contract's IV; vanna and charm are always modelled (`bsVannaCharm` in lib/options/bs.ts, same scaling as the
 * quant engine). A Greek keeps its own sign (put delta is negative); the sign scenario multiplies on top of it.
 *
 * The spot profile re-prices the Greek at hypothetical spot prices with each contract's IV and time held fixed
 * (sticky strike). It is a sensitivity of the model, not a forecast.
 */
import type { ExposureResult, SignAssumption, StrikeExposure } from "../contracts/xgamma.ts";
import { gammaExposurePerPct, validateExposure } from "../contracts/xgamma.ts";
import type { Result } from "../contracts/provenance.ts";
import { ok, unavailable } from "../contracts/provenance.ts";
import { greeks } from "../../intelligence/options/pricing.ts";
import { bsVannaCharm } from "../../options/bs.ts";
import { RISK_FREE_RATE, yearsToExpiryAt } from "../../options/conventions.ts";

export const XGAMMA_VERSION = "xgamma-exposure-1";

export type GammaLeg = { oi: number | null; gamma: number | null; iv: number | null; greeksSource?: "broker" | "model" | null; delta?: number | null; vega?: number | null };

/** Greeks with an exposure view (B.03.9 `ExposureKind`). */
export type GreekKind = "gamma" | "delta" | "vanna" | "charm" | "vega";
export const GREEK_KINDS: { id: GreekKind; label: string; short: string; unit: string; per: string; formula: string; pkg: "B.42" | "B.43" }[] = [
  { id: "gamma", label: "Gamma exposure", short: "GEX", unit: "INR per 1% move of the underlying", per: "/ 1%", formula: "Γ·OI·S²·1%", pkg: "B.42" },
  { id: "delta", label: "Delta exposure", short: "DEX", unit: "INR of delta notional (Δ·OI·S)", per: "", formula: "Δ·OI·S", pkg: "B.43" },
  { id: "vanna", label: "Vanna exposure", short: "VEX", unit: "INR of delta notional per 1 vol point", per: "/ vol pt", formula: "vanna·OI·S (vanna per vol point)", pkg: "B.43" },
  { id: "charm", label: "Charm exposure", short: "CHEX", unit: "INR of delta notional per calendar day", per: "/ day", formula: "charm·OI·S (charm per calendar day)", pkg: "B.43" },
  { id: "vega", label: "Vega exposure", short: "VGEX", unit: "INR per 1 vol point", per: "/ vol pt", formula: "vega·OI (vega per vol point)", pkg: "B.43" },
];
export const kindInfo = (k: GreekKind) => GREEK_KINDS.find((x) => x.id === k)!;
export type GammaChain = {
  underlying: string;
  expiry: string;
  spot: number | null;
  lotSize: number | null;
  source: "broker" | "eod";
  provider: string;
  exchange: string;
  /** UTC seconds of the observation (null when unknown). */
  exchangeTime: number | null;
  receiptTime: number;
  /** Time the Greeks and the spot profile are evaluated at (UTC seconds). */
  valuationTime: number;
  rows: { strike: number; ce: GammaLeg | null; pe: GammaLeg | null }[];
  missing?: string[];
};

/** Scenarios for the side opposite public open interest. `custom` uses `callSign` / `putSign`. */
export type GexSign = { assumption: SignAssumption; callSign?: 1 | -1; putSign?: 1 | -1 };
export const SIGN_SCENARIOS: { id: string; sign: GexSign; label: string; note: string }[] = [
  { id: "unsigned", sign: { assumption: "unsigned" }, label: "Unsigned", note: "Call and put exposure added; no side assumed." },
  { id: "short-calls-long-puts", sign: { assumption: "customers-long-calls-short-puts" }, label: "Scenario: opposite side short calls, long puts", note: "Assumes public holders are long calls and short puts, so the opposite side is short calls (−) and long puts (+)." },
  { id: "short-all", sign: { assumption: "customers-long-all" }, label: "Scenario: opposite side short all options", note: "Assumes public holders are long every option, so the opposite side is short calls and puts (both −)." },
  { id: "long-calls-short-puts", sign: { assumption: "custom", callSign: 1, putSign: -1 }, label: "Scenario: opposite side long calls, short puts", note: "Assumes public holders sell calls and buy puts, so the opposite side is long calls (+) and short puts (−). A common published convention; still an assumption." },
];

export function signsOf(s: GexSign): { call: number; put: number } {
  switch (s.assumption) {
    case "unsigned": return { call: 1, put: 1 };
    case "customers-long-calls-short-puts": return { call: -1, put: 1 };
    case "customers-long-all": return { call: -1, put: -1 };
    case "custom": return { call: s.callSign ?? 1, put: s.putSign ?? -1 };
  }
}

export type GammaExposure = {
  version: typeof XGAMMA_VERSION;
  result: ExposureResult;
  call: StrikeExposure[];
  put: StrikeExposure[];
  callTotal: number;
  putTotal: number;
  /** Strikes with the largest absolute exposure (up to 5). */
  top: { strike: number; value: number; share: number }[];
  /** `oiWithGreek`: OI of contracts with a usable Greek of this kind (`oiWithGamma` is the same figure, kept for B.42 callers). */
  coverage: { oiTotal: number; oiWithGreek: number; oiWithGamma: number; share: number; contracts: number; skipped: number; greeks: { broker: number; model: number; unknown: number } };
  kind: GreekKind;
  sign: GexSign;
  lotSize: number | null;
  spot: number;
  /** Years to expiry at the valuation time. */
  T: number;
  errors: string[];
};

const finite = (v: number | null | undefined): v is number => typeof v === "number" && Number.isFinite(v);

/** Per-strike modelled gamma exposure of one expiry under a sign assumption (default unsigned). */
export function gammaExposure(c: GammaChain, sign: GexSign = { assumption: "unsigned" }): Result<GammaExposure> {
  return greekExposure(c, "gamma", sign);
}

type LegGreek = { value: number; src: "broker" | "model" | "unknown" } | null;
/** One contract's Greek per unit of OI, in the exposure's rupee units (before the sign scenario). */
function legGreek(kind: GreekKind, l: GammaLeg, K: number, right: "CE" | "PE", S: number, T: number, modelOnly = false): LegGreek {
  if (modelOnly) l = { oi: l.oi, gamma: null, iv: l.iv, greeksSource: "model" };
  const src = l.greeksSource === "broker" ? "broker" : l.greeksSource === "model" ? "model" : "unknown";
  const hasIv = finite(l.iv) && l.iv > 0;
  const model = () => greeks({ model: "bsm", underlying: S, K, T, r: RISK_FREE_RATE, sigma: l.iv!, q: 0, right });
  switch (kind) {
    case "gamma":
      if (finite(l.gamma) && l.gamma >= 0) return { value: gammaExposurePerPct(l.gamma, 1, 1, S), src };
      // A missing gamma is skipped in the exposure (B.42 behaviour); only the re-priced profile models it from IV.
      return modelOnly && hasIv ? { value: gammaExposurePerPct(model().gamma, 1, 1, S), src: "model" } : null;
    case "delta":
      if (finite(l.delta) && Math.abs(l.delta) <= 1) return { value: l.delta * S, src };
      return hasIv ? { value: model().delta * S, src: "model" } : null;
    case "vega":
      if (finite(l.vega) && l.vega >= 0) return { value: l.vega, src };
      return hasIv ? { value: model().vega, src: "model" } : null;
    case "vanna": case "charm": {
      if (!hasIv) return null;
      const vc = bsVannaCharm({ S, K, T, r: RISK_FREE_RATE, sigma: l.iv!, q: 0, right });
      return { value: (kind === "vanna" ? vc.vanna : vc.charm) * S, src: "model" };
    }
  }
}

/** Per-strike modelled exposure of one Greek for one expiry under a sign assumption (default unsigned). */
export function greekExposure(c: GammaChain, kind: GreekKind, sign: GexSign = { assumption: "unsigned" }): Result<GammaExposure> {
  const info = kindInfo(kind), pkg = info.pkg;
  if (!finite(c.spot) || c.spot <= 0) return unavailable(["spot"], pkg, "The chain has no underlying price.");
  if (!c.rows.length) return unavailable(["option-chain"], pkg, "The chain has no strikes.");
  const T = yearsToExpiryAt(c.expiry, new Date(c.valuationTime * 1000));
  if (!(T > 0)) return unavailable(["option-chain"], pkg, "This expiry has passed at the valuation time.");
  const S = c.spot, sg = signsOf(sign);
  const call: StrikeExposure[] = [], put: StrikeExposure[] = [], byStrike: StrikeExposure[] = [];
  let oiTotal = 0, oiWithGamma = 0, contracts = 0, skipped = 0;
  const greeksCount = { broker: 0, model: 0, unknown: 0 };
  const legValue = (l: GammaLeg | null, K: number, right: "CE" | "PE") => {
    if (!l || !finite(l.oi) || l.oi <= 0) return 0;
    oiTotal += l.oi;
    const g = legGreek(kind, l, K, right, S, T);
    if (!g || !Number.isFinite(g.value)) { skipped++; return 0; }
    oiWithGamma += l.oi; contracts++;
    greeksCount[g.src]++;
    return g.value * l.oi;
  };
  for (const r of [...c.rows].sort((a, b) => a.strike - b.strike)) {
    const cv = sg.call * legValue(r.ce, r.strike, "CE"), pv = sg.put * legValue(r.pe, r.strike, "PE");
    const callOI = r.ce?.oi ?? 0, putOI = r.pe?.oi ?? 0;
    call.push({ strike: r.strike, expiry: c.expiry, callOI, putOI: 0, value: cv });
    put.push({ strike: r.strike, expiry: c.expiry, callOI: 0, putOI, value: pv });
    byStrike.push({ strike: r.strike, expiry: c.expiry, callOI, putOI, value: cv + pv });
  }
  if (!contracts) return unavailable(kind === "gamma" ? ["greeks"] : ["greeks", "iv"], pkg, kind === "gamma" ? "No contract in this chain has both open interest and gamma." : `No contract in this chain has open interest and the inputs for ${info.label.toLowerCase()} (${kind === "vanna" || kind === "charm" ? "implied volatility" : `${kind} or implied volatility`}).`);
  const total = byStrike.reduce((s, x) => s + x.value, 0);
  const callTotal = call.reduce((s, x) => s + x.value, 0), putTotal = put.reduce((s, x) => s + x.value, 0);
  const absSum = byStrike.reduce((s, x) => s + Math.abs(x.value), 0) || 1;
  const top = [...byStrike].filter((x) => x.value !== 0).sort((a, b) => Math.abs(b.value) - Math.abs(a.value)).slice(0, 5).map((x) => ({ strike: x.strike, value: x.value, share: Math.abs(x.value) / absSum }));
  const scenario = SIGN_SCENARIOS.find((s) => s.sign.assumption === sign.assumption && (sign.assumption !== "custom" || (s.sign.callSign === sign.callSign && s.sign.putSign === sign.putSign)));
  const signed = sign.assumption !== "unsigned";
  const result: ExposureResult = {
    kind,
    source: signed ? "signed-scenario" : "unsigned-aggregate",
    signAssumption: sign.assumption,
    units: { unit: info.unit, contractMultiplier: 1, spot: S },
    modelInputs: { model: kind === "vanna" || kind === "charm" ? "Black-Scholes-Merton vanna/charm on each contract's IV (lib/options/bs.ts)" : "Black-Scholes-Merton (existing pricer); broker Greeks used where supplied", rate: RISK_FREE_RATE, dividendYield: 0, ivSource: greeksCount.broker >= greeksCount.model && greeksCount.broker > 0 ? "provider" : "computed", valuationTime: c.valuationTime },
    provenance: {
      provider: c.provider, instrument: `${c.underlying} ${c.expiry}`, exchange: c.exchange, exchangeTime: c.exchangeTime, receiptTime: c.receiptTime,
      quality: "provider", freshness: c.source === "eod" ? "eod" : "live", entitlement: c.source === "eod" ? "public-eod" : "user-broker-session",
      nature: "modelled", calculationVersion: XGAMMA_VERSION, missing: c.missing ?? [],
    },
    byStrike,
    total,
    label: signed ? `Modelled ${info.label.toLowerCase()}, ${scenario?.label ?? "custom sign scenario"} (an assumption, not observed positions)` : `Modelled unsigned ${info.label.toLowerCase()} from open interest (no side assumed)`,
  };
  return ok({
    version: XGAMMA_VERSION, result, call, put, callTotal, putTotal, top,
    coverage: { oiTotal, oiWithGreek: oiWithGamma, oiWithGamma, share: oiTotal ? oiWithGamma / oiTotal : 0, contracts, skipped, greeks: greeksCount },
    kind, sign, lotSize: c.lotSize, spot: S, T, errors: validateExposure(result),
  });
}

export type ProfilePoint = { spot: number; value: number };
/**
 * Total modelled exposure at hypothetical spot prices (spot ± rangePct), re-pricing gamma with each contract's own
 * IV at the same time to expiry. Contracts without IV are left out and counted.
 */
export function gammaProfile(c: GammaChain, o: { sign?: GexSign; rangePct?: number; steps?: number } = {}): Result<{ points: ProfilePoint[]; excluded: number; T: number }> {
  return exposureProfile(c, "gamma", o);
}

/** The same profile for any Greek kind: re-priced with the existing pricer (delta, vega, gamma) or `bsVannaCharm`. */
export function exposureProfile(c: GammaChain, kind: GreekKind, o: { sign?: GexSign; rangePct?: number; steps?: number } = {}): Result<{ points: ProfilePoint[]; excluded: number; T: number }> {
  const range = o.rangePct ?? 10, steps = Math.max(3, Math.round(o.steps ?? 41));
  const ev = modelEvaluator(c, kind, o.sign);
  if (ev.status !== "ok") return ev;
  const points: ProfilePoint[] = [];
  for (let k = 0; k < steps; k++) {
    const S = c.spot! * (1 - range / 100 + (2 * range / 100) * (k / (steps - 1)));
    points.push({ spot: S, value: ev.value.at(S) });
  }
  return ok({ points, excluded: ev.value.excluded, T: ev.value.T });
}

/**
 * The model total of one Greek's exposure as a function of a hypothetical spot (and an optional multiplier on every
 * contract's IV), each contract re-priced with its own IV at the same time to expiry. Used by the profile and by the
 * B.44 levels (flip search and IV sensitivity). Contracts without IV are left out and counted.
 */
export function modelEvaluator(c: GammaChain, kind: GreekKind, sign: GexSign = { assumption: "unsigned" }): Result<{ at(spot: number, ivScale?: number): number; excluded: number; contracts: number; T: number }> {
  const pkg = kindInfo(kind).pkg;
  if (!finite(c.spot) || c.spot <= 0) return unavailable(["spot"], pkg, "The chain has no underlying price.");
  const T = yearsToExpiryAt(c.expiry, new Date(c.valuationTime * 1000));
  if (!(T > 0)) return unavailable(["option-chain"], pkg, "This expiry has passed at the valuation time.");
  const sg = signsOf(sign);
  const legs: { K: number; oi: number; iv: number; s: number; right: "CE" | "PE" }[] = [];
  let excluded = 0;
  for (const r of c.rows) for (const [l, right, s] of [[r.ce, "CE", sg.call], [r.pe, "PE", sg.put]] as const) {
    if (!l || !finite(l.oi) || l.oi <= 0) continue;
    if (!finite(l.iv) || l.iv <= 0) { excluded++; continue; }
    legs.push({ K: r.strike, oi: l.oi, iv: l.iv, s, right });
  }
  if (!legs.length) return unavailable(["iv"], pkg, "No contract has both open interest and implied volatility.");
  const at = (S: number, ivScale = 1) => {
    let v = 0;
    for (const l of legs) v += l.s * l.oi * (legGreek(kind, { oi: l.oi, gamma: null, iv: l.iv * ivScale }, l.K, l.right, S, T, true)?.value ?? 0);
    return v;
  };
  return ok({ at, excluded, contracts: legs.length, T });
}

/** One side of an analyze-route row (structural subset). volume, oiChange and mid feed the B.45 premium flow. */
export type AnalyzeLeg = { oi: number | null; gamma: number | null; iv: number | null; greeksSource?: "broker" | "model" | null; delta?: number | null; vega?: number | null; volume?: number | null; oiChange?: number | null; mid?: number | null };
/** The analyze route's response (structural subset) → GammaChain. */
export type AnalyzeResponse = {
  source: "broker" | "eod";
  provenance: { source?: string; exchangeTime?: string | null; receivedAt?: string; missing?: string[] } | null;
  expiry: string;
  expiries?: string[];
  lotSize: number | null;
  analytics: {
    underlying: string;
    spot: number | null;
    rows: { strike: number; ce: AnalyzeLeg | null; pe: AnalyzeLeg | null }[];
  };
};

export function chainFromAnalyze(d: AnalyzeResponse, nowS: number): GammaChain {
  const iso = (s: string | null | undefined) => (s ? Date.parse(s.length === 10 ? `${s}T10:00:00Z` : s) / 1000 : NaN);
  const x = iso(d.provenance?.exchangeTime), rcv = iso(d.provenance?.receivedAt);
  return {
    underlying: d.analytics.underlying, expiry: d.expiry, spot: d.analytics.spot, lotSize: d.lotSize, source: d.source,
    provider: d.provenance?.source ?? d.source, exchange: "NSE_FNO",
    exchangeTime: Number.isFinite(x) ? x : null, receiptTime: Number.isFinite(rcv) ? rcv : nowS, valuationTime: nowS,
    rows: d.analytics.rows.map((r) => ({ strike: r.strike, ce: r.ce ? { oi: r.ce.oi, gamma: r.ce.gamma, iv: r.ce.iv, greeksSource: r.ce.greeksSource ?? null, delta: r.ce.delta ?? null, vega: r.ce.vega ?? null } : null, pe: r.pe ? { oi: r.pe.oi, gamma: r.pe.gamma, iv: r.pe.iv, greeksSource: r.pe.greeksSource ?? null, delta: r.pe.delta ?? null, vega: r.pe.vega ?? null } : null })),
    missing: d.provenance?.missing ?? [],
  };
}

/** Rupees → "₹ x.xx Cr" / "₹ x.xx L" for display. */
export function fmtInr(v: number): string {
  const a = Math.abs(v), s = v < 0 ? "−" : "";
  if (a >= 1e7) return `${s}₹${(a / 1e7).toFixed(a >= 1e9 ? 0 : 2)} Cr`;
  if (a >= 1e5) return `${s}₹${(a / 1e5).toFixed(2)} L`;
  return `${s}₹${Math.round(a).toLocaleString("en-IN")}`;
}
