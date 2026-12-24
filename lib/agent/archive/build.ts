/**
 * XI.20: pure builders turning what the agents produced (scan rows, ideas) into archived original recommendations.
 * Only recorded values are used; a level the agent did not produce stays null.
 */
import type { ContractIdea, StrategyIdea } from "../opportunities.ts";
import type { ScanRow } from "../service.ts";
import { EQUITY_RULES_VERSION, OPTIONS_RULES_VERSION, optionInstrument, type NewRecommendation } from "./model.ts";

export const chart = (symbol: string, levels: { label: string; price: number | null | undefined }[]) => ({
  chart: symbol, annotations: levels.filter((l) => typeof l.price === "number" && Number.isFinite(l.price)).map((l) => ({ kind: "level", label: l.label, price: l.price })),
});

// ------------------------------------------------------------------ options agent

/** Recommendations in one options scan row: the signalled contract, and each conviction-80 strategy. */
export function optionsRowRecs(r: ScanRow, model: string | null): NewRecommendation[] {
  if (r.error || !r.expiry) return [];
  const out: NewRecommendation[] = [];
  const ai = r.claude ? { aiProvider: "anthropic", aiModel: model } : { aiProvider: null, aiModel: null };
  const data = { spot: r.spot, pcr: r.pcr, support: r.support, resistance: r.resistance, dayChangePct: r.dayChangePct, broker: r.broker ?? null, asOf: r.asOf ?? null, summary: r.summary };
  const indicators = { biasScore: r.score, strength: r.strength ?? null, stage: r.stage ?? null, action: r.action, claudeVerdict: r.claude };
  const sl = r.signalLevels;
  if (r.signal && sl) {
    const c: ContractIdea | null = r.ideas?.contract && r.ideas.contract.strike === sl.strike && r.ideas.contract.right === sl.right ? r.ideas.contract : null;
    const entry = c?.premium ?? sl.premium;
    const stop = c?.stopLoss ?? sl.stopLoss;
    const targets = [c?.target1 ?? sl.target1, c?.target2 ?? sl.target2].filter((x): x is number => typeof x === "number");
    const uStop = c?.underlyingStop ?? sl.underlyingStop;
    out.push({
      agent: "options", source: "scan_signal", dedupeKey: `options|${r.symbol}|${r.style}|signal#${r.expiry}|${sl.strike}|${sl.right}`,
      assetClass: "option", instrument: optionInstrument(r.symbol, r.expiry, sl.strike, sl.right), underlying: r.symbol,
      strategy: sl.right === "CE" ? "long_call" : "long_put", strategyVersion: OPTIONS_RULES_VERSION, horizon: r.style, action: "BUY",
      entry, stopLoss: stop, targets, underlyingStop: uStop, conviction: r.conviction,
      reason: (c?.summary?.length ? c.summary.join(" ") : r.summary) || "Rule signal.",
      original: { pick: r.pick, status: r.status, source: c?.source ?? sl.source, contractIdea: c ?? null },
      dataSnapshot: data, indicatorSnapshot: { ...indicators, greekPnl: c?.greekPnl ?? null, advancedGreeks: c?.advancedGreeks ?? null, ivPct: c?.ivPct ?? null },
      risk: c ? { maxLossPerLot: c.maxLossPerLot, breakevenExpiry: c.breakevenExpiry, risks: c.risks, invalidation: c.invalidation, modelOdds: c.modelOdds, lotSize: c.lotSize } : null,
      chartSnapshot: chart(optionInstrument(r.symbol, r.expiry, sl.strike, sl.right), [{ label: "Entry", price: entry }, { label: "Stop", price: stop }, ...targets.map((t, i) => ({ label: `T${i + 1}`, price: t })), { label: "Underlying stop", price: uStop }]),
      marketDataAt: r.asOf ?? null, ...ai,
    });
  }
  for (const s of r.ideas?.strategies ?? []) out.push(strategyRec(r, s, data, indicators, model));
  return out;
}

export function strategyRec(r: ScanRow, s: StrategyIdea, data: unknown, indicators: Record<string, unknown>, model: string | null): NewRecommendation {
  const strikes = s.legs.map((l) => `${l.side[0]}${l.strike}${l.right}`).join("/");
  return {
    agent: "options", source: "scan_strategy", dedupeKey: `options|${r.symbol}|${r.style}|strategy:${s.id}#${s.expiry}|${strikes}`,
    assetClass: "option_strategy", instrument: `STRAT:${r.symbol}:${s.expiry}:${s.id}:${strikes}`, underlying: r.symbol, strategy: s.id,
    strategyVersion: OPTIONS_RULES_VERSION, horizon: r.style, action: s.view.toUpperCase().replaceAll(" ", "_"),
    entry: s.netPremium, stopLoss: null, targets: [], underlyingStop: null, conviction: s.conviction,
    reason: s.analysis.join(" ") || `${s.name} (${s.view}).`, original: s, dataSnapshot: data,
    indicatorSnapshot: { ...indicators, greekPnl: s.greekPnl }, risk: { maxProfit: s.maxProfit, maxLoss: s.maxLoss, breakevens: s.breakevens, rewardRisk: s.rewardRisk, risks: s.risks, exitPlan: s.exitPlan, disclosures: s.disclosures },
    chartSnapshot: chart(r.symbol, s.breakevens.map((b) => ({ label: "Breakeven", price: b }))),
    marketDataAt: r.asOf ?? null, aiProvider: s.source === "Claude + rules" ? "anthropic" : null, aiModel: s.source === "Claude + rules" ? model : null,
  };
}


/** Key of a recommendation in the Telegram ideas digest (lib/agent/opportunities.ts ideaKeys), when it has one. */
export function ideaKeyOf(rec: NewRecommendation): string | null {
  const o = rec.original as { contractIdea?: ContractIdea | null } & Partial<StrategyIdea>;
  if (rec.source === "scan_signal" && o.contractIdea) return `${o.contractIdea.symbol}|${o.contractIdea.style}|${o.contractIdea.right}${o.contractIdea.strike}@${o.contractIdea.expiry}`;
  if (rec.source === "scan_strategy" && o.id && o.legs) return `${o.symbol}|${o.style}|${o.id}@${o.expiry}:${o.legs.map((l) => `${l.side}${l.right}${l.strike}`).join(",")}`;
  return null;
}


export type EqRow = {
  symbol: string; name: string; sector: string | null; price: number; score: number; action: string; conviction: number; ret6m: number | null; rs6m: number | null;
  fromHigh52: number; summary: string; entryLow?: number; entryHigh?: number; stopLoss?: number; target1?: number; target2?: number; qty?: number;
  claude?: { verdict: string; confidence: number; horizon: string; headline: string } | { error: string };
};

export function equityRowRec(x: EqRow, model: string | null): NewRecommendation | null {
  if (x.action !== "BUY") return null;
  const c = x.claude && "verdict" in x.claude ? x.claude : null;
  const horizon = c?.horizon === "12m" ? "12m" : "3m";
  const targets = [x.target1, x.target2].filter((t): t is number => typeof t === "number");
  return {
    agent: "equity", source: "scan_equity", dedupeKey: `equity|${x.symbol}|${horizon}#BUY`, assetClass: "equity", instrument: `NSE:${x.symbol}`, underlying: x.symbol,
    strategy: "equity_trend", strategyVersion: EQUITY_RULES_VERSION, horizon, action: "BUY",
    entry: x.entryHigh ?? x.price, stopLoss: x.stopLoss ?? null, targets, underlyingStop: null, conviction: x.conviction,
    reason: c ? `${x.summary} Claude: ${c.verdict}. ${c.headline}` : x.summary,
    original: x, dataSnapshot: { price: x.price, sector: x.sector, name: x.name },
    indicatorSnapshot: { score: x.score, ret6m: x.ret6m, rs6m: x.rs6m, fromHigh52: x.fromHigh52, entryLow: x.entryLow ?? null, entryHigh: x.entryHigh ?? null },
    risk: { suggestedQty: x.qty ?? null, stopLoss: x.stopLoss ?? null },
    chartSnapshot: chart(`NSE:${x.symbol}`, [{ label: "Entry", price: x.entryHigh ?? x.price }, { label: "Stop", price: x.stopLoss }, ...targets.map((t, i) => ({ label: `T${i + 1}`, price: t }))]),
    aiProvider: c ? "anthropic" : null, aiModel: c ? model : null,
  };
}

