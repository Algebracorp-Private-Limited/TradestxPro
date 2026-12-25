import "server-only";
/**
 * XI.17 on the server (owner only): the owner's risk budget (agent_settings.settings.xrisk, an existing table), the
 * portfolio state from the stored positions, and scored, risk-checked futures opportunities.
 */
import { db } from "../../db";
import { agentGate } from "../../agent/owner-gate.ts";
import { atrAt } from "../../xchart-pro/analytics/core.ts";
import { worstGap } from "../../xchart-pro/risk/xrisk.ts";
import { detectRegime } from "../technical/regime.ts";
import { UNDERLYING_INDEX } from "../../options/underlyings.ts";
import { ResearchContext } from "./context.ts";
import { futuresResearch, type FuturesBrief, type FuturesOpportunity } from "./futures-research.ts";
import { profileResearch } from "./mtf-research.ts";
import { partsFromProfile, scoreOpportunity, withRisk, withStatus, type ScoreResult } from "./opportunity-score.ts";
import { serverSources } from "./sources.ts";
import { correlation, DEFAULT_RISK, sanitizeRiskConfig, xrisk, type Holding, type PortfolioState, type RiskConfig, type XRiskResult } from "./xrisk-engine.ts";

export async function loadRiskConfig(userId: number): Promise<{ config: RiskConfig; saved: boolean }> {
  const sql = await db();
  const [r] = await sql<{ x: unknown }[]>`SELECT settings->'xrisk' AS x FROM agent_settings WHERE user_id = ${userId}`.catch(() => []);
  return r?.x ? { config: sanitizeRiskConfig(r.x), saved: true } : { config: DEFAULT_RISK, saved: false };
}

export async function saveRiskConfig(userId: number, input: unknown): Promise<RiskConfig> {
  const cfg = sanitizeRiskConfig(input);
  const sql = await db();
  await sql`INSERT INTO agent_settings (user_id, settings, updated_at) VALUES (${userId}, ${sql.json({ xrisk: cfg } as never)}, now())
            ON CONFLICT (user_id) DO UPDATE SET settings = agent_settings.settings || EXCLUDED.settings, updated_at = now()`;
  return cfg;
}

const IST = 19_800_000;
const istDay = (d: Date) => new Date(d.getTime() + IST).toISOString().slice(0, 10);
function weekStart(d: Date): string {
  const x = new Date(d.getTime() + IST);
  x.setUTCDate(x.getUTCDate() - ((x.getUTCDay() + 6) % 7));
  return x.toISOString().slice(0, 10);
}

/** Open positions as holdings, and realised P&L of positions closed today and this week (IST), from the agent stores. */
export async function portfolioState(userId: number, now = new Date()): Promise<PortfolioState & { sources: string[] }> {
  const sql = await db();
  const today = istDay(now), week = weekStart(now);
  const stocks = await sql<{ symbol: string; qty: number; entry_price: number; stop_loss: number; last_price: number | null; status: string; exit_price: number | null; exit_date: string | null }[]>`
    SELECT symbol, qty, entry_price, stop_loss, last_price, status, exit_price, exit_date::text FROM agent_stock_positions
     WHERE user_id = ${userId} AND (status = 'OPEN' OR exit_date >= ${week}::date)`.catch(() => []);
  const opts = await sql<{ symbol: string; qty: number; entry_price: number; stop_loss: number; last_ltp: number | null; status: string; exit_price: number | null; exit_day: string | null }[]>`
    SELECT symbol, qty, entry_price, stop_loss, last_ltp, status, exit_price, (exit_time AT TIME ZONE 'Asia/Kolkata')::date::text AS exit_day FROM agent_positions
     WHERE user_id = ${userId} AND (status = 'OPEN' OR exit_time >= (${week}::date - interval '5 hours 30 minutes'))`.catch(() => []);
  const sector = await sectors([...new Set([...stocks, ...opts].map((r) => r.symbol))]);
  const holdings: Holding[] = [
    ...stocks.filter((r) => r.status === "OPEN").map((r) => ({ instrument: r.symbol, notional: r.qty * (r.last_price ?? r.entry_price), riskAtStop: Math.max(0, r.qty * (r.entry_price - r.stop_loss)), sector: sector.get(r.symbol) ?? null })),
    ...opts.filter((r) => r.status === "OPEN").map((r) => ({ instrument: `${r.symbol} option`, notional: r.qty * (r.last_ltp ?? r.entry_price), riskAtStop: Math.max(0, r.qty * (r.entry_price - r.stop_loss)), sector: sector.get(r.symbol) ?? null })),
  ];
  // Both stores hold long positions only (bought stock, bought options).
  const pnl = (rows: { qty: number; entry_price: number; exit_price: number | null; day: string | null }[], from: string) =>
    rows.filter((r) => r.exit_price !== null && r.day !== null && r.day >= from).reduce((a, r) => a + r.qty * (r.exit_price! - r.entry_price), 0);
  const closed = [...stocks.map((r) => ({ ...r, day: r.exit_date })), ...opts.map((r) => ({ ...r, day: r.exit_day }))];
  return { holdings, realisedToday: Math.round(pnl(closed, today)), realisedWeek: Math.round(pnl(closed, week)), correlations: {}, sources: ["agent_stock_positions", "agent_positions"] };
}

async function sectors(symbols: string[]): Promise<Map<string, string>> {
  if (!symbols.length) return new Map();
  const sql = await db();
  const rows = await sql<{ symbol: string; industry: string }[]>`SELECT DISTINCT ON (symbol) symbol, industry FROM index_constituents WHERE symbol = ANY(${symbols}) AND industry IS NOT NULL ORDER BY symbol, (index_key = 'NIFTY 500') DESC`.catch(() => []);
  return new Map(rows.map((r) => [r.symbol, r.industry]));
}

export type ScoredOpportunity = { opportunity: FuturesOpportunity; score: (ScoreResult & { riskVerdict: string; riskCapped: boolean }) | null; risk: XRiskResult | null; note: string | null };
export type XRiskView = { brief: FuturesBrief; config: RiskConfig; configSaved: boolean; portfolio: PortfolioState & { sources: string[] }; scored: ScoredOpportunity[]; generatedAt: string };

/** Futures opportunities of one F&O underlying, scored with the futures model and checked by XRisk. */
export async function scoredFutures(userId: number, symbol: string, now = new Date()): Promise<XRiskView | { error: string }> {
  const sym = symbol.trim().toUpperCase();
  const src = serverSources(userId, now);
  const ctx = new ResearchContext({ symbol: sym, assetClass: UNDERLYING_INDEX[sym] ? "index" : "equity" }, src, now);
  const g = agentGate();
  const brief = await futuresResearch(ctx, g.actionable, g.personalized);
  if ("error" in brief) return brief;
  const [{ config, saved }, portfolio, bars] = await Promise.all([loadRiskConfig(userId), portfolioState(userId, now), ctx.bars(brief.series)]);
  const b = bars.value;
  // Correlation with each held stock (60 sessions of daily returns).
  const held = [...new Set(portfolio.holdings.map((h) => h.instrument.replace(/ option$/, "")))].filter((s) => s !== sym);
  for (const h of held) {
    const hb = await src.dailyBars(`NSE:${h}`).catch(() => null);
    portfolio.correlations[h] = hb?.value?.length ? correlation(b, hb.value) : null;
  }
  const last = b.length - 1;
  const atrPct = last >= 14 ? Math.round((atrAt(b, last) / b[last].c) * 10000) / 100 : null;
  const turnover = b.slice(-20).map((x) => x.c * (x.v ?? 0)).sort((x, y) => x - y);
  const medianTurnover = turnover.length && turnover.some((x) => x > 0) ? turnover[Math.floor(turnover.length / 2)] : null;
  const reg = b.length >= 60 ? detectRegime({ high: b.map((x) => x.h), low: b.map((x) => x.l), close: b.map((x) => x.c), volume: b.map((x) => x.v ?? 0), periodsPerYear: 252, asOf: new Date(b[last].t * 1000).toISOString() }) : null;
  const regimeLean = reg && "direction" in reg ? (reg.direction > 0.3 ? "bullish" : reg.direction < -0.3 ? "bearish" : "neutral") : null;
  const stale = brief.provenance.filter((p) => p.freshness === "stale" || p.validation === "invalid").map((p) => `${p.source} data is ${p.freshness === "stale" ? "stale" : "invalid"}.`);
  const blocking = [...brief.verification.blocking, ...stale];
  const sector = (await sectors([sym])).get(sym) ?? null;
  const profiles = { swing: await profileResearch(ctx, "swing", now).catch(() => null), positional: await profileResearch(ctx, "positional", now).catch(() => null) };

  const scored = brief.opportunities.map((o): ScoredOpportunity => {
    const prof = profiles[o.horizon];
    if (!o.side || !prof) return { opportunity: o, score: null, risk: null, note: o.side ? "No technical profile for this horizon." : "No direction: nothing to score." };
    const pos = brief.contracts[0]?.positioning ?? null;
    const engine = brief.engineStatus;
    const parts = partsFromProfile(prof, o.side, {
      rewardRisk: o.rewardRisk, atrPct, atrBand: [0.8, 3.5],
      positioning: pos && pos.label !== "no change" ? { lean: pos.lean ?? "neutral" } : null,
      futures: engine ? { value: engine === "QUALIFIED" ? 1 : engine === "WATCHLIST" ? 0.5 : 0, reason: `futures engine ${engine}` } : null,
      regimeLean,
    });
    const levels = o.entryTrigger !== null && o.stop !== null;
    const gap = levels ? worstGap(b, last, o.side === "LONG" ? "long" : "short") : null;
    const risk = levels && o.contract ? xrisk({
      instrument: o.contract.id, kind: "future", side: o.side, entry: o.entryTrigger!, stop: o.stop!, targets: o.targets.map((t) => t.price),
      lotSize: o.contract.lot, marginPerLot: null, spreadPct: null, medianTurnover, worstGapPct: gap?.pct ?? null, slippagePct: 0.05,
      sector, events: o.contract.daysToExpiry <= 2 ? [`expiry in ${o.contract.daysToExpiry} days`] : [],
    }, config, portfolio) : null;
    const base = scoreOpportunity("futures", parts, { blocking });
    return { opportunity: o, score: withRisk(withStatus(base, o.status === "qualified"), risk ? risk.verdict : "blocked"), risk, note: risk ? null : "Levels are withheld or missing, so XRisk cannot size the trade: the score is blocked." };
  });
  return { brief, config, configSaved: saved, portfolio, scored, generatedAt: now.toISOString() };
}
