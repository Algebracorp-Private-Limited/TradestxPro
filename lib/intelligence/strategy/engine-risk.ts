// Engine risk for one Strategy AI candidate (4.1A.4.6): position Greeks including the higher-order ones, with
// their units, and full-revaluation scenarios, from the Python quant engine.
//
// Additive and on demand: the ranking, payoff, net Greeks and score are the existing TypeScript results; this is
// loaded only when a user opens a strategy. When the engine is off, withdrawn, failing or slow the result says so.
// Conventions are the shared ones (lib/options/conventions.ts): same rate, same time to expiry, IV as decimals.
import type { CalcRouter } from "../../quant/router.ts";
import { daysToExpiryAt, RISK_FREE_RATE } from "../../options/conventions.ts";
import type { BuiltLeg } from "./evaluate.ts";

const GREEKS = ["delta", "gamma", "theta", "vega", "rho", "vanna", "volga", "charm", "speed", "zomma", "color", "veta", "ultima", "epsilon"] as const;
export type GreekName = (typeof GREEKS)[number];
export type Scenario = { spotShockPct: number; volShock: number; daysForward: number; pnl: number; taylorPnl: number };
export type EngineRisk =
  | {
      available: true; source: "python-quant-engine"; underlying: string; lotSize: number; lots: number;
      greeks: Record<GreekName, number>; cash: { deltaCash1Pct: number | null; gammaCash1Pct: number | null };
      scenarios: Scenario[]; worst: Scenario | null; best: Scenario | null;
      units: string; method: string; assumptions: { r: number; dayCount: string; expiry: string }; computedAt: string | null;
    }
  | { available: false; reason: string };

export const SPOT_SHOCKS = [-5, -2, 0, 2, 5];
export const VOL_SHOCKS = [-0.03, 0, 0.03];
export const DAYS_FORWARD = [0, 1, 3];

type Leg = Pick<BuiltLeg, "side" | "right" | "strike" | "expiry" | "ratio" | "iv">;

/** Positions in the engine's format. Returns the reason instead when a leg cannot be priced. */
export function toPositions(legs: Leg[], underlying: string, spot: number, lotSize: number, lots: number, now: Date, futuresPrice: number | null = null) {
  const out: { underlying: string; kind: "CE" | "PE" | "FUT"; strike?: number; days?: number; sigma?: number; spot: number; lots: number; lotSize: number; r: number; q: number; label: string }[] = [];
  for (const l of legs) {
    const sign = l.side === "BUY" ? 1 : -1;
    const days = daysToExpiryAt(l.expiry, now);
    if (!(days > 0)) return { reason: `the ${l.expiry} leg has expired` };
    if (l.right === "FUT") {
      out.push({ underlying, kind: "FUT", spot: futuresPrice ?? spot, lots: sign * l.ratio * lots, lotSize, r: RISK_FREE_RATE, q: 0, label: `FUT ${l.expiry}` });
      continue;
    }
    if (!(l.strike && l.strike > 0)) return { reason: "a leg has no strike" };
    if (!(l.iv && l.iv > 0)) return { reason: `no implied volatility for the ${l.strike} ${l.right}` };
    out.push({ underlying, kind: l.right, strike: l.strike, days, sigma: l.iv, spot, lots: sign * l.ratio * lots, lotSize, r: RISK_FREE_RATE, q: 0, label: `${l.side} ${l.strike} ${l.right} ${l.expiry}` });
  }
  return { positions: out };
}

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

export async function strategyEngineRisk(router: CalcRouter | null, args: { legs: Leg[]; underlying: string; spot: number; lotSize: number; lots?: number; futuresPrice?: number | null; now?: Date; budgetMs?: number }): Promise<EngineRisk> {
  if (!router || router.mode === "off") return { available: false, reason: "the quant engine is not enabled" };
  const lots = args.lots ?? 1, now = args.now ?? new Date();
  if (!(args.spot > 0) || !(args.lotSize > 0)) return { available: false, reason: "needs the spot price and lot size" };
  if (!args.legs.length || args.legs.length > 8) return { available: false, reason: "a strategy has 1 to 8 legs" };
  const p = toPositions(args.legs, args.underlying, args.spot, args.lotSize, lots, now, args.futuresPrice ?? null);
  if (!p.positions) return { available: false, reason: p.reason ?? "a leg cannot be priced" };
  const positions = p.positions;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<EngineRisk>((res) => (timer = setTimeout(() => res({ available: false, reason: "the quant engine did not answer in time" }), args.budgetMs ?? 4000)));
  const work = (async (): Promise<EngineRisk> => {
    const [g, s] = await Promise.all([
      router.engineOnly("options.positions", (c) => c.optionPositions({ positions })),
      router.engineOnly("options.scenarios", (c) => c.optionScenarios({ positions, spotShocksPct: SPOT_SHOCKS, volShocks: VOL_SHOCKS, daysForward: DAYS_FORWARD })),
    ]);
    if (!g.available) return g;
    if (!s.available) return s;
    const res = (g.value as { result?: Record<string, unknown> }).result ?? {};
    const by = (res.byUnderlying as Record<string, Record<string, unknown>> | undefined)?.[args.underlying];
    if (!by) return { available: false, reason: "the engine returned no Greeks for this underlying" };
    const greeks = Object.fromEntries(GREEKS.map((k) => [k, num(by[k]) ?? NaN])) as Record<GreekName, number>;
    if (GREEKS.some((k) => !Number.isFinite(greeks[k]))) return { available: false, reason: "the engine returned an incomplete set of Greeks" };
    const sr = (s.value as { result?: Record<string, unknown> }).result ?? {};
    const pick = (x: unknown): Scenario | null => {
      const o = x as Record<string, unknown> | null;
      const v = o && [num(o.spotShockPct), num(o.volShock), num(o.daysForward), num(o.pnl), num(o.taylorPnl)];
      return v && v.every((n) => n !== null) ? { spotShockPct: v[0]!, volShock: v[1]!, daysForward: v[2]!, pnl: v[3]!, taylorPnl: v[4]! } : null;
    };
    const scenarios = ((sr.scenarios as unknown[]) ?? []).map(pick).filter((x): x is Scenario => x !== null);
    if (!scenarios.length) return { available: false, reason: "the engine returned no scenarios" };
    const units = res.units as Record<string, string> | undefined;
    return {
      available: true, source: "python-quant-engine", underlying: args.underlying, lotSize: args.lotSize, lots,
      greeks, cash: { deltaCash1Pct: num(by.deltaCash1Pct), gammaCash1Pct: num(by.gammaCash1Pct) },
      scenarios, worst: pick(sr.worst), best: pick(sr.best),
      units: `Greeks for the whole position (${lots} × the strategy's lot ratio). ${units?.perUnit ?? ""}`.trim(),
      method: String(sr.method ?? "Full revaluation with the pricing model."),
      assumptions: { r: RISK_FREE_RATE, dayCount: "calendar days to 15:30 IST / 365", expiry: args.legs.map((l) => l.expiry).sort()[0] },
      computedAt: g.computedAt ?? null,
    };
  })();
  try {
    return await Promise.race([work.catch((e): EngineRisk => ({ available: false, reason: `engine error: ${e instanceof Error ? e.message : String(e)}` })), late]);
  } finally {
    clearTimeout(timer);
  }
}
