/**
 * The fifteen XIntelligence agents (XI.04). Each specialist wraps an existing engine; none re-implements pricing,
 * regime, strategy or risk maths. `wiring` says honestly how far each one is built today, and `gaps` names what is
 * missing (data, hosting or a later XI phase). A registry entry is not a claim that the agent is complete.
 */
import type { AgentId, AssetClass } from "./types.ts";

/** Inputs the agents share through the research context: loaded or computed once per research run. */
export type SharedInput =
  | "instrument" | "daily bars" | "benchmark bars" | "regime" | "ATR" | "market breadth" | "sector performance"
  | "option chain" | "chain analytics" | "futures" | "strategy definitions" | "market events" | "risk constraints"
  | "fundamentals" | "recommendation IDs" | "research evidence";

export type Wiring = "wired" | "partial" | "not_built";

/** Colour family on the white template: blue data/monitoring, purple AI/quant, teal futures/liquidity. */
export type AgentColour = "blue" | "purple" | "teal" | "green" | "amber";

export type AgentDef = {
  id: AgentId;
  name: string;
  role: string;
  colour: AgentColour;
  /** Asset classes it applies to. */
  appliesTo: AssetClass[];
  /** Agents whose findings it reads. */
  dependsOn: AgentId[];
  uses: SharedInput[];
  /** Existing modules it wraps. */
  wraps: string[];
  wiring: Wiring;
  gaps: string[];
  /** The XI phase that deepens it. */
  deepenedIn: string;
  /** Whether its stance counts towards the master view. */
  directional: boolean;
};

const NSE: AssetClass[] = ["equity", "index"];
const ALL: AssetClass[] = ["equity", "index", "commodity", "forex", "crypto"];

export const AGENTS: readonly AgentDef[] = [
  {
    id: "market", name: "Market Intelligence", role: "Market regime, breadth, volatility and sentiment.", colour: "blue",
    appliesTo: NSE, dependsOn: [], uses: ["benchmark bars", "regime", "market breadth"], directional: true,
    wraps: ["lib/intelligence/technical/regime.ts", "lib/market/breadth.ts"], wiring: "partial", deepenedIn: "XI.05",
    gaps: ["Sentiment: no licensed news or sentiment source is configured."],
  },
  {
    id: "sector", name: "Sector Intelligence", role: "Sector rotation, strength and weakness.", colour: "blue",
    appliesTo: NSE, dependsOn: [], uses: ["instrument", "market breadth", "sector performance"], directional: true,
    wraps: ["lib/market/breadth.ts (sectorBreadth)", "lib/market/indices.ts (indexPerformance)"], wiring: "wired", deepenedIn: "XI.05",
    gaps: [],
  },
  {
    id: "equity", name: "Equity Intelligence", role: "Fundamental and technical stock research.", colour: "green",
    appliesTo: ["equity"], dependsOn: [], uses: ["instrument", "daily bars", "regime", "fundamentals", "risk constraints"], directional: true,
    wraps: ["lib/intelligence/equity/setup.ts", "lib/intelligence/fundamentals/analysis.ts", "lib/intelligence/xi/valuation.ts"], wiring: "partial", deepenedIn: "XI.07, XI.08",
    gaps: ["Fundamentals are import-only: no licensed fundamentals feed."],
  },
  {
    id: "futures", name: "Futures Intelligence", role: "Price, OI, volume, basis and positioning.", colour: "teal",
    appliesTo: NSE, dependsOn: [], uses: ["futures", "regime", "ATR", "risk constraints"], directional: true,
    wraps: ["lib/intelligence/futures/analyze.ts"], wiring: "partial", deepenedIn: "XI.09",
    gaps: ["End-of-day futures need migration 004 (fo_futures)."],
  },
  {
    id: "options", name: "Options Intelligence", role: "Option chains, Greeks, IV, strike and expiry selection.", colour: "purple",
    appliesTo: NSE, dependsOn: [], uses: ["option chain", "chain analytics", "regime"], directional: false,
    wraps: ["lib/intelligence/options/chain-analytics.ts", "lib/intelligence/options/server.ts (chainFor)"], wiring: "wired", deepenedIn: "XI.10",
    gaps: ["Per-contract IV and OI history is not stored (newest session only)."],
  },
  {
    id: "commodity", name: "Commodity Intelligence", role: "Supply, demand, futures and macroeconomic research.", colour: "teal",
    appliesTo: ["commodity"], dependsOn: [], uses: [], directional: true, wraps: ["lib/intelligence/xi/commodity-research.ts", "lib/intelligence/xi/asset-core.ts"], wiring: "partial", deepenedIn: "XI.11",
    gaps: ["The research engine is built (XI.11), but no MCX market-data source or instrument master is integrated, so it reports the gap instead of researching.", "Global benchmarks, inventories, the dollar index and rates each need a licensed source."],
  },
  {
    id: "forex", name: "Forex Intelligence", role: "Currency strength, policy and economic research.", colour: "teal",
    appliesTo: ["forex"], dependsOn: [], uses: [], directional: true, wraps: ["lib/intelligence/xi/forex-research.ts", "lib/intelligence/xi/asset-core.ts"], wiring: "partial", deepenedIn: "XI.12",
    gaps: ["The research engine is built (XI.12), but no currency-derivatives (CDS) source or instrument master is integrated, so it reports the gap instead of researching.", "Policy rates, inflation, growth, the economic calendar and the Dollar Index each need a source."],
  },
  {
    id: "crypto", name: "Crypto Intelligence", role: "Spot, derivatives, liquidity and available on-chain research.", colour: "teal",
    appliesTo: ["crypto"], dependsOn: [], uses: [], directional: true, wraps: ["lib/delta.ts (public tickers, product specs, candles)", "lib/intelligence/xi/crypto-research.ts", "lib/intelligence/xi/asset-core.ts"], wiring: "partial", deepenedIn: "XI.13",
    gaps: ["The research page uses Delta Exchange public data (funding, OI, basis, candles); the orchestrator's crypto agent does not load it yet.", "Liquidations, exchange flows, on-chain data, dominance and sentiment need verified sources.", "Crypto services need a separate legal review (CRYPTO_RECOMMENDATIONS)."],
  },
  {
    id: "technical", name: "Technical Intelligence", role: "Indicators, chart patterns and market structure.", colour: "blue",
    appliesTo: ALL, dependsOn: [], uses: ["daily bars", "regime"], directional: true,
    wraps: ["lib/intelligence/technical/regime.ts", "lib/intelligence/xi/mtf.ts (XI.06)", "lib/xchart-pro/strategy/indicators.ts", "lib/xchart-pro/analytics"], wiring: "partial", deepenedIn: "XI.06",
    gaps: ["The 114 Python pattern detectors need the quant engine hosted (not hosted).", "Intraday profiles need a connected broker; intraday bars are not stored."],
  },
  {
    id: "quant", name: "Quantitative Intelligence", role: "Pricing, mathematical calculations and scenario modelling.", colour: "purple",
    appliesTo: NSE, dependsOn: [], uses: ["regime", "chain analytics"], directional: false,
    wraps: ["lib/intelligence/options/contract.ts (expectedMove)", "lib/intelligence/technical/regime.ts (volatility metrics)"], wiring: "partial", deepenedIn: "XI.10, XI.14",
    gaps: ["GARCH, Markov regimes and Monte Carlo run in the Python engine, which is not hosted."],
  },
  {
    id: "strategy", name: "Strategy Intelligence", role: "Strategy selection and comparison.", colour: "purple",
    appliesTo: NSE, dependsOn: ["equity"], uses: ["option chain", "futures", "regime", "strategy definitions", "risk constraints"], directional: false,
    wraps: ["lib/intelligence/strategy/registry.ts", "lib/intelligence/strategy/evaluate.ts (rankStrategies)"], wiring: "wired", deepenedIn: "XI.16",
    gaps: [],
  },
  {
    id: "risk", name: "Risk Intelligence", role: "Independent trade and portfolio risk assessment.", colour: "amber",
    appliesTo: NSE, dependsOn: ["equity", "futures"], uses: ["risk constraints", "regime", "market events"], directional: false,
    wraps: ["lib/intelligence/risk/sizing.ts", "lib/intelligence/risk/costs.ts"], wiring: "partial", deepenedIn: "XI.17",
    gaps: ["Portfolio risk needs the owner's live holdings from a broker session.", "No licensed events calendar, so event risk is unknown.", "Margin data is unavailable."],
  },
  {
    id: "monitoring", name: "Monitoring Intelligence", role: "Continuous reassessment of recommendations.", colour: "blue",
    appliesTo: NSE, dependsOn: [], uses: ["recommendation IDs"], directional: false,
    wraps: ["lib/agent/archive/store.ts (recsForUnderlying)", "lib/agent/service.ts (position monitor)"], wiring: "partial", deepenedIn: "XI.18",
    gaps: ["Needs migration 017 (recommendation archive) in production.", "Continuous monitoring depends on the external per-minute scheduler; no persistent worker (XI.18)."],
  },
  {
    id: "verification", name: "Verification Intelligence", role: "Independent evidence verification and contradiction detection.", colour: "amber",
    appliesTo: ALL, dependsOn: ["market", "sector", "equity", "futures", "options", "technical", "quant", "strategy", "risk", "monitoring"],
    uses: ["research evidence"], directional: false,
    wraps: ["lib/intelligence/core/freshness.ts", "lib/intelligence/validation/plans.ts", "lib/intelligence/xi/ai-review.ts"], wiring: "wired", deepenedIn: "XI.15",
    gaps: ["The XI.15 multi-AI review runs on request (Independent AI review) and needs at least one configured AI provider; with two or more it compares independent verdicts."],
  },
  {
    id: "master", name: "Master Intelligence", role: "Consolidates findings into a final research decision.", colour: "purple",
    appliesTo: ALL, dependsOn: ["verification"], uses: ["research evidence", "recommendation IDs"], directional: false,
    wraps: [], wiring: "wired", deepenedIn: "XI.19",
    gaps: ["Research only: actionable plans stay with the engines behind ACTIONABLE_RECOMMENDATIONS (off by default)."],
  },
];

export const agentDef = (id: AgentId): AgentDef => AGENTS.find((a) => a.id === id)!;

/** Agents in an order where every agent comes after the agents it depends on. */
export function runOrder(defs: readonly AgentDef[] = AGENTS): AgentId[] {
  const out: AgentId[] = [];
  const seen = new Set<AgentId>();
  const visit = (id: AgentId, path: AgentId[]) => {
    if (seen.has(id)) return;
    if (path.includes(id)) throw new Error(`Agent dependency cycle: ${[...path, id].join(" → ")}`);
    const d = defs.find((x) => x.id === id);
    if (!d) throw new Error(`Unknown agent ${id}`);
    for (const dep of d.dependsOn) visit(dep, [...path, id]);
    seen.add(id);
    out.push(id);
  };
  for (const d of defs) visit(d.id, []);
  return out;
}

/** Dependency levels: agents in one level only depend on earlier levels, so a level runs concurrently. */
export function runLevels(defs: readonly AgentDef[] = AGENTS): AgentId[][] {
  const level = new Map<AgentId, number>();
  for (const id of runOrder(defs)) {
    const d = defs.find((x) => x.id === id)!;
    level.set(id, d.dependsOn.length ? Math.max(...d.dependsOn.map((x) => level.get(x)!)) + 1 : 0);
  }
  const out: AgentId[][] = [];
  for (const [id, l] of level) (out[l] ??= []).push(id);
  return out;
}
