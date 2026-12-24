/**
 * The shared research context of one XIntelligence run (XI.04). Agents never load data or run an engine
 * themselves: they ask the context, which loads or computes each input once and hands every agent the same object.
 * So the regime is classified once, the chain is fetched once and its analytics computed once, and the equity setup
 * the Equity agent reports is the one the Risk and Strategy agents assess.
 *
 * Data comes through `ContextSources`, which the server implements with the platform's existing market-data access
 * (`lib/intelligence/xi/sources.ts`). Tests pass fakes, so the agents are exercised without a database.
 */
import * as ta from "../../ta/indicators.ts";
import type { Provenance, Sourced, InsufficientData } from "../core/types.ts";
import type { Bar, EodFutureRow } from "../market-data/data.ts";
import type { BreadthSnapshot } from "../../market/breadth.ts";
import type { Perf } from "../../market/indices.ts";
import type { StoredCompany } from "../fundamentals/store.ts";
import type { ChainInput, UnderlyingContext } from "../options/contract.ts";
import { chainAnalytics } from "../options/chain-analytics.ts";
import type { PatternEvidence } from "../market-scan/patterns.ts";
import type { Timeframe } from "./mtf.ts";

/** Bars of one research timeframe with their provenance; `unavailable` says why there are none. */
export type FrameBars = { bars: Bar[]; source: string | null; provenance: Provenance | null; unavailable: string | null };
import { detectRegime, type Regime } from "../technical/regime.ts";
import { isInsufficient } from "../core/types.ts";
import { provenance } from "../core/freshness.ts";
import { analyzeEquity, type EquitySetup, type Horizon as EquityHorizon } from "../equity/setup.ts";
import { applyEquityValidation } from "../validation/plans.ts";
import { analyzeFutures, type FuturesAnalysis } from "../futures/analyze.ts";
import { filterStrategies } from "../strategy/registry.ts";
import { rankStrategies, type Evaluation, type StrategyInputs } from "../strategy/evaluate.ts";
import { DEFAULT_CONSTRAINTS, type ResearchConstraints, type ResearchRequest, type ResolvedInstrument, type SharedStats } from "./types.ts";

export type ChainSource = { chain: ChainInput; source: "broker" | "eod"; eodChains: ChainInput[]; expiries: string[] };
export type SectorPerformance = { asOf: string | null; benchmark: string; rows: { key: string; perf: Perf }[] };
export type ArchivedRec = { id: number; instrument: string; action: string; researchDate: string; status: string; latestKind: string; latestAt: string };

/** The data the agents may use. Each method is called at most once per run. */
export type ContextSources = {
  instrument(req: ResearchRequest): Promise<ResolvedInstrument | null>;
  dailyBars(series: string): Promise<Sourced<Bar[]>>;
  breadth(): Promise<BreadthSnapshot | null>;
  sectorPerformance(): Promise<SectorPerformance | null>;
  chain(underlying: string): Promise<ChainSource | null>;
  futures(underlying: string): Promise<Sourced<EodFutureRow[]>>;
  fundamentals(symbol: string): Promise<StoredCompany | null>;
  recommendations(underlying: string): Promise<{ ready: boolean; recs: ArchivedRec[] }>;
  /** XI.06: bars of one timeframe (broker intraday, or end-of-day daily / weekly / monthly), or why there are none. */
  frameBars?(series: string, tf: Timeframe): Promise<FrameBars>;
  /** XI.06: chart-pattern detections of the Python quant engine on these bars, or why there are none. */
  patterns?(bars: Bar[], instrument: string, timeframe: Timeframe, publicEod: boolean): Promise<PatternEvidence>;
  /** XI.07: imported companies in the same industry with their latest close (for relative valuation). */
  peers?(symbol: string, industry: string): Promise<{ symbol: string; company: StoredCompany["company"]; price: number; provider: StoredCompany["provider"]; priceProvenance: Provenance }[]>;
};

/** Strategy ids of the protective structures (registry ids, e.g. protective-put-futures-w2, collar-futures-w2). */
const HEDGE = /^(protective-|collar-)/;

/** Benchmarks of the market agent. */
export const MARKET_SERIES = "NSEIDX:NIFTY 50";
export const VIX_SERIES = "NSEIDX:INDIA VIX";

export class ResearchContext {
  readonly request: ResearchRequest;
  readonly constraints: ResearchConstraints;
  readonly now: Date;
  private readonly sources: ContextSources;
  private readonly memo = new Map<string, Promise<unknown>>();
  private readonly counts = new Map<string, { requests: number; computations: number }>();
  private readonly prov: Provenance[] = [];

  constructor(request: ResearchRequest, sources: ContextSources, now = new Date()) {
    this.request = request;
    this.sources = sources;
    this.now = now;
    this.constraints = { ...DEFAULT_CONSTRAINTS, ...(request.constraints ?? {}) };
  }

  /** Loads or computes `key` once; every later request gets the same promise. */
  private once<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const c = this.counts.get(key) ?? { requests: 0, computations: 0 };
    c.requests++;
    this.counts.set(key, c);
    let p = this.memo.get(key) as Promise<T> | undefined;
    if (!p) {
      c.computations++;
      p = fn();
      this.memo.set(key, p);
    }
    return p;
  }

  /** How often each shared input was asked for, and how often it was actually loaded or computed (always once). */
  stats(): SharedStats {
    return [...this.counts].map(([key, c]) => ({ key, ...c })).sort((a, b) => a.key.localeCompare(b.key));
  }

  private record(p: Provenance | null | undefined) {
    if (p && !this.prov.some((x) => x.source === p.source && x.exchangeTime === p.exchangeTime)) this.prov.push(p);
  }

  provenance(): Provenance[] {
    return [...this.prov];
  }

  instrument() {
    return this.once("instrument", () => this.sources.instrument(this.request));
  }

  bars(series: string) {
    return this.once(`bars:${series}`, async () => {
      const b = await this.sources.dailyBars(series);
      this.record(b.provenance);
      return b;
    });
  }

  /**
   * The regime of a series, classified once. For the researched stock the minimum traded value is the run's
   * liquidity constraint, the same context the equity engine would use, so the Equity agent can reuse it.
   */
  regime(series: string): Promise<Regime | InsufficientData> {
    return this.once(`regime:${series}`, async () => {
      const b = (await this.bars(series)).value;
      const inst = await this.instrument();
      const isStock = inst?.assetClass === "equity" && inst.series === series;
      return detectRegime({
        high: b.map((x) => x.h), low: b.map((x) => x.l), close: b.map((x) => x.c),
        volume: series.startsWith("NSEIDX:") ? undefined : b.map((x) => x.v),
        context: isStock ? { event: null, minTradedValue: this.constraints.minLiquidity, statistical: null } : undefined,
      });
    });
  }

  atr(series: string): Promise<number | null> {
    return this.once(`atr:${series}`, async () => {
      const b = (await this.bars(series)).value;
      if (b.length < 15) return null;
      const v = ta.atr(b.map((x) => x.h), b.map((x) => x.l), b.map((x) => x.c), 14).at(-1);
      return v !== undefined && Number.isFinite(v) ? v : null;
    });
  }

  /** Context for the option and futures engines, built from the shared regime and ATR (not re-classified). */
  underlyingContext(): Promise<UnderlyingContext> {
    return this.once("underlying context", async () => {
      const inst = await this.instrument();
      if (!inst) return { direction: null, regime: null, atr: null };
      const [reg, atr] = await Promise.all([this.regime(inst.series), this.atr(inst.series)]);
      return isInsufficient(reg) ? { direction: null, regime: null, atr } : { direction: reg.direction, regime: reg.primary, atr, flags: reg.flags };
    });
  }

  /** Session snapshots carry only their date; the context classifies their freshness so Verification sees it. */
  private recordSession(source: string, asOf: string | null | undefined) {
    if (asOf) this.record(provenance({ source, kind: "eod-file", exchangeTime: asOf, entitlement: "public-eod", now: this.now }));
  }

  breadth() {
    return this.once("market breadth", async () => {
      const b = await this.sources.breadth();
      this.recordSession("market-breadth (screener snapshot)", b?.asOf);
      return b;
    });
  }

  sectorPerformance() {
    return this.once("sector performance", async () => {
      const p = await this.sources.sectorPerformance();
      this.recordSession("sector-index-performance", p?.asOf);
      return p;
    });
  }

  chain(): Promise<ChainSource | null> {
    return this.once("option chain", async () => {
      const inst = await this.instrument();
      if (!inst?.underlying) return null;
      const c = await this.sources.chain(inst.underlying);
      this.record(c?.chain.provenance);
      return c;
    });
  }

  chainAnalytics() {
    return this.once("chain analytics", async () => {
      const [c, ctx] = await Promise.all([this.chain(), this.underlyingContext()]);
      return c ? chainAnalytics(c.chain, ctx) : null;
    });
  }

  /** One timeframe of the researched instrument, loaded once. */
  frame(tf: Timeframe): Promise<FrameBars> {
    return this.once(`frame:${tf}`, async () => {
      const inst = await this.instrument();
      if (!inst?.series) return { bars: [], source: null, provenance: null, unavailable: `no bar source for ${inst?.assetClass ?? "this"} research` };
      if (!this.sources.frameBars) return { bars: [], source: null, provenance: null, unavailable: "timeframe bars are not wired for this run" };
      const f = await this.sources.frameBars(inst.series, tf);
      this.record(f.provenance);
      return f;
    });
  }

  /** `publicEod`: the bars are public end-of-day data, so the engine result may go to the shared cache. */
  patterns(tf: Timeframe, bars: Bar[], publicEod: boolean): Promise<PatternEvidence> {
    return this.once(`patterns:${tf}`, async () => {
      const inst = await this.instrument();
      if (!this.sources.patterns || !inst?.series) return { available: false, reason: "the pattern engine is not wired for this run" };
      return this.sources.patterns(bars, inst.series, tf, publicEod);
    });
  }

  futures(): Promise<Sourced<EodFutureRow[]> | null> {
    return this.once("futures", async () => {
      const inst = await this.instrument();
      if (!inst?.underlying) return null;
      const f = await this.sources.futures(inst.underlying);
      this.record(f.provenance);
      return f;
    });
  }

  fundamentals() {
    return this.once("fundamentals", async () => {
      const inst = await this.instrument();
      return inst?.assetClass === "equity" ? this.sources.fundamentals(inst.symbol) : null;
    });
  }

  /** XI.07 peers of an equity with a stored dataset; empty when none. */
  peers() {
    return this.once("fundamentals peers", async () => {
      const co = await this.fundamentals();
      return co && this.sources.peers ? this.sources.peers(co.symbol, co.company.industry) : [];
    });
  }

  recommendations() {
    return this.once("recommendation IDs", async () => {
      const inst = await this.instrument();
      return inst ? this.sources.recommendations(inst.underlying ?? inst.symbol) : { ready: false, recs: [] };
    });
  }

  /** The validated equity setup: computed once, reported by the Equity agent and assessed by Risk and Strategy. */
  equitySetup(): Promise<EquitySetup | null> {
    return this.equitySetupFor(this.request.horizon ?? "swing");
  }

  /** The equity engine's setup for one horizon, computed once per horizon on the shared bars and regime (XI.08). */
  equitySetupFor(horizon: EquityHorizon): Promise<EquitySetup | null> {
    return this.once(horizon === (this.request.horizon ?? "swing") ? "equity setup" : `equity setup:${horizon}`, async () => {
      const inst = await this.instrument();
      if (inst?.assetClass !== "equity") return null;
      const [bars, reg] = await Promise.all([this.bars(inst.series), this.regime(inst.series)]);
      const s = analyzeEquity({
        symbol: inst.symbol, name: inst.name, sector: inst.industry, bars: bars.value, provenance: bars.provenance,
        horizon, constraints: this.constraints, regime: reg, today: this.now.toISOString().slice(0, 10),
      });
      return applyEquityValidation(s, bars.provenance);
    });
  }

  futuresAnalysis(): Promise<FuturesAnalysis | null> {
    return this.once("futures analysis", async () => {
      const [inst, f, ctx] = await Promise.all([this.instrument(), this.futures(), this.underlyingContext()]);
      if (!inst?.underlying || !f || !f.value.length) return null;
      return analyzeFutures(inst.underlying, f.value, ctx, f.value[0]?.underlyingPx ?? null, this.constraints, f.provenance, this.now);
    });
  }

  /**
   * Strategies ranked on the shared chain, futures and context. "defined-risk" is every defined-risk structure;
   * "hedges" is the protective structures (protective puts and calls, collars) used to hedge an existing exposure.
   * Scores rank; they are not probabilities.
   */
  strategyRanking(set: "defined-risk" | "hedges" = "defined-risk"): Promise<{ ranked: Evaluation[]; evaluated: number; insufficient: number; inputs: StrategyInputs } | null> {
    return this.once(set === "hedges" ? "hedge ranking" : "strategy ranking", async () => {
      const [c, f, ctx] = await Promise.all([this.chain(), this.futures(), this.underlyingContext()]);
      if (!c) return null;
      const near = c.chain;
      const next = c.eodChains.filter((x) => x.expiry > near.expiry).sort((a, b) => (a.expiry < b.expiry ? -1 : 1))[0] ?? null;
      // Every chain the ranking prices is verified, not only the near one (the next expiry may come from older EOD data).
      this.record(next?.provenance);
      const fut = f?.value.find((r) => r.expiry === near.expiry) ?? f?.value.find((r) => r.expiry >= near.expiry) ?? null;
      const inputs: StrategyInputs = { near, next, futures: fut ? { price: fut.close, expiry: fut.expiry } : null };
      const defs = set === "hedges" ? filterStrategies().filter((d) => HEDGE.test(d.id)) : filterStrategies({ definedRiskOnly: true });
      const r = rankStrategies(defs, inputs, ctx, { maxRiskPerTrade: this.constraints.maxRiskPerTrade, capital: this.constraints.capital }, { top: 5 });
      return { ranked: r.ranked, evaluated: r.evaluated, insufficient: r.insufficient, inputs };
    });
  }
}
