import "server-only";
/**
 * XI.05 market brief (server). Everything comes from the existing engines and stores:
 *   - market regime, VIX, breadth, sector performance and the NIFTY chain through one XI.04 ResearchContext, so each
 *     is loaded or computed once;
 *   - top gainers, losers and unusual volume from the market-movers query (the same rules as the Market Movers page);
 *   - opportunities from the equity engine over NIFTY 50, one regime classification per stock shared by every horizon;
 *   - hedging and strategy ideas from the strategy engine on the NIFTY chain.
 */
import { db } from "../../db";
import { MOVER_CATEGORIES, queryEquities, type EquityRow } from "../../market/equities.ts";
import { indexPerformance, perfAnchors, RS_BENCHMARK, type Perf } from "../../market/indices.ts";
import { provenance } from "../core/freshness.ts";
import { isInsufficient, type Provenance } from "../core/types.ts";
import { analyzeEquity, type EquitySetup } from "../equity/setup.ts";
import { applyEquityValidation } from "../validation/plans.ts";
import { ohlcInconsistent, resolveUniverse } from "../market-data/data.ts";
import { loadSeries } from "../market-scan/jobs.ts";
import { detectRegime } from "../technical/regime.ts";
import { MARKET_SERIES, ResearchContext, VIX_SERIES } from "./context.ts";
import { classifyMarket, equityBoard, markRepeatedBoards, sectorRotation, strategyBoard, OPPORTUNITY_CLASSES, SCAN_COVERAGE, UNAVAILABLE_SOURCES, type MarketClassification, type OpportunityBoard, type StrategyBoard, type StrategyIdea } from "./market.ts";
import { serverSources } from "./sources.ts";
import { DEFAULT_CONSTRAINTS } from "./types.ts";
import { verify } from "./master.ts";

export const MAJOR_INDICES = ["NIFTY 50", "NIFTY NEXT 50", "NIFTY BANK", "NIFTY FINANCIAL SERVICES", "NIFTY MIDCAP 100", "NIFTY SMALLCAP 100", "NIFTY 500"];
export const SCAN_UNIVERSE = "NIFTY 50";
/** Bond, rate and fund indices have no constituents to research and no meaningful equity regime. */
const NON_EQUITY = /G-SEC|GSEC|BOND|RATE|SDL|T-BILL|CPSE ETF|1D RATE|INDIA VIX/i;

/** One row of the all-index regime table: the same classification the brief gives its chosen index. */
export type IndexRegimeRow = { key: string; asOf: string | null; regime: MarketClassification["regime"] | null; /** Engine trend direction score (sign gives the lean). */ direction: number | null; change1d: number | null; missing: string | null };

type Mover = Pick<EquityRow, "symbol" | "name" | "sector" | "close" | "changePct" | "volume" | "relVol">;
export type MarketBrief = {
  asOf: string | null;
  generatedAt: string;
  classification: MarketClassification | null;
  classificationMissing: string[];
  volatility: { vix: number | null; vixPercentile: number | null; vixChangePct: number | null; realisedVol: number | null; atrPct: number | null };
  indices: { key: string; perf: Perf | null }[];
  breadth: { asOf: string; advances: number; declines: number; unchanged: number; adRatio: number | null; aboveEma50Pct: number | null; aboveEma200Pct: number | null } | null;
  sectors: { strongest: { sector: string; advancePct: number | null; avgChangePct: number | null }[]; weakest: { sector: string; advancePct: number | null; avgChangePct: number | null }[] };
  rotation: ReturnType<typeof sectorRotation> | null;
  movers: { gainers: Mover[]; losers: Mover[]; unusualVolume: Mover[]; rules: Record<string, string> };
  opportunities: (OpportunityBoard | StrategyBoard)[];
  /** The index the regime and opportunities are for, and how many of its constituents were researched. */
  index: string;
  universe: { constituents: number; researched: number; note: string | null };
  /** Every equity index in the catalogue, classified the same way (when asked for). */
  indexRegimes: IndexRegimeRow[] | null;
  unavailable: typeof UNAVAILABLE_SOURCES;
  coverage: typeof SCAN_COVERAGE;
  /** Blocking issues and warnings from the same verification the XI.04 orchestrator uses. */
  verification: { blocking: string[]; warnings: string[] };
  shared: ReturnType<ResearchContext["stats"]>;
  durationMs: number;
};

const mover = (r: EquityRow): Mover => ({ symbol: r.symbol, name: r.name, sector: r.sector, close: r.close, changePct: r.changePct, volume: r.volume, relVol: r.relVol });

async function movers(sql: Awaited<ReturnType<typeof db>>) {
  const top = (category: "gainers" | "losers" | "unusual_volume") => queryEquities(sql, { filters: {}, category, limit: 10 }).then((r) => ({ rows: r.rows.map(mover), asOf: r.asOf })).catch(() => ({ rows: [] as Mover[], asOf: null }));
  const [g, l, u] = await Promise.all([top("gainers"), top("losers"), top("unusual_volume")]);
  const rules = Object.fromEntries(MOVER_CATEGORIES.filter((c) => ["gainers", "losers", "unusual_volume"].includes(c.id)).map((c) => [c.id, c.rule]));
  return { gainers: g.rows, losers: l.rows, unusualVolume: u.rows, rules, asOf: g.asOf ?? l.asOf };
}

/**
 * The one regime classification of a series: a stock's (with its volume and liquidity context, shared by every
 * horizon) or an index's (no volume, no stock context).
 */
function regimeOf(b: { h: number; l: number; c: number; v: number }[], minLiquidity: number | null) {
  return detectRegime({
    high: b.map((x) => x.h), low: b.map((x) => x.l), close: b.map((x) => x.c),
    ...(minLiquidity === null ? {} : { volume: b.map((x) => x.v), context: { event: null, minTradedValue: minLiquidity, statistical: null } }),
  });
}

/** Equity setups for every horizon of the board, one regime classification per stock shared across horizons. */
async function equitySetups(sql: Awaited<ReturnType<typeof db>>, now: Date, index: string, max: number): Promise<{ byHorizon: Map<string, EquitySetup[]>; prov: Provenance[]; constituents: number; researched: number }> {
  const uni = await resolveUniverse(sql, [index]).catch(() => ({ symbols: [] as string[] }));
  const symbols = uni.symbols.slice(0, max);
  const byHorizon = new Map<string, EquitySetup[]>();
  if (!symbols.length) return { byHorizon, prov: [], constituents: 0, researched: 0 };
  const [{ bars, last }, names] = await Promise.all([
    loadSeries(sql, symbols.map((s) => `NSE:${s}`)),
    sql<{ symbol: string; name: string; industry: string | null }[]>`
      SELECT c.symbol, COALESCE(i.name, c.symbol) AS name, c.industry FROM index_constituents c
      LEFT JOIN LATERAL (SELECT name FROM instruments WHERE exchange = 'NSE' AND symbol = c.symbol AND active ORDER BY series = 'EQ' DESC LIMIT 1) i ON true
      WHERE c.symbol IN ${sql(symbols)}`,
  ]);
  const meta = new Map(names.map((n) => [n.symbol, n]));
  const prov: Provenance[] = [];
  const c = DEFAULT_CONSTRAINTS;
  for (const sym of symbols) {
    const b = bars.get(`NSE:${sym}`) ?? [];
    const p = provenance({ source: "nse-equity-bhavcopy", kind: "eod-file", exchangeTime: last.get(`NSE:${sym}`) ?? null, entitlement: "public-eod", now, missing: b.length ? [] : ["daily bars"], invalid: ohlcInconsistent(b) });
    prov.push(p);
    const regime = b.length >= 60 ? regimeOf(b, c.minLiquidity) : undefined;
    const m = meta.get(sym);
    for (const cls of OPPORTUNITY_CLASSES) {
      if (!cls.horizon) continue;
      const s = analyzeEquity({ symbol: sym, name: m?.name ?? sym, sector: m?.industry ?? null, bars: b, provenance: p, horizon: cls.horizon, constraints: c, regime, today: now.toISOString().slice(0, 10) });
      const list = byHorizon.get(cls.id) ?? [];
      list.push(applyEquityValidation(s, p));
      byHorizon.set(cls.id, list);
    }
  }
  return { byHorizon, prov, constituents: uni.symbols.length, researched: symbols.length };
}

/** Equity index keys in the catalogue (market_indices), for the index choice and the all-index table. */
export async function equityIndexKeys(): Promise<string[]> {
  const sql = await db();
  const r = await sql<{ key: string }[]>`SELECT key FROM market_indices ORDER BY key`.catch(() => [] as { key: string }[]);
  const keys = r.map((x) => x.key).filter((k) => !NON_EQUITY.test(k));
  return keys.length ? keys : [...MAJOR_INDICES];
}

/** The market classification of every equity index from its stored daily bars (one query for all). */
async function indexRegimes(sql: Awaited<ReturnType<typeof db>>, keys: string[]): Promise<IndexRegimeRow[]> {
  const { bars, last } = await loadSeries(sql, keys.map((k) => `NSEIDX:${k}`));
  return keys.map((key) => {
    const b = bars.get(`NSEIDX:${key}`) ?? [];
    const prev = b.at(-2)?.c, cur = b.at(-1)?.c;
    const change1d = prev && cur ? Math.round((cur / prev - 1) * 1e4) / 100 : null;
    if (b.length < 60) return { key, asOf: last.get(`NSEIDX:${key}`) ?? null, regime: null, direction: null, change1d, missing: b.length ? `only ${b.length} daily bars` : "no daily bars" };
    const reg = regimeOf(b, null);
    if (isInsufficient(reg)) return { key, asOf: last.get(`NSEIDX:${key}`) ?? null, regime: null, direction: null, change1d, missing: reg.missing.join(", ") };
    return { key, asOf: last.get(`NSEIDX:${key}`) ?? null, regime: classifyMarket(reg).regime, direction: reg.direction, change1d, missing: null };
  });
}

const idea = (e: { name: string; view: string; score: number | null; maxLoss: number | null; scoreNote: string }): StrategyIdea => ({ name: e.name, view: e.view, score: e.score, maxLoss: e.maxLoss, note: e.scoreNote });

export type MarketBriefOptions = {
  /** Index the regime and opportunities are for (default NIFTY 50); unknown keys fall back to NIFTY 50. */
  index?: string;
  /** Most constituents to research (default 60, the scheduled brief's budget; the owner's page asks for all). */
  maxStocks?: number;
  /** Also classify every equity index in the catalogue. */
  allIndices?: boolean;
};

export async function marketBrief(userId: number, now = new Date(), opts: MarketBriefOptions = {}): Promise<MarketBrief> {
  const t0 = Date.now();
  const sql = await db();
  const keys = opts.index || opts.allIndices ? await equityIndexKeys() : [...MAJOR_INDICES];
  const index = opts.index && keys.includes(opts.index) ? opts.index : SCAN_UNIVERSE;
  const series = index === SCAN_UNIVERSE ? MARKET_SERIES : `NSEIDX:${index}`;
  const max = Math.max(1, Math.min(opts.maxStocks ?? 60, 1000));
  const ctx = new ResearchContext({ symbol: "NIFTY", assetClass: "index" }, serverSources(userId, now), now);
  const [reg, niftyBars, vixBars, breadth, sectorPerf, anchors, mv, eq, strat, hedge, allRegimes] = await Promise.all([
    ctx.regime(series), ctx.bars(series), ctx.bars(VIX_SERIES), ctx.breadth(), ctx.sectorPerformance(),
    perfAnchors(sql).catch(() => null), movers(sql), equitySetups(sql, now, index, max),
    ctx.strategyRanking("defined-risk").catch(() => null), ctx.strategyRanking("hedges").catch(() => null),
    opts.allIndices ? indexRegimes(sql, keys).catch(() => null) : Promise.resolve(null),
  ]);
  const majors = anchors ? await indexPerformance(sql, MAJOR_INDICES, anchors) : new Map<string, Perf>();
  const vix = vixBars.value.at(-1)?.c ?? null, vixPrev = vixBars.value.at(-2)?.c ?? null;
  const vixHist = vixBars.value.slice(-252).map((x) => x.c);
  const counts = breadth?.counts;
  const secs = [...(breadth?.sectors ?? [])].sort((a, b) => (b.advancePct ?? -1) - (a.advancePct ?? -1));
  const s3 = (x: typeof secs) => x.slice(0, 3).map((s) => ({ sector: s.sector, advancePct: s.advancePct, avgChangePct: s.avgChangePct }));
  const eqBoards = markRepeatedBoards(OPPORTUNITY_CLASSES.filter((c) => c.horizon).map((c) => equityBoard(c.id, eq.byHorizon.get(c.id) ?? [])));
  const boards: (OpportunityBoard | StrategyBoard)[] = [];
  for (const cls of OPPORTUNITY_CLASSES) {
    if (cls.horizon) boards.push(eqBoards.find((b) => b.id === cls.id)!);
    else {
      const r = cls.id === "hedging" ? hedge : strat;
      boards.push(strategyBoard(cls.id, "NIFTY", (r?.ranked ?? []).slice(0, 5).map(idea), r ? null : "no NIFTY option chain is available (no broker session and no bhavcopy chain)"));
    }
  }
  const ver = verify([], [...ctx.provenance(), ...eq.prov]); // verify() deduplicates on source, time, freshness and validation
  return {
    asOf: niftyBars.provenance.exchangeTime?.slice(0, 10) ?? mv.asOf ?? null,
    generatedAt: now.toISOString(),
    classification: isInsufficient(reg) ? null : classifyMarket(reg),
    classificationMissing: isInsufficient(reg) ? reg.missing : [],
    volatility: {
      vix, vixChangePct: vix !== null && vixPrev ? Math.round((vix / vixPrev - 1) * 1e4) / 100 : null,
      vixPercentile: vix !== null && vixHist.length >= 30 ? Math.round((vixHist.filter((x) => x < vix).length / vixHist.length) * 100) : null,
      realisedVol: isInsufficient(reg) ? null : reg.metrics.realisedVol, atrPct: isInsufficient(reg) ? null : reg.metrics.atrPct,
    },
    indices: MAJOR_INDICES.map((key) => ({ key, perf: majors.get(key) ?? null })),
    breadth: breadth?.asOf && counts ? {
      asOf: breadth.asOf, advances: counts.advances, declines: counts.declines, unchanged: counts.unchanged, adRatio: counts.adRatio,
      aboveEma50Pct: counts.above.ema50.pct, aboveEma200Pct: counts.above.ema200.pct,
    } : null,
    sectors: { strongest: s3(secs), weakest: s3([...secs].reverse()) },
    rotation: sectorPerf ? sectorRotation(sectorPerf.rows, sectorPerf.benchmark ?? RS_BENCHMARK) : null,
    movers: { gainers: mv.gainers, losers: mv.losers, unusualVolume: mv.unusualVolume, rules: mv.rules },
    opportunities: boards,
    index,
    universe: {
      constituents: eq.constituents, researched: eq.researched,
      note: eq.constituents === 0 ? `No constituent list is available for ${index}, so no stock opportunities were researched for it.`
        : eq.researched < eq.constituents ? `${eq.researched} of ${eq.constituents} constituents researched (this brief's budget).` : null,
    },
    indexRegimes: allRegimes,
    unavailable: UNAVAILABLE_SOURCES,
    coverage: SCAN_COVERAGE,
    verification: { blocking: ver.blocking, warnings: ver.warnings },
    shared: ctx.stats(),
    durationMs: Date.now() - t0,
  };
}
