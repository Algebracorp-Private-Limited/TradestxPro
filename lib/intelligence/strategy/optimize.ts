/**
 * Strategy optimisation: a bounded search over strike placement, width and expiry for one registry
 * strategy, keeping its structure (sides, rights, ratios, relative leg spacing). Each candidate is
 * evaluated by the same engine as Strategy AI and checked by the independent validator; candidates
 * that fail validation or the user's constraints are counted, not shown.
 *
 *   anchor shift  a ∈ [−maxShift, +maxShift] strikes (moves every option leg together)
 *   width scale   k ∈ 1…maxScale (multiplies the spacing between legs, in units of the base width)
 *   expiry        the near leg on each of the first `expiries` unexpired expiries (calendar legs keep
 *                 "next" = the following expiry)
 * The search is exhaustive inside these bounds (≤ 11 × 6 × 3 = 198 candidates by default).
 */
import type { UnderlyingContext } from "../options/contract.ts";
import type { ChainInput } from "../options/contract.ts";
import { validateStrategyEvaluation } from "../validation/plans.ts";
import { evaluateStrategy, type Evaluation } from "./evaluate.ts";
import { riskOf, type LegSpec, type StrategyDef } from "./registry.ts";

export type Objective =
  | "score" | "rewardRisk" | "lowestMaxLoss" | "breakevenReach" | "credit"
  | "lowestCapital" | "targetDelta" | "targetVega" | "targetTheta" | "lowestVegaExposure";
type Bound = { min?: number | null; max?: number | null };
/**
 * Net Greeks are per lot of the base ratio (delta in underlying units, theta ₹/day, vega ₹ per vol point), as
 * Evaluation.netGreeks reports them. Capital per lot = costs + the larger of the net debit and the maximum loss
 * (both before costs): exchange margin is not computed, so it is a floor, never a verified margin figure.
 * A Greek bound or Greek objective needs that Greek on every option leg, and a spread limit needs a two-sided
 * quote on every option leg: an unknown value is never treated as zero or as within the limit.
 */
export type OptimizeConstraints = {
  maxLossPerLot?: number | null; minRewardRisk?: number | null; definedRiskOnly?: boolean; maxBreakevenVsMove?: number | null;
  netDelta?: Bound; netGamma?: Bound; netTheta?: Bound; netVega?: Bound;
  maxSpreadPct?: number | null; minOi?: number | null; maxCapitalPerLot?: number | null; maxDebitPerLot?: number | null; minCreditPerLot?: number | null;
};
export type Candidate = { anchor: number; scale: number; expiry: string; evaluation: Evaluation; objectiveValue: number };

const gcd = (a: number, b: number): number => (b === 0 ? a : gcd(b, a % b));

/** Builds the variant definition (not registered: it exists only for this evaluation). */
export function variant(def: StrategyDef, anchor: number, scale: number): StrategyDef {
  const offs = def.legs.filter((l) => l.right !== "FUT").map((l) => Math.abs(l.offset)).filter((o) => o > 0);
  const base = offs.length ? offs.reduce(gcd) : 1;
  // Offsets are whole multiples of the base width (the gcd), so scaled offsets stay on the strike ladder.
  const legs2: LegSpec[] = def.legs.map((l) => (l.right === "FUT" ? l : { ...l, offset: anchor + (l.offset / base) * scale }));
  return {
    ...def, id: `${def.id}~a${anchor}~k${scale}`, name: `${def.name} (shift ${anchor >= 0 ? "+" : ""}${anchor}, ×${scale})`, legs: legs2,
    risk: riskOf(legs2), multiExpiry: def.multiExpiry, usesFutures: def.usesFutures, legCount: def.legCount, classification: def.classification,
  };
}

/** Capital per lot: costs + max(net debit, maximum loss), as maxLoss is before costs. Null when the loss is unlimited. */
export function capitalPerLot(e: Evaluation): number | null {
  if (e.maxLoss === null || e.unlimitedLoss || e.netPremium === null) return null;
  return (e.costs?.total ?? 0) + Math.max(e.netPremium, -e.maxLoss);
}

type GreekKey = "delta" | "gamma" | "theta" | "vega";
/** True when every option leg carries this Greek (futures carry fixed Greeks). */
const greekKnown = (e: Evaluation, k: GreekKey) => e.netGreeks !== null && e.legs.every((l) => l.right === "FUT" || (l[k] !== null && Number.isFinite(l[k])));
/** True when every option leg has a two-sided quote (a spread). */
const spreadsKnown = (e: Evaluation) => e.legs.every((l) => l.right === "FUT" || l.spreadPct !== null);

const outside = (v: number | null | undefined, b: Bound | undefined, known = true) =>
  b !== undefined && (!known || v === null || v === undefined || (b.min != null && v < b.min) || (b.max != null && v > b.max));

/** True when the evaluation breaks one of the Greek, liquidity or capital constraints. */
export function breaksConstraints(e: Evaluation, c: OptimizeConstraints): boolean {
  const g = e.netGreeks;
  if (
    outside(g?.delta, c.netDelta, greekKnown(e, "delta")) || outside(g?.gamma, c.netGamma, greekKnown(e, "gamma")) ||
    outside(g?.theta, c.netTheta, greekKnown(e, "theta")) || outside(g?.vega, c.netVega, greekKnown(e, "vega"))
  ) return true;
  if (c.maxSpreadPct != null && (!spreadsKnown(e) || e.worstSpreadPct === null || e.worstSpreadPct > c.maxSpreadPct)) return true;
  if (c.minOi != null && (e.minOi === null || e.minOi < c.minOi)) return true;
  const cap = capitalPerLot(e);
  if (c.maxCapitalPerLot != null && (cap === null || cap > c.maxCapitalPerLot)) return true;
  if (c.maxDebitPerLot != null && (e.netPremium === null || e.netPremium > c.maxDebitPerLot)) return true;
  if (c.minCreditPerLot != null && (e.netPremium === null || -e.netPremium < c.minCreditPerLot)) return true;
  return false;
}

export function objectiveValue(e: Evaluation, o: Objective, target: number | null): number | null {
  const g = e.netGreeks;
  const need: GreekKey | null = o === "targetDelta" ? "delta" : o === "targetVega" || o === "lowestVegaExposure" ? "vega" : o === "targetTheta" ? "theta" : null;
  if (need !== null && !greekKnown(e, need)) return null; // unknown exposure is not zero exposure
  switch (o) {
    case "lowestCapital": { const c = capitalPerLot(e); return c === null ? null : -c; }
    case "targetDelta": return g && target !== null ? -Math.abs(g.delta - target) : null;
    case "targetVega": return g && target !== null ? -Math.abs(g.vega - target) : null;
    case "targetTheta": return g && target !== null ? -Math.abs(g.theta - target) : null;
    case "lowestVegaExposure": return g ? -Math.abs(g.vega) : null;
    case "score": return e.score;
    case "rewardRisk": return e.rewardRisk;
    case "lowestMaxLoss": return e.maxLoss === null ? null : e.maxLoss; // less negative is better
    case "breakevenReach": return e.breakevenVsExpectedMove === null ? null : -e.breakevenVsExpectedMove * (e.view === "Volatile" ? 1 : -1);
    case "credit": return e.netPremium === null ? null : -e.netPremium;
  }
}

export function optimizeStrategy(
  def: StrategyDef,
  chains: ChainInput[],
  futures: { price: number; expiry: string } | null,
  ctx: UnderlyingContext,
  limits: { maxRiskPerTrade: number; capital: number },
  opts: { objective?: Objective; target?: number | null; constraints?: OptimizeConstraints; maxShift?: number; maxScale?: number; expiries?: number; top?: number; today?: string } = {},
) {
  const objective = opts.objective ?? "score";
  const target = opts.target ?? null;
  if (objective.startsWith("target") && target === null) throw new Error(`${objective} needs a target value`);
  const c = opts.constraints ?? {};
  const today = opts.today ?? new Date().toISOString().slice(0, 10);
  const sorted = chains.filter((x) => x.expiry > today).sort((a, b) => (a.expiry < b.expiry ? -1 : 1));
  const nearList = sorted.slice(0, Math.max(1, Math.min(4, opts.expiries ?? 3)));
  const hasOffsets = def.legs.some((l) => l.right !== "FUT" && l.offset !== 0);
  const maxShift = Math.min(8, opts.maxShift ?? 5), maxScale = hasOffsets ? Math.min(8, opts.maxScale ?? 6) : 1;
  const kept: Candidate[] = [];
  const rejected = { insufficientData: 0, validation: 0, constraints: 0 };
  let evaluated = 0;
  for (const near of nearList) {
    const next = sorted[sorted.indexOf(near) + 1] ?? null;
    if (def.multiExpiry && !next) continue;
    for (let a = -maxShift; a <= maxShift; a++) for (let k = 1; k <= maxScale; k++) {
      const v = variant(def, a, k);
      const inp = { near, next, futures: futures && futures.expiry >= near.expiry ? futures : null };
      const e = evaluateStrategy(v, inp, ctx, limits, near.provenance);
      evaluated++;
      if (e.status !== "OK") { rejected.insufficientData++; continue; }
      if (!validateStrategyEvaluation(e, inp, { definedRiskOnly: c.definedRiskOnly }).ok) { rejected.validation++; continue; }
      const ml = e.maxLoss === null ? Infinity : -e.maxLoss;
      if ((c.definedRiskOnly && (e.risk === "undefined" || e.unlimitedLoss)) || (c.maxLossPerLot && ml > c.maxLossPerLot) || (c.minRewardRisk && (e.rewardRisk ?? 0) < c.minRewardRisk) || (c.maxBreakevenVsMove && e.breakevenVsExpectedMove !== null && e.breakevenVsExpectedMove > c.maxBreakevenVsMove) || breaksConstraints(e, c)) {
        rejected.constraints++;
        continue;
      }
      const ov = objectiveValue(e, objective, target);
      if (ov === null) { rejected.constraints++; continue; }
      kept.push({ anchor: a, scale: k, expiry: near.expiry, evaluation: e, objectiveValue: ov });
    }
  }
  // Ties (common for Greek targets) go to the smaller maximum loss, then the higher score.
  kept.sort((x, y) => y.objectiveValue - x.objectiveValue || (y.evaluation.maxLoss ?? -Infinity) - (x.evaluation.maxLoss ?? -Infinity) || (y.evaluation.score ?? 0) - (x.evaluation.score ?? 0));
  // Distinct leg sets only (different parameters can land on identical strikes at the ladder's edge).
  const seen = new Set<string>();
  const unique = kept.filter((k) => {
    const key = `${k.expiry}|${k.evaluation.legs.map((l) => `${l.side}${l.right}${l.strike}x${l.ratio}${l.expiry}`).join(",")}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  return {
    strategy: { id: def.id, name: def.name, family: def.family }, objective, target, evaluated, eligible: unique.length, rejected,
    searchSpace: { anchors: 2 * maxShift + 1, scales: maxScale, expiries: nearList.map((x) => x.expiry) },
    best: unique.slice(0, Math.min(25, opts.top ?? 10)),
    note: "Exhaustive search inside the stated bounds. Every candidate is priced from the chain, evaluated by the strategy engine and checked by the independent validator. Scores rank; they are not probabilities.",
  };
}
