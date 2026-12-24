import "server-only";
import { db } from "../../db";
import { shadowAfter, shadowIndicators } from "../../quant/shadow.ts";
import { dailyBars } from "../../intelligence/market-data/data";
import { getQuotes } from "../../brokers/quotes";
import { CONSTITUENT_FILES, getConstituents } from "../../constituents";
import { istDate, istHm } from "../payoff.ts";
import { esc, LEVEL_ICON, sendTelegram, telegramConfigured } from "../telegram";
import {
  allowedHorizon, buildStockPlan, DEFAULT_SIZING, HORIZON_LABEL, probAbove, scenarios, scoreStock, stockConviction, stockMetrics,
  type Bar, type Horizon, type Sizing, type StockMetrics, type StockPlan, type StockScore,
} from "./engine.ts";
import { explainMetrics, planGuide, type GuideItem, type MetricNote } from "./explain.ts";
import { claudeConfigured, llmError, research, reviewStock, type Research, type StockVerdict } from "./research";
import { defaultStockLevels, evaluateStock, type StockAdvice, type StockAlert } from "./rules.ts";
import * as archive from "../archive/hooks.ts";
import { agentModel } from "../llm";

// Equity Agent (admin-only): analyse a stock for a 3-month buy (12 months only at conviction ≥ 90),
// track the stocks you bought and alert exits, and a daily scan of your chosen indices / sectors / stocks.

const NIFTY = "NSEIDX:NIFTY 50";
const r2 = (v: number) => Math.round(v * 100) / 100;

// ------------------------------------------------------------------ settings
export type EquitySettings = {
  scan: { enabled: boolean; pausedUntil: string | null; indices: string[]; sectors: string[]; stocks: string[]; time: string; claude: boolean; maxClaude: number };
  sizing: Sizing;
  telegram: { ideas: boolean; minConviction: number; exits: boolean; warnings: boolean; digest: boolean };
};
export type EquityScanRow = {
  symbol: string; name: string; sector: string | null; price: number; score: number; action: StockPlan["action"]; conviction: number;
  ret6m: number | null; rs6m: number | null; fromHigh52: number; summary: string;
  entryLow?: number; entryHigh?: number; stopLoss?: number; target1?: number; target2?: number; qty?: number;
  claude?: { verdict: StockVerdict["verdict"]; confidence: number; horizon: Horizon; headline: string } | { error: string };
};
export type EquityJob = { id: number; scheduled: boolean; send: boolean; queue: string[]; rows: EquityScanRow[]; total: number; claudeUsed: number; startedAt: number };
export type EquityState = {
  lastScanDate?: string;
  lastMonitorAt?: number;
  job?: EquityJob | null;
  lastScan?: { at: number; scheduled: boolean; total: number; rows: EquityScanRow[] } | null;
  sent?: Record<string, number>;
  lastCron?: { at: number; note: string };
};

export const DEFAULT_EQUITY: EquitySettings = {
  scan: { enabled: false, pausedUntil: null, indices: ["NIFTY 100"], sectors: [], stocks: [], time: "09:45", claude: true, maxClaude: 3 },
  sizing: DEFAULT_SIZING,
  telegram: { ideas: true, minConviction: 80, exits: true, warnings: true, digest: true },
};

export async function getEquity(userId: number): Promise<{ cfg: EquitySettings; state: EquityState }> {
  const sql = await db();
  const [r] = await sql<{ e: Partial<EquitySettings> | null; st: EquityState | null }[]>`
    SELECT settings->'equity' AS e, settings->'equityState' AS st FROM agent_settings WHERE user_id = ${userId}`;
  const e = r?.e ?? {};
  return {
    cfg: {
      scan: { ...DEFAULT_EQUITY.scan, ...(e.scan ?? {}) },
      sizing: { ...DEFAULT_EQUITY.sizing, ...(e.sizing ?? {}) },
      telegram: { ...DEFAULT_EQUITY.telegram, ...(e.telegram ?? {}) },
    },
    state: r?.st ?? {},
  };
}

export async function saveEquity(userId: number, cfg: EquitySettings) {
  const sql = await db();
  await sql`INSERT INTO agent_settings (user_id, settings, updated_at) VALUES (${userId}, ${sql.json({ equity: cfg } as never)}, now())
            ON CONFLICT (user_id) DO UPDATE SET settings = agent_settings.settings || EXCLUDED.settings, updated_at = now()`;
}

export async function patchEquityState(userId: number, patch: Partial<EquityState>) {
  const sql = await db();
  await sql`INSERT INTO agent_settings (user_id, settings, updated_at) VALUES (${userId}, ${sql.json({ equityState: patch } as never)}, now())
            ON CONFLICT (user_id) DO UPDATE SET
              settings = jsonb_set(agent_settings.settings, '{equityState}', COALESCE(agent_settings.settings->'equityState', '{}'::jsonb) || ${sql.json(patch as never)}),
              updated_at = now()`;
}

/** Saves scan progress only if this job is still the active one (Stop/Cancel can't be undone by a late batch). */
async function saveJobIfCurrent(userId: number, job: EquityJob) {
  const sql = await db();
  const r = await sql`UPDATE agent_settings SET settings = jsonb_set(settings, '{equityState,job}', ${sql.json(job as never)}), updated_at = now()
     WHERE user_id = ${userId} AND settings->'equityState'->'job'->>'id' = ${String(job.id)}`;
  return r.count > 0;
}

export function equityRunState(scan: EquitySettings["scan"], today: string): { state: "running" | "stopped" | "paused"; label: string } {
  if (!scan.enabled) return { state: "stopped", label: "Stopped" };
  if (scan.pausedUntil && scan.pausedUntil >= today) return { state: "paused", label: `Paused until ${scan.pausedUntil}` };
  return { state: "running", label: `Running: daily at ${scan.time} IST` };
}

// ------------------------------------------------------------------ universe (indices, sectors, stocks)
export type EquityUniverse = { indices: string[]; sectors: { sector: string; stocks: { symbol: string; name: string }[] }[] };
const g = globalThis as unknown as { __eqUniverse?: { at: number; v: EquityUniverse } };

export async function equityUniverse(): Promise<EquityUniverse> {
  const hit = g.__eqUniverse;
  if (hit && Date.now() - hit.at < 3600_000) return hit.v;
  const n500 = await getConstituents("NIFTY 500").catch(() => []);
  const by = new Map<string, { symbol: string; name: string }[]>();
  for (const c of n500) {
    const k = c.industry ?? "Other";
    if (!by.has(k)) by.set(k, []);
    by.get(k)!.push({ symbol: c.symbol, name: c.name });
  }
  const v: EquityUniverse = {
    indices: [...Object.keys(CONSTITUENT_FILES), "SENSEX"],
    sectors: [...by.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([sector, stocks]) => ({ sector, stocks })),
  };
  if (n500.length) g.__eqUniverse = { at: Date.now(), v };
  return v;
}

export async function resolveEquitySelection(sel: { indices: string[]; sectors: string[]; stocks: string[] }): Promise<string[]> {
  const out = new Set<string>();
  for (const i of sel.indices) for (const c of await getConstituents(i).catch(() => [])) out.add(c.symbol);
  if (sel.sectors.length) {
    const u = await equityUniverse();
    for (const s of sel.sectors) for (const st of u.sectors.find((x) => x.sector === s)?.stocks ?? []) out.add(st.symbol);
  }
  for (const s of sel.stocks) out.add(s.toUpperCase().trim());
  return [...out].filter(Boolean);
}

// ------------------------------------------------------------------ data
async function stockMeta(symbol: string) {
  const sql = await db();
  const [i] = await sql<{ token: string | null; breeze_code: string | null; name: string | null }[]>`
    SELECT token, breeze_code, name FROM instruments WHERE exchange = 'NSE' AND symbol = ${symbol} AND active LIMIT 1`;
  const [c] = await sql<{ name: string | null; industry: string | null }[]>`
    SELECT name, industry FROM index_constituents WHERE symbol = ${symbol} AND industry IS NOT NULL ORDER BY (index_key = 'NIFTY 500') DESC LIMIT 1`;
  return { token: i?.token ?? null, breezeCode: i?.breeze_code ?? null, name: c?.name ?? i?.name ?? symbol, sector: c?.industry ?? null, listed: Boolean(i) };
}

async function livePrices(userId: number, symbols: string[]): Promise<{ prices: Record<string, number>; broker: string | null }> {
  if (!symbols.length) return { prices: {}, broker: null };
  const sql = await db();
  const ins = await sql<{ symbol: string; token: string | null; breeze_code: string | null }[]>`
    SELECT DISTINCT ON (symbol) symbol, token, breeze_code FROM instruments WHERE exchange = 'NSE' AND active AND symbol IN ${sql(symbols)}`;
  const q = await getQuotes(userId, ins.map((r) => ({ key: r.symbol, kind: "stock" as const, symbol: r.symbol, token: r.token, breezeCode: r.breeze_code })), { maxCalls: 25, concurrency: 4 }).catch(() => null);
  const prices: Record<string, number> = {};
  for (const [k, v] of Object.entries(q?.quotes ?? {})) if (v.ltp > 0) prices[k] = v.ltp;
  return { prices, broker: q?.brokerName ?? null };
}

/** Daily bars for many stocks in one query (about 15 months each). */
async function barsFor(symbols: string[]): Promise<Map<string, Bar[]>> {
  const out = new Map<string, Bar[]>();
  if (!symbols.length) return out;
  const sql = await db();
  const rows = await sql<{ series: string; d: Date; o: number; h: number; l: number; c: number; v: number }[]>`
    SELECT series, d, o, h, l, c, v FROM candles WHERE series IN ${sql(symbols.map((s) => `NSE:${s}`))} AND d > now() - interval '460 days' ORDER BY series, d`;
  for (const r of rows) {
    const k = r.series.slice(4);
    if (!out.has(k)) out.set(k, []);
    out.get(k)!.push({ t: r.d.getTime() / 1000, o: r.o, h: r.h, l: r.l, c: r.c, v: r.v });
  }
  // Shadow validation (4.1A.2.6, shadow mode only): a few stocks per load, each at most once per cooldown.
  let shadowed = 0;
  for (const [sym, bars] of out) {
    if (shadowed >= 3) break;
    if (shadowAfter("indicators", `NSE:${sym}|1D`, (q) => shadowIndicators(q, `NSE:${sym}`, "1D", bars.slice(-300)))) shadowed++;
  }
  return out;
}

const sma = (closes: number[], n: number) => closes.map((_, i) => (i + 1 < n ? null : r2(closes.slice(i + 1 - n, i + 1).reduce((a, b) => a + b, 0) / n)));

// ------------------------------------------------------------------ single-stock analysis
export type StockAnalysis = {
  symbol: string; name: string; sector: string | null;
  price: number; priceSource: string; asOf: string;
  metrics: StockMetrics; score: StockScore; plan: StockPlan; conviction: number; horizon: Horizon;
  notes: MetricNote[]; guide: GuideItem[];
  scenarios: { movePct: number; price: number; pnl: number }[];
  odds: { label: string; pct: number }[];
  chart: { t: number; c: number; dma50: number | null; dma200: number | null }[];
  verdict: StockVerdict | null; claudeError: string | null; research: Research | null;
};

export async function analyseStock(userId: number, raw: string, opts: { useClaude?: boolean; fresh?: boolean } = {}): Promise<StockAnalysis> {
  const symbol = raw.toUpperCase().replace(/^NSE:/, "").trim();
  if (!/^[A-Z0-9&\-]{1,20}$/.test(symbol)) throw new Error("Give an NSE symbol, e.g. RELIANCE");
  const sql = await db();
  const [meta, sb, ib, { cfg }] = await Promise.all([stockMeta(symbol), dailyBars(sql, `NSE:${symbol}`, 500), dailyBars(sql, NIFTY, 500), getEquity(userId)]);
  const bars = sb.value;
  if (bars.length < 60) throw new Error(`${symbol}: not enough daily price history (${bars.length} days). Is it an NSE-listed equity?`);
  const live = await livePrices(userId, [symbol]).catch(() => ({ prices: {} as Record<string, number>, broker: null }));
  const lp = live.prices[symbol] ?? null;
  const m = stockMetrics(bars, ib.value, lp)!;
  const s = scoreStock(m);
  let plan = buildStockPlan(m, s, bars, { horizon: "3m", sizing: cfg.sizing });

  let verdict: StockVerdict | null = null;
  let claudeError: string | null = null;
  let brief: Research | null = null;
  if (opts.useClaude !== false) {
    if (!claudeConfigured()) claudeError = llmError(null);
    else {
      try {
        brief = await research(symbol, meta.name, meta.sector, opts.fresh);
        verdict = await reviewStock({
          stock: { symbol, name: meta.name, sector: meta.sector, price: m.price, date: istDate(new Date()) },
          metrics: m, technical_score: s, rule_plan: plan, research_brief: brief.brief,
        });
      } catch (e) {
        claudeError = llmError(e);
      }
    }
  }
  const conviction = stockConviction(s.total, verdict);
  const horizon = allowedHorizon(verdict?.horizon ?? "3m", conviction);
  if (horizon === "12m") plan = buildStockPlan(m, s, bars, { horizon, sizing: cfg.sizing });

  const closes = bars.map((b) => b.c);
  const d50 = sma(closes, 50);
  const d200 = sma(closes, 200);
  const chart = bars.map((b, i) => ({ t: b.t, c: b.c, dma50: d50[i], dma200: d200[i] })).slice(-260);
  const entry = plan.entryLow && plan.entryHigh ? (plan.entryLow + plan.entryHigh) / 2 : m.price;
  const days = horizon === "12m" ? 252 : 63;
  const odds = plan.action === "BUY" && plan.target1 && plan.target2 && plan.stopLoss
    ? [
        { label: `Reaches T1 before the stop (random-walk model)`, pct: plan.oddsT1BeforeStop ?? 0 },
        { label: `Ends the ${HORIZON_LABEL[horizon]} above T1 ₹${plan.target1}`, pct: Math.round(probAbove(entry, plan.target1, m.volAnnual, days) * 100) },
        { label: `Ends the ${HORIZON_LABEL[horizon]} above your buy price`, pct: Math.round(probAbove(entry, entry, m.volAnnual, days) * 100) },
        { label: `Ends the ${HORIZON_LABEL[horizon]} below the stop ₹${plan.stopLoss}`, pct: Math.round((1 - probAbove(entry, plan.stopLoss, m.volAnnual, days)) * 100) },
      ]
    : [];
  return {
    symbol, name: meta.name, sector: meta.sector,
    price: m.price, priceSource: lp ? `live (${live.broker})` : `last close ${istDate(new Date(bars[bars.length - 1].t * 1000))}`,
    asOf: new Date().toISOString(),
    metrics: m, score: s, plan, conviction, horizon,
    notes: explainMetrics(symbol, m), guide: planGuide(symbol, plan, m),
    scenarios: scenarios(r2(entry), plan.qty || 1), odds, chart,
    verdict, claudeError, research: brief,
  };
}

// ------------------------------------------------------------------ holdings
export type StockHolding = {
  id: number; symbol: string; qty: number; entryPrice: number; entryDate: string; horizon: Horizon;
  stopLoss: number; initialSl: number; target1: number; target2: number; status: "OPEN" | "CLOSED";
  hwm: number | null; t1Hit: boolean; lastPrice: number | null; lastUpdate: string | null;
  exitPrice: number | null; exitDate: string | null; notes: string; advice: StockAdvice | null; entryIndex: number | null;
  alerted: Record<string, number>;
};
type Row = {
  id: string; symbol: string; qty: number; entry_price: number; entry_date: Date; horizon: Horizon; stop_loss: number; initial_sl: number;
  target1: number; target2: number; status: "OPEN" | "CLOSED"; hwm: number | null; t1_hit: boolean; last_price: number | null; last_update: Date | null;
  exit_price: number | null; exit_date: Date | null; notes: string; advice: StockAdvice | null; entry_index: number | null; alerted: Record<string, number> | null;
};
const ymd = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);
const toHolding = (r: Row): StockHolding => ({
  id: Number(r.id), symbol: r.symbol, qty: r.qty, entryPrice: r.entry_price, entryDate: ymd(r.entry_date)!, horizon: r.horizon,
  stopLoss: r.stop_loss, initialSl: r.initial_sl, target1: r.target1, target2: r.target2, status: r.status, hwm: r.hwm, t1Hit: r.t1_hit,
  lastPrice: r.last_price, lastUpdate: r.last_update?.toISOString() ?? null, exitPrice: r.exit_price, exitDate: ymd(r.exit_date),
  notes: r.notes, advice: r.advice, entryIndex: r.entry_index, alerted: r.alerted ?? {},
});

export async function listHoldings(userId: number, status?: "OPEN" | "CLOSED"): Promise<StockHolding[]> {
  const sql = await db();
  const rows = await sql<Row[]>`SELECT * FROM agent_stock_positions WHERE user_id = ${userId} ${status ? sql`AND status = ${status}` : sql``}
                                ORDER BY status = 'OPEN' DESC, id DESC LIMIT 200`;
  return rows.map(toHolding);
}
async function getHolding(userId: number, id: number) {
  const sql = await db();
  const [r] = await sql<Row[]>`SELECT * FROM agent_stock_positions WHERE user_id = ${userId} AND id = ${id}`;
  return r ? toHolding(r) : null;
}

export type BuyInput = { symbol: string; qty: number; entryPrice?: number | null; entryDate?: string | null; horizon?: Horizon; stopLoss?: number | null; target1?: number | null; target2?: number | null; notes?: string };

export async function buyStock(userId: number, inp: BuyInput): Promise<{ holding: StockHolding; warning?: string }> {
  const symbol = inp.symbol.toUpperCase().replace(/^NSE:/, "").trim();
  if (!symbol) throw new Error("Symbol is required.");
  if (!(inp.qty > 0) || !Number.isInteger(inp.qty)) throw new Error("Quantity must be a whole number of shares.");
  const sql = await db();
  let price = inp.entryPrice ?? null;
  if (!price) {
    const live = await livePrices(userId, [symbol]).catch(() => null);
    price = live?.prices[symbol] ?? null;
    if (!price) {
      const b = await dailyBars(sql, `NSE:${symbol}`, 1);
      price = b.value.at(-1)?.c ?? null;
    }
    if (!price) throw new Error(`No price for ${symbol}: give the buy price.`);
  }
  price = r2(price);
  const horizon: Horizon = inp.horizon === "12m" ? "12m" : "3m";
  const d = defaultStockLevels(price, horizon);
  const stop = inp.stopLoss ?? d.stopLoss;
  const t1 = inp.target1 ?? d.target1;
  const t2 = inp.target2 ?? Math.max(d.target2, t1);
  if (!(stop < price && price < t1 && t1 <= t2)) throw new Error("Levels must satisfy stop-loss < buy price < target 1 ≤ target 2.");
  const entryDate = inp.entryDate && /^\d{4}-\d{2}-\d{2}$/.test(inp.entryDate) ? inp.entryDate : istDate(new Date());
  // NIFTY close on (or just before) the buy date, so "lagging the NIFTY" compares like with like.
  // Unknown if our history doesn't reach back that far (then that check is skipped).
  const [ix] = await sql<{ c: number }[]>`
    SELECT c FROM candles WHERE series = ${NIFTY} AND d <= ${entryDate} AND d >= ${entryDate}::date - 7 ORDER BY d DESC LIMIT 1`;
  const nifty = ix?.c ?? null;
  const [r] = await sql<Row[]>`
    INSERT INTO agent_stock_positions (user_id, symbol, qty, entry_price, entry_date, horizon, stop_loss, initial_sl, target1, target2, hwm, notes, entry_index)
    VALUES (${userId}, ${symbol}, ${inp.qty}, ${price}, ${entryDate}, ${horizon}, ${stop}, ${stop}, ${t1}, ${t2}, ${price}, ${inp.notes ?? ""}, ${nifty})
    RETURNING *`;
  const holding = toHolding(r);
  const warning = horizon === "12m" ? "12-month holds are meant only for conviction ≥ 90 ideas; the agent will still alert stops and trend breaks." : undefined;
  await stockAlert(userId, holding, "info", "logged", `Tracking ${symbol}: ${inp.qty} @ ₹${price} · SL ₹${stop} · T1 ₹${t1} · T2 ₹${t2} · ${HORIZON_LABEL[horizon]}`);
  await archive.archiveBuyStock(userId, holding);
  return { holding, warning };
}

export async function updateHolding(userId: number, id: number, f: { stopLoss?: number | null; target1?: number | null; target2?: number | null; notes?: string | null; horizon?: Horizon | null }) {
  const h = await getHolding(userId, id);
  if (!h) throw new Error(`No stock holding #${id}`);
  const stop = f.stopLoss ?? h.stopLoss;
  const t1 = f.target1 ?? h.target1;
  const t2 = f.target2 ?? Math.max(h.target2, t1);
  if (!(t1 <= t2)) throw new Error("Target 1 must be ≤ target 2.");
  const sql = await db();
  await sql`UPDATE agent_stock_positions SET stop_loss = ${stop}, target1 = ${t1}, target2 = ${t2},
              notes = ${f.notes ?? h.notes}, horizon = ${f.horizon ?? h.horizon} WHERE user_id = ${userId} AND id = ${id}`;
  const after = (await getHolding(userId, id))!;
  await archive.archiveHoldingEdit(userId, h, after);
  return after;
}

export async function sellStock(userId: number, id: number, exitPrice: number | null) {
  const h = await getHolding(userId, id);
  if (!h) throw new Error(`No stock holding #${id}`);
  if (h.status === "CLOSED") throw new Error(`#${id} is already closed.`);
  const px = exitPrice ?? h.lastPrice ?? h.entryPrice;
  const sql = await db();
  await sql`UPDATE agent_stock_positions SET status = 'CLOSED', exit_price = ${px}, exit_date = ${istDate(new Date())} WHERE user_id = ${userId} AND id = ${id}`;
  const pnl = (px - h.entryPrice) * h.qty;
  await stockAlert(userId, h, "info", "closed", `Closed ${h.symbol} #${id} at ₹${px}: P&L ₹${Math.round(pnl).toLocaleString("en-IN")} (${(((px / h.entryPrice) - 1) * 100).toFixed(1)}%).`);
  await archive.archiveSellStock(userId, h, px);
  return { ...(await getHolding(userId, id))!, pnl: Math.round(pnl) };
}

export async function deleteHolding(userId: number, id: number) {
  const h = await getHolding(userId, id);
  if (h && h.status === "OPEN") await archive.archivePositionRetracted(userId, "equity", id, "deleted on the web");
  const sql = await db();
  await sql`DELETE FROM agent_stock_positions WHERE user_id = ${userId} AND id = ${id}`;
}

// ------------------------------------------------------------------ alerts
export async function stockAlert(userId: number, h: StockHolding | null, level: StockAlert["level"], code: string, message: string) {
  const sql = await db();
  await sql`INSERT INTO agent_alerts (user_id, position_id, level, code, message) VALUES (${userId}, NULL, ${level}, ${`stock:${code}`}, ${(h ? `${h.symbol} #${h.id}: ` : "") + message})`;
  if (!telegramConfigured()) return;
  const { cfg } = await getEquity(userId);
  if (level === "exit" ? !cfg.telegram.exits : level === "warn" ? !cfg.telegram.warnings : code !== "logged" && code !== "closed") return;
  const head = `${LEVEL_ICON[level]} <b>STOCK ${level.toUpperCase()}</b>` + (h ? ` · <b>${esc(h.symbol)}</b> <i>(#${h.id})</i>` : "");
  const line = h && h.lastPrice ? `\nPrice ₹${h.lastPrice} · buy ₹${h.entryPrice} · SL ₹${h.stopLoss} · P&amp;L ₹${Math.round((h.lastPrice - h.entryPrice) * h.qty).toLocaleString("en-IN")}` : "";
  await sendTelegram(`${head}\n${esc(message)}${line}`);
}

export async function listStockAlerts(userId: number, limit = 100) {
  const sql = await db();
  const rows = await sql<{ id: string; ts: Date; level: StockAlert["level"]; code: string; message: string }[]>`
    SELECT id, ts, level, code, message FROM agent_alerts WHERE user_id = ${userId} AND code LIKE 'stock:%' ORDER BY id DESC LIMIT ${limit}`;
  return rows.map((r) => ({ id: Number(r.id), ts: r.ts.toISOString(), level: r.level, code: r.code.slice(6), message: r.message }));
}

// ------------------------------------------------------------------ monitor
const REPEAT_DAILY = new Set(["sl_hit", "time_up", "t2_hit"]);

/** Re-checks every open holding: live price (or last close), trailing stop, targets, trend breaks, time limit. */
export async function runStockMonitor(userId: number) {
  const open = await listHoldings(userId, "OPEN");
  if (!open.length) return [];
  const syms = [...new Set(open.map((h) => h.symbol))];
  const sql = await db();
  const [live, bars, nifty] = await Promise.all([
    livePrices(userId, syms).catch(() => ({ prices: {} as Record<string, number>, broker: null })),
    barsFor(syms),
    dailyBars(sql, NIFTY, 300),
  ]);
  const niftyNow = nifty.value.at(-1)?.c ?? null;
  const today = istDate(new Date());
  const out: { id: number; symbol: string; action: string; alerts: number }[] = [];
  for (const h of open) {
    const b = bars.get(h.symbol) ?? [];
    const raw = live.prices[h.symbol] ?? b.at(-1)?.c;
    if (!raw) {
      out.push({ id: h.id, symbol: h.symbol, action: "no price", alerts: 0 });
      continue;
    }
    const price = r2(raw);
    const m = b.length >= 60 ? stockMetrics(b, nifty.value, live.prices[h.symbol] ?? null) : null;
    const adv = evaluateStock(h, price, m, today, niftyNow);
    await archive.archiveStockDecision(userId, h, adv, price, adv.alerts.map((a) => a.message));
    const alerted = { ...h.alerted };
    const fresh: StockAlert[] = [];
    for (const a of adv.alerts) {
      const last = alerted[a.code];
      if (last && !(REPEAT_DAILY.has(a.code) && Date.now() - last > 20 * 3600_000)) continue;
      alerted[a.code] = Date.now();
      fresh.push(a);
    }
    await sql`UPDATE agent_stock_positions SET last_price = ${price}, last_update = now(), hwm = ${adv.hwm}, t1_hit = ${adv.t1Hit},
                stop_loss = ${adv.stopLoss}, advice = ${sql.json(adv as never)}, alerted = ${sql.json(alerted as never)}
              WHERE user_id = ${userId} AND id = ${h.id}`;
    const updated = { ...h, lastPrice: price, stopLoss: adv.stopLoss, hwm: adv.hwm, t1Hit: adv.t1Hit };
    for (const a of fresh) await stockAlert(userId, updated, a.level, a.code, a.message);
    out.push({ id: h.id, symbol: h.symbol, action: adv.action, alerts: fresh.length });
  }
  return out;
}

// ------------------------------------------------------------------ daily scan
/** Phase 1 (fast, no Claude): prefilter on the screener snapshot, then the full engine on the survivors. */
export async function startEquityScan(userId: number, opts: { scheduled: boolean; send: boolean; symbols?: string[]; prefilter?: boolean }): Promise<EquityJob> {
  const { cfg } = await getEquity(userId);
  const sel = opts.symbols?.length ? opts.symbols.map((s) => s.toUpperCase()) : await resolveEquitySelection(cfg.scan);
  if (!sel.length) throw new Error("Nothing selected to scan: pick indices, sectors or stocks first.");
  const sql = await db();
  // Long-term uptrend and enough liquidity (≥ ₹2 Cr a day). Explicitly chosen single stocks always pass.
  const snap = await sql<{ symbol: string; ret60: number | null }[]>`
    SELECT symbol, ret60 FROM screener_snapshot
     WHERE symbol IN ${sql(sel)} AND close > ema200 AND ema50 > ema200 AND close * avg_vol20 >= 20000000
     ORDER BY ret60 DESC NULLS LAST LIMIT 80`;
  const pick = new Set(snap.map((r) => r.symbol));
  // Hand-picked stocks always get scored; a whole index passed as symbols (prefilter) goes through the filter.
  if (!opts.prefilter) for (const s of opts.symbols ?? []) pick.add(s.toUpperCase());
  for (const s of cfg.scan.stocks) if (sel.includes(s)) pick.add(s);
  const syms = [...pick].slice(0, 600); // a whole NIFTY 500 hand-picked selection fits
  const [bars, nifty] = await Promise.all([barsFor(syms), dailyBars(sql, NIFTY, 300)]);
  const meta = await sql<{ symbol: string; name: string; industry: string | null }[]>`
    SELECT DISTINCT ON (symbol) symbol, name, industry FROM index_constituents WHERE symbol IN ${sql(syms.length ? syms : ["-"])} ORDER BY symbol, (index_key = 'NIFTY 500') DESC`;
  const mm = new Map(meta.map((r) => [r.symbol, r]));
  const rows: EquityScanRow[] = [];
  for (const sym of syms) {
    const b = bars.get(sym) ?? [];
    const m = b.length >= 60 ? stockMetrics(b, nifty.value) : null;
    if (!m) continue;
    const s = scoreStock(m);
    const p = buildStockPlan(m, s, b, { sizing: cfg.sizing });
    rows.push({
      symbol: sym, name: mm.get(sym)?.name ?? sym, sector: mm.get(sym)?.industry ?? null, price: m.price, score: s.total, action: p.action,
      conviction: stockConviction(s.total, null), ret6m: m.ret6m, rs6m: m.rs6m, fromHigh52: m.fromHigh52, summary: p.summary,
      entryLow: p.entryLow, entryHigh: p.entryHigh, stopLoss: p.stopLoss, target1: p.target1, target2: p.target2, qty: p.qty,
    });
  }
  rows.sort((a, b) => (a.action === "BUY" ? 0 : 1) - (b.action === "BUY" ? 0 : 1) || b.score - a.score);
  const queue = cfg.scan.claude && claudeConfigured() ? rows.filter((r) => r.action === "BUY").slice(0, Math.max(0, cfg.scan.maxClaude)).map((r) => r.symbol) : [];
  const job: EquityJob = { id: Date.now(), scheduled: opts.scheduled, send: opts.send, queue, rows, total: sel.length, claudeUsed: 0, startedAt: Date.now() };
  await patchEquityState(userId, { job });
  return job;
}

/** Phase 2: Claude research + verdict for the top BUY candidates, one at a time, then finish. */
export async function advanceEquityScan(userId: number, deadline: number) {
  const { state } = await getEquity(userId);
  let job = state.job;
  if (!job) return { done: true, note: "no scan running" };
  while (job.queue.length && Date.now() + 150_000 < deadline) {
    const sym = job.queue[0];
    let claude: EquityScanRow["claude"];
    try {
      const a = await analyseStock(userId, sym, { useClaude: true });
      claude = a.verdict ? { verdict: a.verdict.verdict, confidence: a.verdict.confidence, horizon: a.horizon, headline: a.verdict.headline } : { error: a.claudeError ?? "no verdict" };
      const row = job.rows.find((r) => r.symbol === sym);
      if (row) Object.assign(row, { claude, conviction: a.conviction });
    } catch (e) {
      const row = job.rows.find((r) => r.symbol === sym);
      if (row) row.claude = { error: (e as Error).message };
    }
    job = { ...job, queue: job.queue.slice(1), claudeUsed: job.claudeUsed + 1 };
    if (!(await saveJobIfCurrent(userId, job))) return { done: true, note: "cancelled" };
  }
  if (job.queue.length) return { done: false, left: job.queue.length };
  return finishEquityScan(userId, job);
}

async function finishEquityScan(userId: number, job: EquityJob) {
  const { cfg, state } = await getEquity(userId);
  const sql = await db();
  const r = await sql`UPDATE agent_settings SET settings = jsonb_set(jsonb_set(settings, '{equityState,job}', 'null'::jsonb), '{equityState,lastScan}', ${sql.json({ at: Date.now(), scheduled: job.scheduled, total: job.total, rows: job.rows } as never)})
     WHERE user_id = ${userId} AND settings->'equityState'->'job'->>'id' = ${String(job.id)}`;
  if (!r.count) return { done: true, note: "cancelled" };
  let sentN = 0;
  const sentNow = new Set<string>();
  if (job.send && telegramConfigured()) {
    const sent = { ...(state.sent ?? {}) };
    const ideas = job.rows.filter((x) => x.action === "BUY" && x.conviction >= cfg.telegram.minConviction && !(x.claude && "verdict" in x.claude && x.claude.verdict !== "BUY"))
      .filter((x) => !sent[x.symbol] || Date.now() - sent[x.symbol] > 7 * 86400_000);
    if (cfg.telegram.ideas) {
      for (const x of ideas.slice(0, 5)) {
        if ((await sendTelegram(ideaMessage(x))).ok) sentNow.add(x.symbol);
        sent[x.symbol] = Date.now();
        sentN++;
      }
    }
    if (cfg.telegram.digest) await sendTelegram(digestMessage(job, cfg));
    await patchEquityState(userId, { sent });
  }
  await archive.archiveEquityScan(userId, job, job.rows, sentNow, job.send && telegramConfigured() && cfg.telegram.ideas, agentModel());
  return { done: true, rows: job.rows.length, buys: job.rows.filter((x) => x.action === "BUY").length, sent: sentN };
}

export function ideaMessage(x: EquityScanRow) {
  const c = x.claude && "verdict" in x.claude ? x.claude : null;
  return [
    `📈 <b>STOCK IDEA · ${esc(x.symbol)}</b> <i>${esc(x.sector ?? "")}</i>`,
    `Conviction <b>${x.conviction}</b>/100 · score ${x.score} · ${c ? `Claude ${c.verdict} ${c.confidence}% · ${c.horizon === "12m" ? "12 months" : "3 months"}` : "price-based (no Claude)"}`,
    c ? `<i>${esc(c.headline)}</i>` : "",
    `Buy ₹${x.entryLow}–${x.entryHigh} · SL ₹${x.stopLoss} · T1 ₹${x.target1} · T2 ₹${x.target2} · ~${x.qty} shares`,
    `6m ${x.ret6m ?? "–"}% (vs NIFTY ${x.rs6m ?? "–"} pts) · ${x.fromHigh52}% from 52w high`,
    `Log it after buying: /stockbuy ${esc(x.symbol)} @${x.entryHigh} qty ${x.qty}`,
  ].filter(Boolean).join("\n");
}

function digestMessage(job: EquityJob, cfg: EquitySettings) {
  const buys = job.rows.filter((x) => x.action === "BUY");
  const top = buys.slice(0, 8).map((x) => `• <b>${esc(x.symbol)}</b> ${x.conviction} · ₹${x.price} · SL ₹${x.stopLoss}${x.claude && "verdict" in x.claude ? ` · Claude ${x.claude.verdict}` : ""}`);
  return [`🗂 <b>Equity scan</b>: ${job.total} in selection → ${job.rows.length} in uptrend → ${buys.length} BUY setups`, ...top,
    `<i>Ideas alerted at conviction ≥ ${cfg.telegram.minConviction}. Conviction is a strength score, not a win probability.</i>`].join("\n");
}

// ------------------------------------------------------------------ scheduler
async function equityLock(seconds: number) {
  const sql = await db();
  const [l] = await sql<{ name: string }[]>`
    INSERT INTO job_locks (name, until) VALUES ('equity-agent', now() + ${seconds} * interval '1 second')
    ON CONFLICT (name) DO UPDATE SET until = EXCLUDED.until WHERE job_locks.until < now() RETURNING name`;
  return Boolean(l);
}
async function equityUnlock() {
  const sql = await db();
  await sql`DELETE FROM job_locks WHERE name = 'equity-agent'`.catch(() => {});
}

/** Called from the agent cron (every minute, market hours): holdings every 15 min, the daily scan once a day. */
export async function equityCron(userId: number, budgetMs = 240_000) {
  const now = new Date();
  const { h, m } = istHm(now);
  const hm = `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
  if (!(await equityLock(Math.ceil(budgetMs / 1000) + 30))) return { note: "equity run in progress" };
  try {
    const deadline = Date.now() + budgetMs;
    const { cfg, state } = await getEquity(userId);
    let monitor: unknown = "not due";
    if (!state.lastMonitorAt || Date.now() - state.lastMonitorAt >= 15 * 60_000) {
      await patchEquityState(userId, { lastMonitorAt: Date.now() });
      monitor = await runStockMonitor(userId).catch((e) => ({ error: (e as Error).message }));
    }
    const today = istDate(now);
    const rs = equityRunState(cfg.scan, today);
    let scan: unknown = rs.label;
    if (state.job) {
      if (state.job.scheduled && rs.state !== "running") await cancelEquityScan(userId); // disabled or paused: archived as cancelled
      else scan = await advanceEquityScan(userId, deadline);
    } else if (rs.state === "running" && hm >= cfg.scan.time && state.lastScanDate !== today) {
      await patchEquityState(userId, { lastScanDate: today });
      await startEquityScan(userId, { scheduled: true, send: true });
      scan = await advanceEquityScan(userId, deadline);
    }
    const note = `holdings ${Array.isArray(monitor) ? monitor.length : JSON.stringify(monitor)}; scan ${typeof scan === "string" ? scan : JSON.stringify(scan)}`;
    await patchEquityState(userId, { lastCron: { at: Date.now(), note } });
    return { monitor, scan };
  } finally {
    await equityUnlock();
  }
}

/** Continues a started scan (Claude reviews) under the equity lock; used after a manual start. */
export async function continueEquityScan(userId: number, budgetMs = 240_000) {
  if (!(await equityLock(Math.ceil(budgetMs / 1000) + 30))) return { done: false, note: "another equity run is in progress; the scheduler will finish this scan" };
  try {
    return await advanceEquityScan(userId, Date.now() + budgetMs);
  } finally {
    await equityUnlock();
  }
}

export async function cancelEquityScan(userId: number) {
  const { state } = await getEquity(userId);
  await patchEquityState(userId, { job: null });
  if (state.job) await archive.archiveFailedRun(userId, "equity", "cancelled", state.job, "Equity scan cancelled before it finished.");
}

export const fmtHolding = (h: StockHolding) => {
  const px = h.lastPrice ?? h.entryPrice;
  const pnl = (px - h.entryPrice) * h.qty;
  return `<b>#${h.id} ${esc(h.symbol)}</b> ${h.qty} @ ₹${h.entryPrice} (${h.entryDate}, ${h.horizon === "12m" ? "12m" : "3m"})\n` +
    `₹${px} · SL ₹${h.stopLoss} · T1 ₹${h.target1}${h.t1Hit ? " ✅" : ""} · T2 ₹${h.target2}\n` +
    `P&amp;L ₹${Math.round(pnl).toLocaleString("en-IN")} (${((px / h.entryPrice - 1) * 100).toFixed(1)}%)${h.advice ? ` · <b>${h.advice.action}</b>` : ""}`;
};
