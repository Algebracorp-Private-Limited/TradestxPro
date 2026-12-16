/**
 * XGamma Institutional (B.64). Original research views on modelled option exposure across expiries, and a check of
 * the user's own positions against it. It is built only from the existing engines: B.42/B.43 `greekExposure` and
 * `modelEvaluator` for the market side, and B.62 `contractGreeks` for positions. It adds no pricing model.
 *
 * 1. Term structure: per expiry and per Greek, the UNSIGNED call and put components C and P (each Greek keeps its
 *    own sign, so put delta is negative). Any sign scenario's total is s_call·C + s_put·P, so every scenario is shown
 *    side by side and the result says when the sign of a total depends on the assumption. Roll-off: the share of
 *    the absolute exposure that expires at each expiry, cumulatively.
 * 2. Strike aggregate: exposure by strike summed across the expiries, with each expiry's part.
 * 3. Positions: the user's own option positions (entered by the user; quantity in units of the underlying, which is
 *    lots × lot size). Their Greeks have a KNOWN sign, unlike the market figures, which are modelled from public OI
 *    under an assumed sign. Shown beside the market's modelled exposure, with the position's share of the observed
 *    OI of each contract and a spot profile of both.
 *
 * Nothing here is anyone's actual positioning. OI does not show who is long or short. The sign of an exposure is
 * not a direction: positive gamma is not bullish and negative gamma is not bearish.
 */
import type { Result } from "../contracts/provenance.ts";
import { ok, unavailable } from "../contracts/provenance.ts";
import { gammaExposurePerPct } from "../contracts/xgamma.ts";
import { daysToExpiryAt, yearsToExpiryAt } from "../../options/conventions.ts";
import { contractGreeks, type ContractGreeks } from "./chain.ts";
import { GREEK_KINDS, greekExposure, modelEvaluator, SIGN_SCENARIOS, signsOf, type GammaChain, type GexSign, type GreekKind } from "./exposure.ts";

export const XGAMMA_INST_VERSION = "xgamma-institutional-1";
export const MAX_EXPIRIES = 6;
export const MAX_POSITIONS = 50;
const KINDS = GREEK_KINDS.map((k) => k.id);
const finite = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

export type Components = { call: number; put: number };
export type ScenarioTotal = { id: string; label: string; total: number };
export type ExpiryRow = {
  expiry: string;
  days: number;
  spot: number;
  /** Unsigned call and put components by Greek; missing when that Greek is unavailable for the expiry. */
  components: Partial<Record<GreekKind, Components>>;
  coverage: number;
  contracts: number;
};
export type SignSensitivity = {
  kind: GreekKind;
  scenarios: ScenarioTotal[];
  /** Lowest and highest total over the signed scenarios. */
  range: [number, number];
  /** True when the signed scenarios disagree on the sign of the total. */
  signDependent: boolean;
};
export type TermStructure = {
  version: typeof XGAMMA_INST_VERSION;
  underlying: string;
  rows: ExpiryRow[];
  aggregate: Partial<Record<GreekKind, Components>>;
  sensitivity: SignSensitivity[];
  /** For the selected Greek: share of |C| + |P| expiring at each expiry, and cumulatively. */
  rollOff: { expiry: string; days: number; share: number; cumulative: number }[];
  skipped: { expiry: string; reason: string }[];
  notes: string[];
};

export const scenarioTotal = (c: Components, sign: GexSign) => { const s = signsOf(sign); return s.call * c.call + s.put * c.put; };
function sensitivity(kind: GreekKind, c: Components): SignSensitivity {
  const scenarios = SIGN_SCENARIOS.map((s) => ({ id: s.id, label: s.label, total: scenarioTotal(c, s.sign) }));
  const signed = scenarios.filter((s) => s.id !== "unsigned").map((s) => s.total);
  const tol = 1e-9 * (Math.abs(c.call) + Math.abs(c.put));
  return { kind, scenarios, range: [Math.min(...signed), Math.max(...signed)], signDependent: signed.some((v) => v > tol) && signed.some((v) => v < -tol) };
}

/** Modelled exposure across up to MAX_EXPIRIES expiries of one underlying. */
export function termStructure(chains: readonly GammaChain[], o: { rollOffKind?: GreekKind } = {}): Result<TermStructure> {
  const kindR = o.rollOffKind ?? "gamma";
  if (!chains.length) return unavailable(["option-chain"], "B.64", "No option chain was supplied.");
  const underlying = chains[0].underlying;
  if (chains.some((c) => c.underlying !== underlying)) return unavailable(["option-chain"], "B.64", "The chains are for different underlyings.");
  const seen = new Set<string>(), rows: ExpiryRow[] = [], skipped: TermStructure["skipped"] = [];
  for (const c of [...chains].sort((a, b) => a.expiry.localeCompare(b.expiry))) {
    if (seen.has(c.expiry)) continue;
    seen.add(c.expiry);
    if (rows.length >= MAX_EXPIRIES) { skipped.push({ expiry: c.expiry, reason: `Only the nearest ${MAX_EXPIRIES} expiries are used.` }); continue; }
    const components: ExpiryRow["components"] = {};
    let coverage = 0, contracts = 0, reason = "";
    for (const k of KINDS) {
      const e = greekExposure(c, k);
      if (e.status !== "ok") { reason ||= e.reason; continue; }
      components[k] = { call: e.value.callTotal, put: e.value.putTotal };
      if (k === "gamma" || !coverage) { coverage = e.value.coverage.share; contracts = e.value.coverage.contracts; }
    }
    if (!Object.keys(components).length) { skipped.push({ expiry: c.expiry, reason: reason || "No usable contracts." }); continue; }
    rows.push({ expiry: c.expiry, days: daysToExpiryAt(c.expiry, new Date(c.valuationTime * 1000)), spot: c.spot!, components, coverage, contracts });
  }
  if (!rows.length) return unavailable(["option-chain"], "B.64", skipped[0]?.reason ?? "No usable expiry.");
  const aggregate: TermStructure["aggregate"] = {};
  for (const k of KINDS) {
    const have = rows.filter((r) => r.components[k]);
    if (have.length) aggregate[k] = { call: have.reduce((s, r) => s + r.components[k]!.call, 0), put: have.reduce((s, r) => s + r.components[k]!.put, 0) };
  }
  const sens = KINDS.filter((k) => aggregate[k]).map((k) => sensitivity(k, aggregate[k]!));
  const abs = rows.map((r) => { const c = r.components[kindR]; return c ? Math.abs(c.call) + Math.abs(c.put) : 0; });
  const sum = abs.reduce((s, v) => s + v, 0);
  let cum = 0;
  const rollOff = rows.map((r, i) => { const share = sum ? abs[i] / sum : 0; cum += share; return { expiry: r.expiry, days: r.days, share, cumulative: cum }; });
  const spots = rows.map((r) => r.spot), spread = (Math.max(...spots) - Math.min(...spots)) / Math.min(...spots);
  const notes = [
    "Modelled from public open interest and implied volatility. OI does not show who is long or short; signed totals are scenarios under a stated assumption, not anyone's positions.",
    "The sign of an exposure is not a direction: positive gamma is not bullish and negative gamma is not bearish.",
    "Exposures of different expiries are added at their own time to expiry; near expiries carry most of the gamma and charm.",
  ];
  if (spread > 0.005) notes.push(`The expiries' spot prices differ by ${(spread * 100).toFixed(2)}%; they were not observed at the same moment.`);
  return ok({ version: XGAMMA_INST_VERSION, underlying, rows, aggregate, sensitivity: sens, rollOff, skipped, notes });
}

export type StrikeAggregate = { strike: number; total: number; byExpiry: Record<string, number> };
/** Exposure of one Greek by strike, summed across expiries under a sign assumption (default unsigned). */
export function strikeAggregate(chains: readonly GammaChain[], kind: GreekKind, sign: GexSign = { assumption: "unsigned" }): StrikeAggregate[] {
  const m = new Map<number, StrikeAggregate>();
  for (const c of chains.slice(0, MAX_EXPIRIES)) {
    const e = greekExposure(c, kind, sign);
    if (e.status !== "ok") continue;
    for (const x of e.value.result.byStrike) {
      if (!x.value) continue;
      const a = m.get(x.strike) ?? { strike: x.strike, total: 0, byExpiry: {} };
      a.total += x.value; a.byExpiry[c.expiry] = (a.byExpiry[c.expiry] ?? 0) + x.value;
      m.set(x.strike, a);
    }
  }
  return [...m.values()].sort((a, b) => a.strike - b.strike);
}

/* ---------------------------------------------------------------- positions */

/** A user-entered option position. `qty` is signed (long +, short −) in units of the underlying (lots × lot size). */
export type PositionLeg = { expiry: string; strike: number; right: "CE" | "PE"; qty: number };
export type PositionRow = PositionLeg & {
  /** Exposure of the position in the market's units, by Greek. Null when the contract has no IV or Greeks. */
  exposure: Record<GreekKind, number> | null;
  greeks: (ContractGreeks & { source: "broker" | "model" }) | null;
  /** |qty| ÷ the contract's observed OI. */
  oiShare: number | null;
  issue: string | null;
};
export type PositionReport = { rows: PositionRow[]; totals: Record<GreekKind, number>; priced: number; notes: string[] };

/** Exposure of one contract quantity in the B.42/B.43 rupee units. */
export function exposureOf(g: ContractGreeks, qty: number, S: number): Record<GreekKind, number> {
  return { gamma: gammaExposurePerPct(g.gamma, qty, 1, S), delta: g.delta * qty * S, vanna: g.vanna * qty * S, charm: g.charm * qty * S, vega: g.vega * qty };
}

export function checkPositions(x: unknown): { ok: true; list: PositionLeg[] } | { ok: false; error: string } {
  if (!Array.isArray(x)) return { ok: false, error: "expected a list of positions" };
  if (x.length > MAX_POSITIONS) return { ok: false, error: `at most ${MAX_POSITIONS} positions` };
  const list: PositionLeg[] = [];
  for (const [i, p] of x.entries()) {
    if (!p || typeof p !== "object") return { ok: false, error: `position ${i + 1} is not an object` };
    const keys = Object.keys(p).sort().join(",");
    if (keys !== "expiry,qty,right,strike") return { ok: false, error: `position ${i + 1} has unexpected fields` };
    const q = p as Record<string, unknown>;
    if (typeof q.expiry !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(q.expiry) || Number.isNaN(Date.parse(q.expiry))) return { ok: false, error: `position ${i + 1}: invalid expiry` };
    if (!finite(q.strike) || q.strike <= 0) return { ok: false, error: `position ${i + 1}: invalid strike` };
    if (q.right !== "CE" && q.right !== "PE") return { ok: false, error: `position ${i + 1}: right must be CE or PE` };
    if (!finite(q.qty) || !Number.isInteger(q.qty) || q.qty === 0 || Math.abs(q.qty) > 1e8) return { ok: false, error: `position ${i + 1}: quantity must be a non-zero whole number` };
    list.push({ expiry: q.expiry, strike: q.strike, right: q.right, qty: q.qty });
  }
  return { ok: true, list };
}

/** Greeks and exposure of the user's positions, priced on the matching chain at its spot and valuation time. */
export function positionExposure(legs: readonly PositionLeg[], chains: readonly GammaChain[]): PositionReport {
  const totals = Object.fromEntries(KINDS.map((k) => [k, 0])) as Record<GreekKind, number>;
  let priced = 0;
  const rows = legs.map((p): PositionRow => {
    const c = chains.find((x) => x.expiry === p.expiry);
    const none = (issue: string): PositionRow => ({ ...p, exposure: null, greeks: null, oiShare: null, issue });
    if (!c || !finite(c.spot)) return none("This expiry is not loaded.");
    const row = c.rows.find((r) => r.strike === p.strike), leg = row ? (p.right === "CE" ? row.ce : row.pe) : null;
    if (!leg) return none("This contract is not in the chain.");
    const T = yearsToExpiryAt(c.expiry, new Date(c.valuationTime * 1000));
    if (!(T > 0)) return none("This expiry has passed.");
    const g = contractGreeks({ iv: leg.iv, delta: leg.delta, gamma: leg.gamma, vega: leg.vega, greeksSource: leg.greeksSource ?? null }, p.strike, p.right, c.spot, T);
    const oiShare = finite(leg.oi) && leg.oi > 0 ? Math.abs(p.qty) / leg.oi : null;
    if (!g) return { ...p, exposure: null, greeks: null, oiShare, issue: "The contract has no IV and no broker Greeks." };
    const exposure = exposureOf(g, p.qty, c.spot);
    for (const k of KINDS) if (Number.isFinite(exposure[k])) totals[k] += exposure[k];
    priced++;
    return { ...p, exposure, greeks: g, oiShare, issue: null };
  });
  return {
    rows, totals, priced,
    notes: [
      "These are your own entered positions, so their sign is known. The market figures beside them are modelled from public OI under an assumed sign.",
      "Share of OI compares your quantity with the contract's observed open interest; it says nothing about who holds the rest.",
    ],
  };
}

export type ProfileRow = { spot: number; position: number; market: number | null };
/**
 * Exposure of the positions and of the modelled market at hypothetical spot prices (sticky strike: each contract's
 * IV and time held fixed), for one Greek. Positions without IV are left out and counted.
 */
export function profileComparison(legs: readonly PositionLeg[], chains: readonly GammaChain[], kind: GreekKind, o: { sign?: GexSign; rangePct?: number; steps?: number } = {}): Result<{ points: ProfileRow[]; excluded: number }> {
  const range = o.rangePct ?? 8, steps = Math.max(3, Math.round(o.steps ?? 33));
  const base = chains.find((c) => finite(c.spot));
  if (!base) return unavailable(["spot"], "B.64", "No chain has an underlying price.");
  const S0 = base.spot!;
  const priced: { K: number; right: "CE" | "PE"; iv: number; T: number; qty: number }[] = [];
  let excluded = 0;
  for (const p of legs) {
    const c = chains.find((x) => x.expiry === p.expiry), row = c?.rows.find((r) => r.strike === p.strike);
    const leg = row ? (p.right === "CE" ? row.ce : row.pe) : null;
    const T = c ? yearsToExpiryAt(c.expiry, new Date(c.valuationTime * 1000)) : 0;
    if (!leg || !finite(leg.iv) || leg.iv <= 0 || !(T > 0)) { excluded++; continue; }
    priced.push({ K: p.strike, right: p.right, iv: leg.iv, T, qty: p.qty });
  }
  const evs = chains.slice(0, MAX_EXPIRIES).map((c) => modelEvaluator(c, kind, o.sign)).flatMap((e) => (e.status === "ok" ? [e.value] : []));
  const points: ProfileRow[] = [];
  for (let k = 0; k < steps; k++) {
    const S = S0 * (1 - range / 100 + (2 * range / 100) * (k / (steps - 1)));
    let pos = 0;
    for (const l of priced) {
      const g = contractGreeks({ iv: l.iv }, l.K, l.right, S, l.T);
      if (g) pos += exposureOf(g, l.qty, S)[kind];
    }
    points.push({ spot: S, position: pos, market: evs.length ? evs.reduce((s, e) => s + e.at(S), 0) : null });
  }
  return ok({ points, excluded });
}
