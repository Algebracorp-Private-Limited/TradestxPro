/**
 * XI.10 options intelligence: an upgrade of the Options Agent that sits on the shared XI.04 research context.
 * Reused, not rebuilt:
 *  - contract metrics, IV and Greeks (broker values, else Black-Scholes/Black-76 and labelled "model"), the buy and sell
 *    plans and their premium levels: `intelligence/options/contract.ts` (`metrics`, `quickView`, `analyzeContract`);
 *  - chain analytics (PCR, OI concentration, max pain, skew, expected move): `chain-analytics.ts`;
 *  - defined-risk strategy ranking with expiry payoffs: `strategy/evaluate.ts` via `ctx.strategyRanking()`;
 *  - pricing for scenarios and higher-order Greeks: `options/bs.ts` (`bsPrice`, `bsGreeks`, `bsVannaCharm`);
 *  - directional confirmation: the XI.06 profile; futures context: XI.09.
 * Added here: contract selection across strikes and expiries (not always the nearest expiry or ATM), the A/B/C
 * recommendation fields, Greek exposure per unit/lot/position with higher-order Greeks, the scenario grid and the
 * expiry and pre-expiry payoff series. Autonomous selling is limited to validated defined-risk structures; single-leg
 * selling is shown as analysis only.
 */
import type { Provenance } from "../core/types.ts";
import { analyzeContract, expectedMove, metrics, quickView, type ChainInput, type ContractAnalysis, type ContractMetrics, type UnderlyingContext } from "../options/contract.ts";
import { termStructure } from "../options/chain-analytics.ts";
import type { Evaluation } from "../strategy/evaluate.ts";
import { bsGreeks, bsPrice, bsVannaCharm, type Right } from "../../options/bs.ts";
import { price as modelPrice } from "../options/pricing.ts";
import { RISK_FREE_RATE, yearsToExpiryAt } from "../../options/conventions.ts";
import { isInsufficient } from "../core/types.ts";
import { verify } from "./master.ts";
import type { ResearchContext } from "./context.ts";
import { profileResearch, type TechnicalBrief } from "./mtf-research.ts";
import { contractRows } from "./futures-positioning.ts";
import { redactAll } from "./redact.ts";

const r2 = (v: number | null | undefined) => (v === null || v === undefined || !Number.isFinite(v) ? null : Math.round(v * 100) / 100);
const r4 = (v: number | null | undefined) => (v === null || v === undefined || !Number.isFinite(v) ? null : Math.round(v * 10000) / 10000);

export type OptionsHorizon = "intraday" | "positional";
export const HOLD_DAYS: Record<OptionsHorizon, number> = { intraday: 1, positional: 5 };

export const SELECTION_RULE =
  "Candidates are the strikes within five steps of ATM in the near and next expiries. Each is scored on the contract view (direction fit, delta band, time decay, IV against ATM, liquidity), then on target feasibility: the implied move over the holding period against the move needed to reach the premium target, and the move to breakeven by expiry. The nearest expiry and ATM strike win only when they score best.";

export type Candidate = {
  id: string; expiry: string; strike: number; right: Right; moneyness: string | null; daysToExpiry: number;
  ltp: number | null; bid: number | null; ask: number | null; mid: number | null; spreadPct: number | null; oi: number | null; oiChange: number | null; volume: number | null;
  iv: number | null; ivSource: string | null; delta: number | null; gamma: number | null; theta: number | null; vega: number | null; rho: number | null; greeksSource: string | null;
  intrinsic: number | null; extrinsic: number | null; breakeven: number | null; thetaPctPerDay: number | null;
  moveToBreakevenPct: number | null; impliedMovePct: number | null; feasibility: "feasible" | "stretched" | "unlikely" | "unknown";
  maxRiskPerLot: number | null; buyScore: number | null; score: number | null; notes: string[];
};

/** Feasibility: the implied ±1σ move to expiry against the move the premium needs to reach breakeven. */
export function feasibility(moveNeeded: number | null, implied: number | null): Candidate["feasibility"] {
  if (moveNeeded === null || implied === null || implied <= 0) return "unknown";
  const k = implied / Math.max(1e-9, moveNeeded);
  return k >= 1.2 ? "feasible" : k >= 0.8 ? "stretched" : "unlikely";
}
const FEAS = { feasible: 1, stretched: 0.7, unlikely: 0.3, unknown: 0.6 } as const;

export function candidates(chains: readonly ChainInput[], right: Right, ctx: UnderlyingContext, span = 5): Candidate[] {
  const out: Candidate[] = [];
  for (const c of chains) {
    if (!c.spot || !c.rows.length) continue;
    const em = expectedMove(c);
    const strikes = c.rows.map((r) => r.strike).sort((a, b) => a - b);
    const atmIdx = strikes.reduce((b, s, i) => (Math.abs(s - c.spot!) < Math.abs(strikes[b] - c.spot!) ? i : b), 0);
    for (const k of strikes.slice(Math.max(0, atmIdx - span), atmIdx + span + 1)) {
      const m = metrics(c, k, right);
      if (!m || m.mid === null || m.mid <= 0) continue;
      const qv = quickView(c, k, right, ctx);
      const need = m.breakeven !== null ? Math.abs(m.breakeven - c.spot) / c.spot * 100 : null;
      const implied = em.ivMove !== null ? (em.ivMove / c.spot) * 100 : null;
      const f = feasibility(right === "CE" ? (m.breakeven !== null && m.breakeven <= c.spot ? 0.0001 : need) : (m.breakeven !== null && m.breakeven >= c.spot ? 0.0001 : need), implied);
      const noLiquidity = !(m.oi && m.oi > 0) && !(m.volume && m.volume > 0);
      const score = qv.buyScore === null ? null : Math.round(qv.buyScore * FEAS[f] * (noLiquidity ? 0 : 1));
      out.push({
        id: `NFO:OPT:${c.underlying}:${c.expiry}:${k}:${right}`, expiry: c.expiry, strike: k, right, moneyness: m.moneyness, daysToExpiry: m.daysToExpiry,
        ltp: m.premium, bid: m.bid, ask: m.ask, mid: m.mid, spreadPct: m.spreadPct, oi: m.oi, oiChange: m.oiChange, volume: m.volume,
        iv: m.iv, ivSource: m.ivSource, delta: m.delta, gamma: m.gamma, theta: m.theta, vega: m.vega, rho: m.rho, greeksSource: m.greeksSource,
        intrinsic: m.intrinsic, extrinsic: m.extrinsic, breakeven: m.breakeven, thetaPctPerDay: m.thetaPctPerDay,
        moveToBreakevenPct: r2(need), impliedMovePct: r2(implied), feasibility: f, maxRiskPerLot: c.lotSize ? r2(m.mid * c.lotSize) : null,
        buyScore: qv.buyScore, score, notes: [...qv.reasons, ...(noLiquidity ? ["no OI or volume: excluded"] : [])],
      });
    }
  }
  // Ties go to the smaller maximum loss (lower premium per lot).
  return out.sort((a, b) => (b.score ?? -1) - (a.score ?? -1) || (a.maxRiskPerLot ?? Infinity) - (b.maxRiskPerLot ?? Infinity));
}

/** The best candidate, with the reason when it is not the nearest expiry or not ATM. */
export function selectContract(list: readonly Candidate[], nearest: string | null): { selected: Candidate | null; why: string[] } {
  const s = list.find((c) => (c.score ?? 0) > 0) ?? null;
  if (!s) {
    const why = ["No strike within five steps of ATM scored above zero."];
    if (!list.length) why.push("No strike had a usable premium (mid price).");
    else {
      const noLiq = list.filter((c) => c.notes.includes("no OI or volume: excluded")).length;
      const unlikely = list.filter((c) => c.feasibility === "unlikely").length;
      const noView = list.filter((c) => c.buyScore === null || c.buyScore <= 0).length;
      if (noLiq) why.push(`${noLiq} of ${list.length} strikes had no open interest or volume.`);
      if (unlikely) why.push(`${unlikely} of ${list.length} strikes need a move to breakeven larger than the option-implied move (target unlikely).`);
      if (noView) why.push(`${noView} of ${list.length} strikes scored zero on the contract view (direction fit, delta band, time decay, IV against ATM, liquidity).`);
    }
    return { selected: null, why };
  }
  const why = [`Highest score ${s.score} (contract view ${s.buyScore}, target feasibility ${s.feasibility}).`];
  const atmNear = list.find((c) => c.expiry === nearest && c.moneyness === "ATM");
  if (nearest && s.expiry !== nearest) why.push(`Not the nearest expiry (${nearest}): ${atmNear ? `its ATM contract scores ${atmNear.score} (decay ${atmNear.thetaPctPerDay ?? "—"}% a day, feasibility ${atmNear.feasibility})` : "the nearest expiry scores lower"}.`);
  if (s.moneyness !== "ATM") {
    const atm = list.find((c) => c.expiry === s.expiry && c.moneyness === "ATM");
    why.push(`Not ATM: ${atm ? `ATM ${atm.strike} scores ${atm.score} (Δ ${atm.delta ?? "—"}, premium ${atm.mid ?? "—"})${atm.score === s.score ? "; on a tie the lower premium per lot is preferred" : ""}` : "no ATM quote"}; ${s.moneyness} ${s.strike} has Δ ${s.delta ?? "—"}.`);
  }
  return { selected: s, why };
}

export type GreekRow = { greek: string; perUnit: number | null; perLot: number | null; perPosition: number | null; unit: string; meaning: string; source: string };

/** First- and higher-order Greeks per unit, per lot and per position (the long option; sign flips for a short). */
export function greekExposure(m: ContractMetrics, spot: number, lot: number, quantity: number, now: Date, r = RISK_FREE_RATE): GreekRow[] {
  const T = yearsToExpiryAt(m.expiry, now);
  const sigma = m.iv ?? 0;
  const base = { S: spot, K: m.strike, T, r, sigma, right: m.right } as const;
  const higher = T > 0 && sigma > 0 ? (() => {
    const vc = bsVannaCharm(base);
    const h = 0.01, dS = spot * 0.001;
    const vomma = (bsGreeks({ ...base, sigma: sigma + h }).vega - bsGreeks({ ...base, sigma: sigma - h }).vega) / (2 * h * 100);
    const speed = (bsGreeks({ ...base, S: spot + dS }).gamma - bsGreeks({ ...base, S: spot - dS }).gamma) / (2 * dS);
    return { vanna: vc.vanna, charm: vc.charm, vomma, speed };
  })() : null;
  const row = (greek: string, v: number | null, unit: string, meaning: string, source: string): GreekRow => ({
    greek, perUnit: v === null ? null : Math.abs(v) < 0.01 ? Number(v.toPrecision(4)) : r4(v), perLot: v === null ? null : r2(v * lot), perPosition: v === null ? null : r2(v * quantity), unit, meaning, source,
  });
  const src = m.greeksSource === "broker" ? "broker" : "model (Black-Scholes)";
  return [
    row("Delta", m.delta, "₹ per ₹1 move", "Premium change for a ₹1 move in the underlying; also the hedge ratio.", src),
    row("Gamma", m.gamma, "delta per ₹1 move", "How fast delta changes as the underlying moves; highest near ATM and near expiry.", src),
    row("Theta", m.theta, "₹ per day", "Premium lost to one calendar day passing, all else equal.", src),
    row("Vega", m.vega, "₹ per vol point", "Premium change for a one-point change in implied volatility.", src),
    row("Rho", m.rho, "₹ per 1% rate", "Premium change for a one-point change in the interest rate; small for short-dated options.", src),
    row("Vanna", higher?.vanna ?? null, "delta per vol point", "How delta shifts when implied volatility changes.", "model (Black-Scholes)"),
    row("Charm", higher?.charm ?? null, "delta per day", "How delta drifts as a day passes.", "model (Black-Scholes)"),
    row("Vomma", higher?.vomma ?? null, "vega per vol point", "How vega changes when implied volatility changes (finite difference of the engine's vega).", "model (Black-Scholes)"),
    row("Speed", higher?.speed ?? null, "gamma per ₹1 move", "How gamma changes with the underlying (finite difference of the engine's gamma).", "model (Black-Scholes)"),
  ];
}

export type ScenarioRow = { label: string; spot: number; ivPts: number; days: number; value: number; pnlPerUnit: number; pnlPerLot: number };

/**
 * Theoretical repricing of the long option under moves, IV shifts and decay, with the model the chain's IV came from:
 * Black-76 on the futures price when the chain has a forward (moved with the underlying), else Black-Scholes on spot.
 */
export function scenarioGrid(m: ContractMetrics, spot: number, lot: number, entry: number, now: Date, r = RISK_FREE_RATE, forward: number | null = null): ScenarioRow[] {
  if (!m.iv || m.iv <= 0) return [];
  const T0 = yearsToExpiryAt(m.expiry, now);
  const at = (label: string, move: number, ivPts: number, days: number): ScenarioRow => {
    const S = spot * (1 + move), T = Math.max(0, T0 - days / 365), sigma = Math.max(0.01, m.iv! + ivPts / 100);
    const v = forward ? modelPrice({ model: "black76", underlying: forward * (1 + move), K: m.strike, T, r, sigma, right: m.right }) : bsPrice({ S, K: m.strike, T, r, sigma, right: m.right });
    return { label, spot: r2(S)!, ivPts, days, value: r2(v)!, pnlPerUnit: r2(v - entry)!, pnlPerLot: r2((v - entry) * lot)! };
  };
  // Decay horizons keep the fractional time left: an option hours from expiry decays to its intrinsic value.
  const left = Math.max(0, T0 * 365);
  const d1 = Math.min(1, left), d3 = Math.min(3, left);
  const dl = (d: number) => (d === 1 ? "1 day passes" : d === 3 ? "3 days pass" : `${r2(d)} days pass (to expiry)`);
  return [
    at("Now (model)", 0, 0, 0), at("Underlying +1%", 0.01, 0, 0), at("Underlying +2%", 0.02, 0, 0), at("Underlying −1%", -0.01, 0, 0), at("Underlying −2%", -0.02, 0, 0),
    at("IV +5 pts", 0, 5, 0), at("IV −5 pts", 0, -5, 0), at(dl(d1), 0, 0, d1), at(dl(d3), 0, 0, d3),
    at(`+1%, IV −3 pts, ${r2(d1)} day`, 0.01, -3, d1), at(`−1%, IV +3 pts, ${r2(d1)} day`, -0.01, 3, d1), at(`+2%, IV −5 pts, ${r2(d3)} days`, 0.02, -5, d3),
  ];
}

export type PayoffPoint = { s: number; expiry: number; now: number | null };

/** Expiry payoff (contractual) and pre-expiry theoretical P&L for a set of legs, per one lot. */
export function payoffSeries(legs: readonly { side: "BUY" | "SELL"; right: Right | "FUT"; strike: number | null; expiry: string; ratio: number; premium: number; iv: number | null }[], spot: number, lot: number, now: Date, width = 0.08, n = 41, forward: number | null = null): PayoffPoint[] {
  const near = legs.reduce((a, l) => (l.expiry < a ? l.expiry : a), legs[0]?.expiry ?? "");
  const out: PayoffPoint[] = [];
  // An even grid plus every leg strike inside it, so the payoff's corners (and narrow profit regions) are sampled.
  const lo = spot * (1 - width), hi = spot * (1 + width);
  const grid = [...Array.from({ length: n }, (_, i) => lo + ((hi - lo) * i) / (n - 1)), ...legs.flatMap((l) => (l.strike !== null && l.strike > lo && l.strike < hi ? [l.strike] : []))];
  for (const S of [...new Set(grid)].sort((a, b) => a - b)) {
    let exp = 0, cur = 0, curOk = true;
    for (const l of legs) {
      const sg = (l.side === "BUY" ? 1 : -1) * l.ratio;
      if (l.right === "FUT") { exp += sg * (S - l.premium); cur += sg * (S - l.premium); continue; }
      const intrinsic = Math.max(0, l.right === "CE" ? S - l.strike! : l.strike! - S);
      const Tn = yearsToExpiryAt(l.expiry, now), Te = Math.max(0, Tn - yearsToExpiryAt(near, now));
      exp += sg * ((Te > 0 && l.iv ? bsPrice({ S, K: l.strike!, T: Te, r: RISK_FREE_RATE, sigma: l.iv, right: l.right }) : intrinsic) - l.premium);
      if (!l.iv || l.iv <= 0) curOk = false;
      else cur += sg * ((forward ? modelPrice({ model: "black76", underlying: forward * (S / spot), K: l.strike!, T: Tn, r: RISK_FREE_RATE, sigma: l.iv, right: l.right }) : bsPrice({ S, K: l.strike!, T: Tn, r: RISK_FREE_RATE, sigma: l.iv, right: l.right })) - l.premium);
    }
    out.push({ s: r2(S)!, expiry: r2(exp * lot)!, now: curOk ? r2(cur * lot) : null });
  }
  return out;
}

export type OptionsStatus = "qualified" | "watch" | "not-qualified" | "insufficient";

export type Recommendation = {
  status: OptionsStatus; right: Right; unmet: string[]; supporting: string[]; contradicting: string[];
  /** The verdict in one line (with the underlying's futures positioning when known): never a bare "watch". */
  outcome: string;
  /** For a setup awaiting confirmation: each condition still to be met. */
  pending: string[];
  /** The underlying's near-futures price/OI positioning for the session (an inference). */
  positioning: { label: string; lean: string; text: string } | null;
  underlying: { price: number | null; entryTrigger: string | null; entryZone: { low: number; high: number } | null; invalidation: number | null; stop: number | null; t1: number | null; t2: number | null; t3: number | null };
  option: {
    id: string; strike: number; right: Right; side: "BUY"; expiry: string; daysToExpiry: number; lot: number | null; premium: number | null; bid: number | null; ask: number | null;
    entryPremium: { low: number; high: number } | null; premiumStop: number | null; t1: number | null; t2: number | null; trailing: string; timeExit: string;
  };
  quant: {
    maxRiskPerLot: number | null; lossAtStopPerLot: number | null; profitT1PerLot: number | null; profitT2PerLot: number | null; rewardRisk: number | null;
    breakevenAtExpiry: number | null; worthlessIf: string; intrinsic: number | null; extrinsic: number | null; preExpiryValue: number | null;
    costsPerLot: number | null; slippagePerLot: number | null; lots: number | null; capitalRequired: number | null;
  };
  disclosures: string[];
};

/** A/B/C fields for the selected long option, from the engine's buy plan; qualification adds the profile and feasibility. */
export function recommendation(a: ContractAnalysis, cand: Candidate, t: TechnicalBrief | null, atr: number | null): Recommendation {
  const b = a.buy, m = a.metrics, lot = a.lotSize, spot = a.spot;
  const want = a.right === "CE" ? "bullish" : "bearish";
  const sg = a.right === "CE" ? 1 : -1;
  const supporting: string[] = [], contradicting: string[] = [], unmet: string[] = [];
  for (const v of t?.votes ?? []) {
    if (!v.directional || !v.lean || v.lean === "neutral") continue;
    (v.lean === want ? supporting : contradicting).push(`${v.label}${v.tf ? ` (${v.tf})` : ""}: ${v.lean}`);
  }
  const q = t?.qualification ?? null;
  if (b.status === "INSUFFICIENT DATA") unmet.push(...b.reasons.map((x) => `Contract engine: ${x}`));
  else if (b.status !== "ENTER IF CONFIRMED" && b.status !== "WAIT FOR CONFIRMATION") unmet.push(`Contract engine: ${b.status}${b.reasons[0] ? ` — ${b.reasons[0]}` : ""}`);
  if (q && !(q.status === "qualified" && q.direction === want)) unmet.push(`Multi-timeframe: ${q.summary}`);
  if (cand.feasibility === "unlikely") unmet.push(`Target feasibility: the implied move (${cand.impliedMovePct}%) is well short of the move to breakeven (${cand.moveToBreakevenPct}%).`);
  const status: OptionsStatus = b.status === "INSUFFICIENT DATA" || !q ? "insufficient"
    : (q.status === "qualified" && q.direction !== want) || b.status === "AVOID" || b.status === "NO TRADE" ? "not-qualified"
      : (b.status === "ENTER IF CONFIRMED" || b.status === "WAIT FOR CONFIRMATION") && q.status === "qualified" && q.direction === want && cand.feasibility !== "unlikely" ? "qualified"
        : "watch";
  const pending: string[] = [];
  if (status === "watch") {
    if (b.underlyingConfirmation) pending.push(`Underlying trigger: ${b.underlyingConfirmation}.`);
    if (b.status !== "ENTER IF CONFIRMED" && b.status !== "WAIT FOR CONFIRMATION") pending.push(`Contract engine ${b.status}: ${b.reasons[0] ?? "plan not ready"}.`);
    if (q && !(q.status === "qualified" && q.direction === want)) pending.push(`Multi-timeframe to qualify ${want}: ${q.unmet[0] ?? q.summary}`);
    if (cand.feasibility === "unlikely") pending.push(`A larger implied move: ${cand.impliedMovePct}% implied vs ${cand.moveToBreakevenPct}% needed to break even.`);
  }
  const what = `${a.right === "CE" ? "Call" : "Put"} ${a.strike} ${a.expiry} (${want})`;
  const outcome = status === "qualified" ? `${what} qualified: contract engine and multi-timeframe evidence agree. Enter only on the trigger.`
    : status === "watch" ? `${what} setup, not yet confirmed. Waiting for: ${pending.map((x) => x.replace(/\.$/, "")).join("; ")}.`
      : status === "insufficient" ? `Insufficient data: ${unmet[0] ?? "the research could not run"}`
        : `No trade on ${what}: ${unmet[0] ?? "the evidence opposes it"}.`;
  const entry = b.entryPremium ? (b.entryPremium.low + b.entryPremium.high) / 2 : null;
  const lvl = (k: number) => (spot && atr ? r2(spot + sg * k * atr) : null);
  const half = m.spread !== null && lot ? r2((m.spread / 2) * lot * 2) : null; // half the spread on entry and on exit
  return {
    status, right: a.right, unmet, supporting, contradicting, outcome, pending, positioning: null,
    underlying: {
      price: spot, entryTrigger: b.underlyingConfirmation, entryZone: spot && atr ? { low: r2(Math.min(spot, spot + sg * 0.25 * atr))!, high: r2(Math.max(spot, spot + sg * 0.25 * atr))! } : null,
      invalidation: b.underlyingInvalidation, stop: b.underlyingInvalidation, t1: lvl(1.5), t2: lvl(2.5), t3: lvl(3.5),
    },
    option: {
      id: cand.id, strike: a.strike, right: a.right, side: "BUY", expiry: a.expiry, daysToExpiry: m.daysToExpiry, lot, premium: m.premium, bid: m.bid, ask: m.ask,
      entryPremium: b.entryPremium, premiumStop: b.stopPremium, t1: b.targetPremium, t2: b.additionalTargetPremium,
      trailing: "After premium T1, raise the premium stop to the entry; then trail it 30% below the highest premium since entry.", timeExit: b.timeExit,
    },
    quant: {
      maxRiskPerLot: entry !== null && lot ? r2(entry * lot) : null, lossAtStopPerLot: b.plannedRiskPerLot, profitT1PerLot: b.plannedRewardPerLot,
      profitT2PerLot: entry !== null && b.additionalTargetPremium !== null && lot ? r2((b.additionalTargetPremium - entry) * lot) : null,
      rewardRisk: b.plannedRiskPerLot && b.plannedRewardPerLot ? r2(b.plannedRewardPerLot / b.plannedRiskPerLot) : null,
      breakevenAtExpiry: entry !== null ? r2(a.right === "CE" ? a.strike + entry : a.strike - entry) : m.breakeven,
      worthlessIf: `Expires worthless if ${a.underlying} closes ${a.right === "CE" ? "at or below" : "at or above"} ${a.strike} on ${a.expiry}.`,
      intrinsic: m.intrinsic, extrinsic: m.extrinsic, preExpiryValue: m.mid,
      costsPerLot: b.costs && b.sizing?.lots ? r2(b.costs.total / b.sizing.lots) : null, slippagePerLot: half,
      lots: b.sizing?.lots ?? null, capitalRequired: entry !== null && lot && b.sizing?.lots ? r2(entry * lot * b.sizing.lots) : null,
    },
    disclosures: [...b.disclosures, "A stop-loss is not a guarantee against a larger loss.", "Premium levels after entry are theoretical (Black-Scholes at the underlying levels, same IV); live quotes will differ."],
  };
}

export type StrategyRow = {
  id: string; name: string; view: string; risk: string; netPremium: number | null; maxProfit: number | null; maxLoss: number | null; unlimitedProfit: boolean;
  rewardRisk: number | null; breakevens: number[]; netGreeks: Evaluation["netGreeks"]; worstSpreadPct: number | null; minOi: number | null; score: number | null;
  thetaNote: string; volNote: string; lots: number | null; payoff: PayoffPoint[]; legs: string[]; reasons: string[]; autonomous: boolean;
};

export type OptionsBrief = {
  underlying: string; kind: "index" | "stock"; name: string; horizon: OptionsHorizon; spot: number | null; chainSource: "broker" | "eod" | null; chainTime: string | null;
  regime: { direction: number | null; regime: string | null; atr: number | null; realisedVol: number | null; atmIv: number | null; ivVsHv: string; ivRank: null; ivRankNote: string };
  chain: { pcrOi: number | null; pcrVolume: number | null; maxPain: number | null; maxPainNote: string; callWalls: { strike: number; oi: number | null }[]; putWalls: { strike: number; oi: number | null }[]; skewPts: number | null; expectedMove: number | null; term: ReturnType<typeof termStructure> } | null;
  futures: { expiry: string; price: number; basisPct: number | null; positioning: string | null } | null;
  selectionRule: string;
  calls: Candidate[]; puts: Candidate[];
  selected: { right: Right; candidate: Candidate; why: string[] } | null;
  /** Why no contract was selected (direction too weak, or no candidate scored above zero), when none was. */
  noSelectionWhy: string[];
  recommendation: Recommendation | null;
  greeks: GreekRow[];
  scenarios: ScenarioRow[];
  payoff: PayoffPoint[];
  selling: { right: Right; strike: number; expiry: string; status: string; reasons: string[]; maxLoss: string; disclosures: string[] }[];
  strategies: StrategyRow[];
  strategyNote: string;
  /** `contract` is the selected contract's XChart link once the server resolves its contract-master token; null when unknown. */
  views: { underlying: string; futures: string; contract: string | null; contractNote: string | null; manual: string };
  verification: { blocking: string[]; warnings: string[] };
  provenance: Provenance[];
  generatedAt: string; durationMs: number;
};

const legText = (l: Evaluation["legs"][number]) => `${l.side} ${l.ratio > 1 ? `${l.ratio}× ` : ""}${l.right === "FUT" ? "FUT" : `${l.strike} ${l.right}`} ${l.expiry} @ ${r2(l.premium)}`;

/** Research the options of one underlying for a horizon. `actionable` false hides levels; blocked data never qualifies. */
/** `actionable` false hides levels; `personalized` false hides sizing (lots, capital, per-position Greeks), as `present.ts` does for the other agents. */
export async function optionsResearch(ctx: ResearchContext, horizon: OptionsHorizon, actionable: boolean, personalized = true): Promise<OptionsBrief | { error: string }> {
  const t0 = Date.now();
  const inst = await ctx.instrument();
  if (!inst || (inst.assetClass !== "equity" && inst.assetClass !== "index")) return { error: `${ctx.request.symbol} is not a known NSE stock or index.` };
  if (!inst.underlying) return { error: `${inst.symbol} has no NSE options (not in the F&O segment).` };
  const soft = <T>(p: Promise<T>): Promise<T | null> => p.catch(() => null);
  const [src, uctx, ana, reg, fut, fa] = await Promise.all([soft(ctx.chain()), ctx.underlyingContext(), soft(ctx.chainAnalytics()), soft(ctx.regime(inst.series)), soft(ctx.futures()), soft(ctx.futuresAnalysis())]);
  const near = src?.chain ?? null;
  const next = src ? src.eodChains.filter((x) => x.expiry > near!.expiry).sort((a, b) => (a.expiry < b.expiry ? -1 : 1))[0] ?? null : null;
  // The ranking records the next expiry's provenance, so Verification sees every chain priced here.
  const ranking = await soft(ctx.strategyRanking());
  // Every calculation values the chains at the research time, so IV, Greeks, scenarios and payoffs agree.
  const chains = [near, next].filter((x): x is ChainInput => x !== null).map((c) => ({ ...c, now: c.now ?? ctx.now }));
  const profile = await soft(profileResearch(ctx, horizon === "intraday" ? "intraday" : "swing", ctx.now));
  const rv = reg && !isInsufficient(reg) ? reg.metrics.realisedVol : null;
  const atmIv = near ? expectedMove(near).atmIv : null;
  const ivVsHv = atmIv !== null && rv !== null ? (atmIv * 100 > rv * 1.2 ? `ATM IV ${(atmIv * 100).toFixed(1)}% is rich against 20-day realised ${rv}%: buying pays up for volatility.` : atmIv * 100 < rv * 0.8 ? `ATM IV ${(atmIv * 100).toFixed(1)}% is cheap against 20-day realised ${rv}%.` : `ATM IV ${(atmIv * 100).toFixed(1)}% is in line with 20-day realised ${rv}%.`) : "IV or realised volatility unavailable.";

  const calls = candidates(chains, "CE", uctx), puts = candidates(chains, "PE", uctx);
  const dir = uctx.direction ?? 0;
  const right: Right | null = dir >= 0.3 ? "CE" : dir <= -0.3 ? "PE" : null;
  const sel = !near && !next ? { selected: null, why: ["No option chain for this underlying (no connected broker chain and no stored end-of-day chain)."] }
    : right ? selectContract(right === "CE" ? calls : puts, near?.expiry ?? null)
      : { selected: null, why: [`Underlying direction ${r2(dir) ?? "unknown"} is between -0.3 and +0.3 (${uctx.regime ?? "unknown regime"}): too weak for a call or a put, so no directional option is selected.`] };
  let recommendationOut: Recommendation | null = null, greeks: GreekRow[] = [], scenarios: ScenarioRow[] = [], payoff: PayoffPoint[] = [];
  if (sel.selected && right) {
    const chain = chains.find((c) => c.expiry === sel.selected!.expiry)!;
    const a = analyzeContract(chain, sel.selected.strike, right, uctx, { ...ctx.constraints, holdingDays: HOLD_DAYS[horizon], definedRiskOnly: true });
    if (a && chain.spot) {
      recommendationOut = recommendation(a, sel.selected, profile, uctx.atr);
      // Price at the chain's own valuation time, the time its IV was implied at.
      const vt = chain.now ?? ctx.now;
      const lot = a.lotSize ?? 0, qty = (a.buy.sizing?.quantity ?? 0) || lot;
      greeks = greekExposure(a.metrics, chain.spot, lot, qty, vt, chain.r ?? RISK_FREE_RATE);
      const entry = a.buy.entryPremium ? (a.buy.entryPremium.low + a.buy.entryPremium.high) / 2 : a.metrics.mid ?? 0;
      scenarios = scenarioGrid(a.metrics, chain.spot, lot, entry, vt, chain.r ?? RISK_FREE_RATE, chain.forward ?? null);
      payoff = payoffSeries([{ side: "BUY", right, strike: a.strike, expiry: a.expiry, ratio: 1, premium: entry, iv: a.metrics.iv }], chain.spot, lot, vt, 0.08, 41, chain.forward ?? null);
    }
  }

  // Single-leg selling is analysis only: the engine's sell plans for the ~0.25-delta call and put of the near expiry.
  const selling: OptionsBrief["selling"] = [];
  const nearV = chains[0] ?? null;
  if (nearV?.spot) for (const rt of ["CE", "PE"] as const) {
    const k = (rt === "CE" ? calls : puts).filter((c) => c.expiry === nearV.expiry && c.delta !== null).sort((x, y) => Math.abs(Math.abs(x.delta!) - 0.25) - Math.abs(Math.abs(y.delta!) - 0.25))[0];
    const a = k ? analyzeContract(nearV, k.strike, rt, uctx, { ...ctx.constraints, holdingDays: HOLD_DAYS[horizon], definedRiskOnly: true }) : null;
    if (a) selling.push({ right: rt, strike: a.strike, expiry: a.expiry, status: a.sell.status, reasons: a.sell.reasons, maxLoss: a.sell.maxTheoreticalLoss, disclosures: a.sell.disclosures });
  }

  const strategies: StrategyRow[] = (ranking?.ranked ?? []).map((e) => ({
    id: e.id, name: e.name, view: e.view, risk: e.risk, netPremium: e.netPremium, maxProfit: e.maxProfit, maxLoss: e.maxLoss, unlimitedProfit: e.unlimitedProfit,
    rewardRisk: e.rewardRisk, breakevens: e.breakevens, netGreeks: e.netGreeks, worstSpreadPct: e.worstSpreadPct, minOi: e.minOi, score: e.score,
    thetaNote: e.netGreeks ? (e.netGreeks.theta >= 0 ? "earns time decay" : "pays time decay") : "—",
    volNote: e.netGreeks ? (e.netGreeks.vega >= 0 ? "gains if IV rises" : "gains if IV falls") : "—",
    lots: personalized ? e.sizing?.lots ?? null : null,
    payoff: near?.spot ? payoffSeries(e.legs, near.spot, e.lotSize ?? 1, near.now ?? ctx.now, 0.08, 41, near.forward ?? null) : e.payoff.map((p) => ({ s: p.s, expiry: p.pnl, now: null })),
    // Legs are plan detail (strikes, sides, entry premiums): withheld with the levels, as present() removes `legs`.
    legs: actionable ? e.legs.map(legText) : [], reasons: actionable ? e.reasons : redactAll(e.reasons), autonomous: e.risk === "defined" && e.status === "OK",
  }));

  const verification = verify([], ctx.provenance());
  if (recommendationOut) {
    if (verification.blocking.length && (recommendationOut.status === "qualified" || recommendationOut.status === "watch")) {
      recommendationOut.status = "not-qualified";
      recommendationOut.unmet.unshift(`Verification blocks the data (${verification.blocking.length} issue${verification.blocking.length === 1 ? "" : "s"}).`);
      recommendationOut.outcome = `Not qualified: verification blocks the data (${verification.blocking.join("; ")}). Before that check: ${recommendationOut.outcome}`;
      recommendationOut.pending = [];
    }
    if (!actionable || verification.blocking.length) {
      recommendationOut.unmet = redactAll(recommendationOut.unmet);
      recommendationOut.pending = redactAll(recommendationOut.pending);
      recommendationOut.outcome = redactAll([recommendationOut.outcome])[0];
      recommendationOut.supporting = redactAll(recommendationOut.supporting);
      recommendationOut.contradicting = redactAll(recommendationOut.contradicting);
      const u = recommendationOut.underlying, o = recommendationOut.option, qn = recommendationOut.quant;
      Object.assign(u, { entryTrigger: null, entryZone: null, invalidation: null, stop: null, t1: null, t2: null, t3: null });
      Object.assign(o, { entryPremium: null, premiumStop: null, t1: null, t2: null, trailing: "withheld", timeExit: "withheld" });
      Object.assign(qn, { lossAtStopPerLot: null, profitT1PerLot: null, profitT2PerLot: null, lots: null, capitalRequired: null });
    }
    if (!personalized) {
      Object.assign(recommendationOut.quant, { lots: null, capitalRequired: null });
      greeks = greeks.map((g) => ({ ...g, perPosition: null }));
    }
  }
  if (!actionable || verification.blocking.length) for (const x of selling) x.reasons = redactAll(x.reasons);
  const fRows = fut && inst.underlying ? contractRows(inst.underlying, fut.value, fa?.spot ?? null, ctx.now.toISOString().slice(0, 10)) : [];
  // Lead the verdict with the underlying's futures positioning (long/short buildup, short covering, long unwinding).
  const fPos = fRows[0]?.positioning ?? null;
  if (recommendationOut && fPos) {
    recommendationOut.positioning = fPos;
    recommendationOut.outcome = `Underlying futures: ${fPos.label} (${fPos.text.replace(/: [a-z ]+\.$/, "")}). ${recommendationOut.outcome}`;
  }
  return {
    underlying: inst.underlying, kind: inst.assetClass === "index" ? "index" : "stock", name: inst.name, horizon, spot: near?.spot ?? null, chainSource: src?.source ?? null, chainTime: near?.provenance.exchangeTime ?? null,
    regime: { direction: uctx.direction, regime: uctx.regime, atr: r2(uctx.atr), realisedVol: rv, atmIv, ivVsHv, ivRank: null, ivRankNote: "IV rank and IV percentile need a stored implied-volatility history, which the platform does not keep yet." },
    chain: ana ? {
      pcrOi: ana.totals.pcrOi, pcrVolume: ana.totals.pcrVolume, maxPain: ana.maxPain.strike, maxPainNote: `${ana.maxPain.note} Shown as supplementary context only.`,
      callWalls: ana.concentration.calls.map((x) => ({ strike: x.strike, oi: x.oi })), putWalls: ana.concentration.puts.map((x) => ({ strike: x.strike, oi: x.oi })),
      skewPts: ana.skew.skewPts, expectedMove: ana.expectedMove.ivMove, term: termStructure(chains),
    } : null,
    futures: fa?.near ? { expiry: fa.near.expiry, price: fa.near.price, basisPct: fa.basisPct, positioning: fRows[0]?.positioning?.label ?? null } : null,
    selectionRule: SELECTION_RULE, calls: calls.slice(0, 8), puts: puts.slice(0, 8),
    selected: sel.selected && right ? { right, candidate: sel.selected, why: sel.why } : null,
    noSelectionWhy: sel.selected && right ? [] : sel.why,
    recommendation: recommendationOut, greeks, scenarios, payoff, selling, strategies,
    strategyNote: `Autonomous multi-leg research is limited to validated defined-risk structures (${ranking?.evaluated ?? 0} evaluated). Uncovered option selling is analysis only.`,
    views: {
      underlying: `/charts?symbol=${encodeURIComponent(inst.series)}`, futures: `/agent/xintelligence/futures?symbol=${encodeURIComponent(inst.underlying)}`,
      contract: null, contractNote: sel.selected ? "The contract chart needs the contract's token from the broker contract master." : null,
      manual: `/agent/contract?${new URLSearchParams(sel.selected ? { symbol: inst.underlying, expiry: sel.selected.expiry, strike: String(sel.selected.strike), right: sel.selected.right, side: "BUY" } : { symbol: inst.underlying })}`,
    },
    verification, provenance: ctx.provenance(), generatedAt: ctx.now.toISOString(), durationMs: Date.now() - t0,
  };
}
