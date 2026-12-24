/**
 * XI.17 XRisk engine (pure). Evaluates a proposed trade against the owner's configured risk budget and the current
 * portfolio, at position, strategy and portfolio level. Sizing reuses `sizePosition`; nothing here places an order.
 *
 * Two losses are always distinguished: the estimated loss at the proposed stop (a planned exit, not a guaranteed fill)
 * and the maximum theoretical loss of the instrument (a gap can jump the stop; short options and futures are
 * unbounded). A check whose input is missing is "unavailable", never assumed to pass.
 */
import { sizePosition } from "../risk/sizing.ts";
import type { Bar } from "../market-data/data.ts";

export type RiskConfig = {
  capital: number; maxRiskPerTrade: number; maxCapitalPerTrade: number;
  dailyLossLimit: number; weeklyLossLimit: number; maxPortfolioExposurePct: number; maxLeverage: number;
  maxPositions: number; maxCorrelation: number; maxCorrelatedPositions: number; maxConcentrationPct: number;
  minLiquidity: number; maxSpreadPct: number; maxGapLossPerTrade: number;
};
export const DEFAULT_RISK: RiskConfig = {
  capital: 500_000, maxRiskPerTrade: 5_000, maxCapitalPerTrade: 100_000, dailyLossLimit: 10_000, weeklyLossLimit: 25_000,
  maxPortfolioExposurePct: 100, maxLeverage: 1, maxPositions: 10, maxCorrelation: 0.7, maxCorrelatedPositions: 2,
  maxConcentrationPct: 40, minLiquidity: 5e7, maxSpreadPct: 0.5, maxGapLossPerTrade: 15_000,
};

export type InstrumentKind = "equity" | "future" | "option-long" | "option-short" | "crypto-perp";
export type ProposedLeg = { side: "BUY" | "SELL"; kind: InstrumentKind; price: number; units: number; maxLossPerUnit: number | null };
export type Proposed = {
  instrument: string; kind: InstrumentKind; side: "LONG" | "SHORT"; entry: number; stop: number; targets: number[];
  lotSize: number | null; marginPerLot: { value: number; verified: boolean } | null; multiplier?: number;
  spreadPct: number | null; medianTurnover: number | null; worstGapPct: number | null; slippagePct: number;
  sector: string | null; events: string[]; legs?: ProposedLeg[];
};
export type Holding = { instrument: string; notional: number; riskAtStop: number | null; sector: string | null };
export type PortfolioState = { holdings: Holding[]; realisedToday: number | null; realisedWeek: number | null; correlations: Record<string, number | null> };

export type CheckStatus = "pass" | "warn" | "fail" | "unavailable";
export type Check = { id: string; level: "position" | "strategy" | "portfolio"; label: string; status: CheckStatus; value: string; limit: string; detail: string };

const inr = (v: number) => `₹${Math.round(v).toLocaleString("en-IN")}`;
const r2 = (v: number) => Math.round(v * 100) / 100;

export type XRiskResult = {
  sizing: ReturnType<typeof sizePosition>; units: number; notional: number; capitalRequired: number;
  lossAtStop: number; lossAtStopWithSlippage: number; gapLoss: number | null; maxTheoreticalLoss: number | "unbounded";
  rewardAtTargets: number[];
  /** The smallest tradable size (one lot, or one unit) for reference when the budget allows none. */
  minimumSize: { units: number; notional: number; lossAtStop: number; gapLoss: number | null };
  checks: Check[]; verdict: "approved" | "reduce" | "blocked"; reasons: string[];
  portfolioAfter: { positions: number; exposure: number; exposurePct: number; sectorPct: number | null; correlated: string[] };
  note: string;
};

export function xrisk(p: Proposed, c: RiskConfig, pf: PortfolioState): XRiskResult {
  const checks: Check[] = [];
  const add = (x: Check) => checks.push(x);
  const mult = p.multiplier ?? 1;
  const marginPerUnit = p.marginPerLot && p.lotSize ? p.marginPerLot.value / p.lotSize : null;
  const sizing = sizePosition(p.entry, p.stop, { capital: c.capital, maxRiskPerTrade: c.maxRiskPerTrade, maxCapitalPerTrade: c.maxCapitalPerTrade }, p.lotSize, marginPerUnit);
  const units = sizing.quantity;
  const notional = units * p.entry * mult;
  const capitalRequired = sizing.capitalUsed;
  const riskPerUnit = Math.abs(p.entry - p.stop) * mult;
  const lossAtStop = r2(units * riskPerUnit);
  const lossAtStopWithSlippage = r2(units * (riskPerUnit + p.entry * mult * (p.slippagePct / 100)));
  const gapLoss = p.worstGapPct === null ? null : r2(Math.max(lossAtStopWithSlippage, notional * (p.worstGapPct / 100) + lossAtStop));
  const maxTheoreticalLoss: number | "unbounded" = p.legs?.length
    ? (p.legs.some((l) => l.maxLossPerUnit === null) ? "unbounded" : r2(p.legs.reduce((a, l) => a + (l.maxLossPerUnit ?? 0) * l.units, 0)))
    : p.kind === "option-long" ? r2(units * p.entry * mult)
    : p.kind === "option-short" || p.side === "SHORT" ? "unbounded"
    : r2(notional); // a long cash or futures position can lose its full value
  const rewardAtTargets = p.targets.map((t) => r2(units * Math.abs(t - p.entry) * mult));
  const minUnits = p.lotSize && p.lotSize > 0 ? p.lotSize : 1;
  const minNotional = minUnits * p.entry * mult, minLoss = minUnits * riskPerUnit;
  const minimumSize = { units: minUnits, notional: r2(minNotional), lossAtStop: r2(minLoss), gapLoss: p.worstGapPct === null ? null : r2(Math.max(minLoss, minNotional * (p.worstGapPct / 100) + minLoss)) };

  // ----- position level
  add({ id: "size", level: "position", label: "Position size", status: units > 0 ? "pass" : "fail", value: `${units} units${sizing.lots !== null ? ` (${sizing.lots} lots)` : ""}`, limit: `risk ${inr(c.maxRiskPerTrade)}, capital ${inr(c.maxCapitalPerTrade)}`, detail: units > 0 ? `Limited by ${sizing.limitedBy}.` : sizing.reasons.join("; ") });
  add({ id: "risk-per-trade", level: "position", label: "Maximum risk per trade", status: lossAtStopWithSlippage <= c.maxRiskPerTrade * 1.05 ? "pass" : "warn", value: inr(lossAtStopWithSlippage), limit: inr(c.maxRiskPerTrade), detail: `Loss at the stop ${inr(lossAtStop)}; with ${p.slippagePct}% slippage ${inr(lossAtStopWithSlippage)}.` });
  add({ id: "gap", level: "position", label: "Potential gap loss", status: gapLoss === null ? "unavailable" : gapLoss <= c.maxGapLossPerTrade ? "pass" : "warn", value: gapLoss === null ? "—" : inr(gapLoss), limit: inr(c.maxGapLossPerTrade), detail: gapLoss === null ? "No gap history." : `Worst historical gap ${p.worstGapPct}% applied beyond the stop.` });
  add({ id: "max-loss", level: "position", label: "Maximum theoretical loss", status: maxTheoreticalLoss === "unbounded" ? "warn" : "pass", value: maxTheoreticalLoss === "unbounded" ? "unbounded" : inr(maxTheoreticalLoss), limit: "—", detail: maxTheoreticalLoss === "unbounded" ? "Short options and short positions can lose more than any stop implies." : "Distinct from the loss at the stop: the stop is not a guaranteed fill." });
  add({ id: "liquidity", level: "position", label: "Market liquidity", status: p.medianTurnover === null ? "unavailable" : p.medianTurnover >= c.minLiquidity ? "pass" : "fail", value: p.medianTurnover === null ? "—" : inr(p.medianTurnover), limit: `≥ ${inr(c.minLiquidity)} median daily value`, detail: "Median traded value." });
  add({ id: "spread", level: "position", label: "Bid-ask spread", status: p.spreadPct === null ? "unavailable" : p.spreadPct <= c.maxSpreadPct ? "pass" : "fail", value: p.spreadPct === null ? "—" : `${p.spreadPct}%`, limit: `≤ ${c.maxSpreadPct}%`, detail: p.spreadPct === null ? "No live quote." : "Top-of-book spread." });
  add({ id: "margin", level: "position", label: "Margin availability", status: !p.marginPerLot ? (p.kind === "equity" ? "pass" : "unavailable") : !p.marginPerLot.verified ? "warn" : capitalRequired <= c.maxCapitalPerTrade ? "pass" : "fail", value: p.marginPerLot ? `${inr(p.marginPerLot.value)} per lot${p.marginPerLot.verified ? "" : " (unverified)"}` : p.kind === "equity" ? "cash" : "—", limit: inr(c.maxCapitalPerTrade), detail: p.marginPerLot?.verified ? "Verified contract margin." : "Margin must be verified before trading." });
  add({ id: "leverage", level: "position", label: "Leverage", status: capitalRequired > 0 ? (notional / capitalRequired <= c.maxLeverage + 1e-9 ? "pass" : "fail") : "unavailable", value: capitalRequired > 0 ? `${r2(notional / capitalRequired)}×` : "—", limit: `≤ ${c.maxLeverage}×`, detail: "Notional over capital committed." });
  add({ id: "events", level: "position", label: "Event risk", status: p.events.length ? "warn" : "pass", value: p.events.length ? p.events.join("; ") : "none known", limit: "—", detail: "Scheduled events can gap prices through stops." });

  // ----- strategy level (multi-leg)
  if (p.legs?.length) {
    const short = p.legs.filter((l) => l.side === "SELL" && l.maxLossPerUnit === null);
    add({ id: "legs", level: "strategy", label: "Strategy risk (all legs)", status: short.length ? "fail" : "pass", value: maxTheoreticalLoss === "unbounded" ? "unbounded" : inr(maxTheoreticalLoss), limit: "defined risk", detail: short.length ? `${short.length} leg(s) without a defined maximum loss.` : "Every leg's maximum loss is defined." });
  }

  // ----- portfolio level
  const exposure = pf.holdings.reduce((a, h) => a + h.notional, 0) + notional;
  const exposurePct = r2((exposure / c.capital) * 100);
  const positions = pf.holdings.length + (units > 0 ? 1 : 0);
  const sectorExp = p.sector ? pf.holdings.filter((h) => h.sector === p.sector).reduce((a, h) => a + h.notional, 0) + notional : null;
  const sectorPct = sectorExp === null || exposure <= 0 ? null : r2((sectorExp / exposure) * 100);
  const correlated = Object.entries(pf.correlations).filter(([, v]) => v !== null && v >= c.maxCorrelation).map(([k]) => k);
  add({ id: "allocation", level: "portfolio", label: "Capital allocation", status: capitalRequired <= c.maxCapitalPerTrade ? "pass" : "fail", value: inr(capitalRequired), limit: inr(c.maxCapitalPerTrade), detail: `${r2((capitalRequired / c.capital) * 100)}% of capital.` });
  add({ id: "exposure", level: "portfolio", label: "Portfolio exposure", status: exposurePct <= c.maxPortfolioExposurePct ? "pass" : "fail", value: `${exposurePct}%`, limit: `≤ ${c.maxPortfolioExposurePct}%`, detail: `${inr(exposure)} gross after this trade.` });
  add({ id: "positions", level: "portfolio", label: "Maximum number of positions", status: positions <= c.maxPositions ? "pass" : "fail", value: String(positions), limit: `≤ ${c.maxPositions}`, detail: "Open positions after this trade." });
  add({ id: "concentration", level: "portfolio", label: "Exposure concentration", status: sectorPct === null ? "unavailable" : sectorPct <= c.maxConcentrationPct || pf.holdings.length === 0 ? "pass" : "warn", value: sectorPct === null ? "—" : `${sectorPct}% in ${p.sector}`, limit: `≤ ${c.maxConcentrationPct}%`, detail: "Share of gross exposure in the trade's sector." });
  add({ id: "correlation", level: "portfolio", label: "Correlated positions", status: !pf.holdings.length ? "pass" : Object.keys(pf.correlations).length === 0 ? "unavailable" : correlated.length <= c.maxCorrelatedPositions ? (correlated.length ? "warn" : "pass") : "fail", value: correlated.length ? correlated.join(", ") : "none", limit: `≤ ${c.maxCorrelatedPositions} holdings with ρ ≥ ${c.maxCorrelation}`, detail: "60-session return correlation with current holdings (not a permanent relationship)." });
  add({ id: "daily-loss", level: "portfolio", label: "Daily loss limit", status: pf.realisedToday === null ? "unavailable" : -pf.realisedToday + lossAtStop <= c.dailyLossLimit ? "pass" : "fail", value: pf.realisedToday === null ? "—" : `${inr(pf.realisedToday)} realised + ${inr(lossAtStop)} at risk`, limit: inr(c.dailyLossLimit), detail: "Realised P&L today plus this trade's loss at the stop." });
  add({ id: "weekly-loss", level: "portfolio", label: "Weekly loss limit", status: pf.realisedWeek === null ? "unavailable" : -pf.realisedWeek + lossAtStop <= c.weeklyLossLimit ? "pass" : "fail", value: pf.realisedWeek === null ? "—" : `${inr(pf.realisedWeek)} realised + ${inr(lossAtStop)} at risk`, limit: inr(c.weeklyLossLimit), detail: "Realised P&L this week plus this trade's loss at the stop." });

  const fails = checks.filter((x) => x.status === "fail"), warns = checks.filter((x) => x.status === "warn");
  const hard = new Set(["size", "daily-loss", "weekly-loss", "positions", "liquidity", "spread", "legs", "leverage", "margin", "exposure", "allocation"]);
  const verdict: XRiskResult["verdict"] = fails.some((f) => hard.has(f.id)) ? "blocked" : fails.length || warns.some((w) => ["risk-per-trade", "gap", "concentration", "correlation"].includes(w.id)) ? "reduce" : "approved";
  return {
    sizing, units, notional: r2(notional), capitalRequired, lossAtStop, lossAtStopWithSlippage, gapLoss, maxTheoreticalLoss, rewardAtTargets, minimumSize, checks, verdict,
    reasons: [...fails.map((f) => `${f.label}: ${f.detail || f.value}`), ...warns.map((w) => `${w.label}: ${w.value}`)],
    portfolioAfter: { positions, exposure: r2(exposure), exposurePct, sectorPct, correlated },
    note: "XRisk sizes and checks a research plan; it places no order. A stop is a planned exit, not a guaranteed fill.",
  };
}

const LIMITS: Record<keyof RiskConfig, [number, number]> = {
  capital: [1_000, 1e10], maxRiskPerTrade: [1, 1e9], maxCapitalPerTrade: [100, 1e10], dailyLossLimit: [1, 1e9], weeklyLossLimit: [1, 1e9],
  maxPortfolioExposurePct: [1, 1000], maxLeverage: [1, 20], maxPositions: [1, 100], maxCorrelation: [0.1, 1], maxCorrelatedPositions: [0, 50],
  maxConcentrationPct: [1, 100], minLiquidity: [0, 1e12], maxSpreadPct: [0.01, 50], maxGapLossPerTrade: [1, 1e9],
};
/** Clamp every field; per-trade amounts cannot exceed capital. Unknown fields are dropped. */
export function sanitizeRiskConfig(input: unknown): RiskConfig {
  const o = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const out = { ...DEFAULT_RISK };
  for (const k of Object.keys(LIMITS) as (keyof RiskConfig)[]) {
    const v = typeof o[k] === "string" && o[k] !== "" ? Number(o[k]) : o[k];
    if (typeof v === "number" && Number.isFinite(v)) out[k] = Math.min(LIMITS[k][1], Math.max(LIMITS[k][0], v));
  }
  out.maxPositions = Math.round(out.maxPositions); out.maxCorrelatedPositions = Math.round(out.maxCorrelatedPositions);
  for (const k of ["maxRiskPerTrade", "maxCapitalPerTrade", "maxGapLossPerTrade"] as const) out[k] = Math.min(out[k], out.capital);
  return out;
}

/** 60-session correlation of daily returns; null with fewer than 40 common sessions. */
export function correlation(a: readonly Bar[], b: readonly Bar[], n = 60): number | null {
  const ra = new Map<number, number>();
  for (let i = 1; i < a.length; i++) ra.set(Math.floor(a[i].t / 86400), a[i].c / a[i - 1].c - 1);
  const pairs: [number, number][] = [];
  for (let i = 1; i < b.length; i++) { const x = ra.get(Math.floor(b[i].t / 86400)); if (x !== undefined) pairs.push([x, b[i].c / b[i - 1].c - 1]); }
  const p = pairs.slice(-n);
  if (p.length < 40) return null;
  const mx = p.reduce((s, [x]) => s + x, 0) / p.length, my = p.reduce((s, [, y]) => s + y, 0) / p.length;
  let sxy = 0, sxx = 0, syy = 0;
  for (const [x, y] of p) { sxy += (x - mx) * (y - my); sxx += (x - mx) ** 2; syy += (y - my) ** 2; }
  return sxx && syy ? Math.round((sxy / Math.sqrt(sxx * syy)) * 100) / 100 : null;
}

