import "server-only";
import { db } from "../db";
import { getOptionChain, UNDERLYING_INDEX, type ChainResponse } from "../options/chain";
import { getBars } from "../chart-data";
import { buildPlan, chainMetrics, mathFor, midOf, slimRows, STYLES, technicals, type AgentChain, type Bar, type Plan, type Right, type Style } from "./engine.ts";
import { defaultLevels, evaluate, freshAlerts, type Level } from "./rules.ts";
import { istDate, istHm } from "./payoff.ts";
import type { TradeMath } from "./payoff.ts";
import * as store from "./store";
import { claudeConfigured, isLlmError, reviewPlan, reviewPosition, reviewStrategies, type ClaudeMonitor, type ClaudeReco, type ClaudeStrategyReview, type LlmError } from "./llm";
import { chunkLines, contractIdea, digestIdeaKeys, sendableIdeas, IDEA_MIN_CONVICTION, ideasDigest, strategyIdeas, withClaude, type ContractIdea, type StrategyIdea } from "./opportunities.ts";
import { esc, LEVEL_ICON, sendTelegram, telegramConfigured } from "./telegram";
import { attachAdvancedGreeks } from "./advanced-greeks.ts";
import { analyseContractPure, buyPop, verdictFor, type ContractAnalysis, type Side } from "./contract.ts";
import { router as quantRouter } from "../quant/router.ts";
import { shadowAfter, shadowIndicators, shadowOptions } from "../quant/shadow.ts";
import { agentWindow, conviction, resolveSelection, scanRunState, SCAN_BATCH } from "./scanplan.ts";
import { ruleStrength, type Stage } from "./research.ts";
import { getUniverse } from "./universe";
import { agentModel } from "./llm";
import * as archive from "./archive/hooks.ts";

// Orchestration for the Options Agent: live chain + candles from the user's broker, rule engine,
// Claude review, position monitoring, the scheduled scan and alerts (dashboard + Telegram).

export type ClaudePick = ClaudeReco & { tradeMath?: TradeMath; entryNote?: string };
export type ChainTableRow = { strike: number; atm: boolean; ce: CompactLeg | null; pe: CompactLeg | null };
type CompactLeg = {
  ltp: number | null; oi: number | null; oiChg: number | null; vol: number | null; iv: number | null; delta: number | null; theta: number | null;
  /** Model chance (%) a BUYER at the last price is in profit at expiry; a seller's is 100 − this. */
  pop: number | null;
  /** Rule-engine conviction (0–100) for buying / selling this contract, from the bias score. */
  convBuy: number; convSell: number;
};
export type AnalyseResult = {
  plan: Plan;
  claude: ClaudePick | LlmError | null;
  chain: ChainTableRow[];
  meta: { spotSource: string; broker: string | null; expiries: string[]; lotSize: number | null; asOf: string };
};

// ------------------------------------------------------------------ data loading
function toAgentChain(c: ChainResponse): AgentChain | null {
  if (!c.spot || !c.expiry) return null;
  const leg = (l: ChainResponse["rows"][number]["ce"]) =>
    l && { ltp: l.ltp, bid: l.bid, ask: l.ask, oi: l.oi, oiChange: l.oiChange, volume: l.volume, change: l.change, iv: l.iv, delta: l.delta, gamma: l.gamma, theta: l.theta, vega: l.vega };
  return { underlying: c.underlying, expiry: c.expiry, spot: c.spot, lotSize: c.lotSize, rows: c.rows.map((r) => ({ strike: r.strike, ce: leg(r.ce), pe: leg(r.pe) })) };
}

const daysUntil = (expiry: string, now = new Date()) => Math.round((Date.parse(`${expiry}T00:00:00Z`) - Date.parse(`${istDate(now)}T00:00:00Z`)) / 86400_000);

export class ExpiryMismatchError extends Error {}

export async function loadChain(userId: number, symbol: string, style: Style, expiry?: string): Promise<{ raw: ChainResponse; chain: AgentChain }> {
  let raw = await getOptionChain(userId, symbol.toUpperCase(), expiry);
  if (!raw) throw new Error(`${symbol.toUpperCase()} is not an F&O underlying (no option contracts found).`);
  // getOptionChain falls back to the nearest expiry when the requested one isn't listed (e.g. it has
  // passed, or was mistyped). Never let a different contract's prices stand in for the requested one.
  if (expiry && raw.expiry !== expiry) {
    throw new ExpiryMismatchError(
      expiry < istDate(new Date())
        ? `${symbol.toUpperCase()} ${expiry} has expired.`
        : `${symbol.toUpperCase()} has no ${expiry} expiry. Listed: ${raw.expiries.slice(0, 4).join(", ") || "none"}.`,
    );
  }
  if (!expiry && raw.expiries.length) {
    const want = raw.expiries.find((e) => daysUntil(e) >= STYLES[style].minDaysToExpiry) ?? raw.expiries[raw.expiries.length - 1];
    if (want !== raw.expiry) raw = (await getOptionChain(userId, symbol.toUpperCase(), want)) ?? raw;
  }
  const live = raw.rows.some((r) => r.ce?.ltp != null || r.pe?.ltp != null);
  if (!live) {
    throw new Error(raw.error ?? "No live option prices. Connect ICICI Direct (or Dhan) on the Brokers page and log in for today, then try again.");
  }
  const chain = toAgentChain(raw);
  if (!chain) throw new Error("The broker returned no spot price for this underlying.");
  shadowAfter("options", `${chain.underlying}|${chain.expiry}`, (r) => shadowOptions(r, chain)); // 4.1A.2.6, shadow mode only
  return { raw, chain };
}

export async function loadBars(userId: number, symbol: string, style: Style): Promise<Bar[]> {
  const u = symbol.toUpperCase();
  const idx = UNDERLYING_INDEX[u];
  const series = idx ? `${idx === "SENSEX" || idx === "BANKEX" ? "BSEIDX" : "NSEIDX"}:${idx}` : `NSE:${u}`;
  const tf = style === "intraday" ? "5m" : "1D";
  const r = await getBars(series, tf, userId).catch(() => null);
  const bars = (r?.bars ?? []).slice(-300);
  if (bars.length) shadowAfter("indicators", `${series}|${tf}`, (q) => shadowIndicators(q, series, tf, bars)); // 4.1A.2.6, shadow mode only
  return bars;
}

function tableRows(c: AgentChain, plan: Plan, window = 12, now = new Date()): ChainTableRow[] {
  const { atm, step } = plan.metrics;
  const leg = (l: AgentChain["rows"][number]["ce"], strike: number, right: Right): CompactLeg | null =>
    l && {
      ltp: l.ltp, oi: l.oi, oiChg: l.oiChange, vol: l.volume, iv: l.iv !== null ? Math.round(l.iv * 1000) / 10 : null, delta: l.delta !== null ? Math.round(l.delta * 1000) / 1000 : null, theta: l.theta !== null ? Math.round(l.theta * 100) / 100 : null,
      pop: l.ltp ? buyPop(c.spot, strike, right, l.ltp, l.iv, c.expiry, now) : null,
      convBuy: verdictFor(plan.biasScore, right, "BUY", strike, plan.metrics, l).conviction,
      convSell: verdictFor(plan.biasScore, right, "SELL", strike, plan.metrics, l).conviction,
    };
  return c.rows.filter((r) => Math.abs(r.strike - atm) <= window * step).map((r) => ({ strike: r.strike, atm: r.strike === atm, ce: leg(r.ce, r.strike, "CE"), pe: leg(r.pe, r.strike, "PE") }));
}

/** The plan without chart data, so Claude's input stays small and cheap. */
function slimPlan(plan: Plan) {
  if (!plan.tradeMath) return plan;
  const tm: Record<string, unknown> = { ...plan.tradeMath };
  for (const k of ["curve", "scenarios", "levels"]) delete tm[k];
  tm.explain = Object.fromEntries(Object.entries(plan.tradeMath.explain).map(([k, v]) => [k, v.here]));
  return { ...plan, tradeMath: tm };
}

async function claudeFor(plan: Plan, chain: AgentChain): Promise<ClaudePick | LlmError> {
  const out = await reviewPlan(slimPlan(plan), slimRows(chain, plan.metrics));
  if (isLlmError(out) || out.verdict !== "TAKE" || out.strike === null || out.option_type === "NONE") return out;
  const row = chain.rows.find((r) => r.strike === out.strike);
  const leg = row ? (out.option_type === "CE" ? row.ce : row.pe) : null;
  if (!leg) return out;
  const premium = midOf(leg);
  const pick: ClaudePick = { ...out };
  pick.tradeMath = mathFor(chain, plan.metrics, plan.style, out.strike, out.option_type, premium, out.stop_loss, out.target1, out.target2, out.underlying_stop);
  if (out.entry_high && premium > out.entry_high * 1.01) pick.entryNote = `Current premium ₹${premium.toFixed(2)} is above Claude's entry zone ₹${out.entry_low}–${out.entry_high}: wait for a dip rather than chase.`;
  else if (out.entry_low && premium < out.entry_low * 0.99) pick.entryNote = `Current premium ₹${premium.toFixed(2)} is below Claude's entry zone: re-check before buying.`;
  if (pick.entryNote) pick.tradeMath.summary.unshift(pick.entryNote);
  return pick;
}

export async function analyse(userId: number, symbol: string, style: Style, opts: { expiry?: string; useLlm?: boolean; notify?: boolean } = {}): Promise<AnalyseResult> {
  const [{ raw, chain }, bars] = await Promise.all([loadChain(userId, symbol, style, opts.expiry), loadBars(userId, symbol, style)]);
  const plan = buildPlan(chain, bars, style);
  const claude = opts.useLlm ? await claudeFor(plan, chain) : null;
  const res: AnalyseResult = {
    plan, claude, chain: tableRows(chain, plan),
    meta: { spotSource: raw.spotSource, broker: raw.broker, expiries: raw.expiries, lotSize: raw.lotSize, asOf: raw.asOf },
  };
  // "Send to Telegram" on a one-off analysis is an explicit request, so it isn't filtered by conviction.
  if (opts.notify && actionable(plan, claude)) {
    const c = claude && !isLlmError(claude) ? claude : null;
    await sendTelegram(`<b>Conviction ${conviction(plan.biasScore, c ? { verdict: c.verdict, confidence: c.confidence } : null)}/100</b>\n` + recoMessage(plan, claude));
  }
  return res;
}

/** Any contract on the chain, bought or sold: levels, verdict, Greeks in rupees and P&L maths (no Claude). */
export async function analyseContract(userId: number, symbol: string, style: Style, expiry: string | undefined, strike: number, right: Right, side: Side, opts: { withChain?: boolean } = {}): Promise<{ analysis: ContractAnalysis; meta: AnalyseResult["meta"]; biasReasons: string[]; chainNearAtm?: unknown }> {
  const [{ raw, chain }, bars] = await Promise.all([loadChain(userId, symbol, style, expiry), loadBars(userId, symbol, style)]);
  const plan = buildPlan(chain, bars, style);
  const analysis = analyseContractPure(chain, bars, style, strike, right, side, new Date(), plan.biasScore);
  return {
    analysis, biasReasons: plan.reasons,
    meta: { spotSource: raw.spotSource, broker: raw.broker, expiries: raw.expiries, lotSize: raw.lotSize, asOf: raw.asOf },
    ...(opts.withChain ? { chainNearAtm: slimRows(chain, plan.metrics) } : {}),
  };
}

export function actionable(plan: Plan, claude: ClaudePick | LlmError | null): boolean {
  if (claude && !isLlmError(claude)) return claude.verdict === "TAKE";
  return plan.action === "BUY";
}

// ------------------------------------------------------------------ messages
const f2 = (v: number | null | undefined) => (v === null || v === undefined ? "–" : v.toLocaleString("en-IN", { maximumFractionDigits: 2 }));

export function recoMessage(plan: Plan, claude: ClaudePick | LlmError | null): string {
  const m = plan.metrics;
  const c = claude && !isLlmError(claude) && claude.verdict === "TAKE" ? claude : null;
  const head = c ? `${plan.symbol} ${c.strike} ${c.option_type}` : `${plan.symbol} ${plan.contract?.strike} ${plan.contract?.right}`;
  const lv = c
    ? [c.entry_low, c.entry_high, c.stop_loss, c.target1, c.target2, c.underlying_stop]
    : [plan.entryLow, plan.entryHigh, plan.stopLoss, plan.target1, plan.target2, plan.underlyingStop];
  const why = c ? [...c.rationale.slice(0, 3), ...c.risks.slice(0, 2).map((r) => `Risk: ${r}`)] : plan.reasons.slice(0, 4);
  const tm = c ? c.tradeMath : plan.tradeMath;
  const exitBy = plan.timeExit ?? STYLES[plan.style].squareOff ?? `max ${STYLES[plan.style].maxHoldDays} trading days`;
  const lines = [
    `📈 <b>BUY ${esc(head)}</b> · exp ${plan.expiry} · ${plan.style}`,
    `Entry ${f2(lv[0])}–${f2(lv[1])} · SL <b>${f2(lv[2])}</b> · T1 ${f2(lv[3])} · T2 ${f2(lv[4])}`,
    `Spot ${f2(m.spot)} · spot stop ${f2(lv[5])} · exit by ${esc(exitBy)}`,
  ];
  if (tm) {
    lines.push(`Premium now ₹${f2(tm.premium)} · breakeven ${f2(tm.breakevenExpiry)} at expiry${tm.breakevenExit ? ` · ${f2(tm.breakevenExit)} by exit` : ""}${tm.lotSize ? ` · max loss ₹${tm.maxLoss.toLocaleString("en-IN")}/lot` : ""}`);
    lines.push(`Δ ${tm.greeks.delta.toFixed(2)} · Γ ${tm.greeks.gamma.toFixed(4)} · Θ ${tm.greeks.theta.toFixed(2)}/day · V ${tm.greeks.vega.toFixed(2)} · IV ${tm.iv}%`);
  }
  lines.push(`<i>${c ? `Claude (${c.confidence}% confidence)` : `Rule engine (score ${plan.biasScore})`}</i>`, ...why.map((w) => `• ${esc(w)}`));
  return lines.join("\n");
}

function positionLine(p: store.StoredPosition) {
  const ltp = p.lastLtp ?? p.entryPrice;
  const pnl = (ltp - p.entryPrice) * p.qty;
  return `LTP ${ltp.toFixed(2)} · entry ${p.entryPrice.toFixed(2)} · SL ${p.stopLoss.toFixed(2)} · P&amp;L ₹${Math.round(pnl).toLocaleString("en-IN")} (${((ltp / p.entryPrice - 1) * 100).toFixed(1)}%)`;
}

export async function addAlert(userId: number, pos: store.StoredPosition | null, level: Level, code: string, message: string, extra: string[] = []) {
  await store.insertAlert(userId, pos?.id ?? null, level, code, message);
  if (!telegramConfigured()) return;
  const s = await store.getSettings(userId);
  if (!(level === "exit" ? s.telegram.exits : level === "warn" ? s.telegram.warnings : s.telegram.info)) return;
  const head = `${LEVEL_ICON[level]} <b>${level.toUpperCase()}</b>` + (pos ? ` · <b>${esc(pos.symbol)} ${pos.strike} ${pos.right}</b> <i>(exp ${pos.expiry}, #${pos.id})</i>` : "");
  await sendTelegram([head, esc(message), ...(pos ? [positionLine(pos)] : []), ...extra.map((x) => `• ${esc(x)}`)].join("\n"));
}

// ------------------------------------------------------------------ positions
export type OpenInput = {
  symbol: string; expiry: string; strike: number; right: Right; qty: number; style: Style; entryPrice?: number | null;
  stopLoss?: number | null; target1?: number | null; target2?: number | null; underlyingStop?: number | null; notes?: string;
};

export async function openPosition(userId: number, inp: OpenInput): Promise<{ position: store.StoredPosition; warning?: string }> {
  const symbol = inp.symbol.toUpperCase();
  let ctx: store.NewPosition["entryCtx"] = null;
  let entryIv: number | null = null;
  let live: number | null = null;
  try {
    const { chain } = await loadChain(userId, symbol, inp.style, inp.expiry);
    const m = chainMetrics(chain);
    const sup = chain.rows.find((r) => r.strike === m.support);
    const res = chain.rows.find((r) => r.strike === m.resistance);
    ctx = { spot: chain.spot, support: m.support, resistance: m.resistance, supportPeOi: sup?.pe?.oi ?? null, resistanceCeOi: res?.ce?.oi ?? null, pcrNear: m.pcrNear };
    const row = chain.rows.find((r) => r.strike === inp.strike);
    const leg = row ? (inp.right === "CE" ? row.ce : row.pe) : null;
    entryIv = leg?.iv ?? null;
    live = leg ? midOf(leg) || leg.ltp : null;
  } catch (e) {
    // A wrong/expired expiry is always an error; other live-data problems are fine when a price was given.
    if (!inp.entryPrice || e instanceof ExpiryMismatchError) throw e;
  }
  const entryPrice = inp.entryPrice || live;
  if (!entryPrice) throw new Error("No buy price given and no live price available.");
  const d = defaultLevels(inp.style, entryPrice);
  const stopLoss = inp.stopLoss ?? d.stopLoss;
  if (stopLoss >= entryPrice) throw new Error("Stop loss must be below the buy price.");
  const position = await store.insertPosition(userId, {
    symbol, expiry: inp.expiry, strike: inp.strike, right: inp.right, qty: inp.qty, style: inp.style, entryPrice, stopLoss,
    target1: inp.target1 ?? d.target1, target2: inp.target2 ?? d.target2, underlyingStop: inp.underlyingStop ?? null,
    entryIv, entryCtx: ctx, notes: inp.notes ?? "",
  });
  await addAlert(userId, position, "info", "opened", `Tracking ${symbol} ${inp.strike} ${inp.right} x${inp.qty} @ ${entryPrice} | SL ${position.stopLoss.toFixed(2)} T1 ${position.target1.toFixed(2)} T2 ${position.target2.toFixed(2)}`);
  await store.patchState(userId, { lastLogged: { id: position.id, at: Date.now() } });
  await archive.archiveOpenPosition(userId, position);
  const warning = live && Math.abs(live / entryPrice - 1) > 0.25
    ? `Live price ${live.toFixed(2)} is far from your price ${entryPrice}. Check strike / CE-PE / expiry.`
    : undefined;
  return { position, warning };
}

export async function closePosition(userId: number, id: number, exitPrice: number | null) {
  const p = await store.getPosition(userId, id);
  if (!p) throw new Error(`No position #${id}`);
  const px = exitPrice ?? p.lastLtp ?? p.entryPrice;
  await store.updatePosition(userId, id, { status: "CLOSED", exitPrice: px, exitTime: new Date().toISOString() });
  const pnl = (px - p.entryPrice) * p.qty;
  await addAlert(userId, p, "info", "closed", `Closed ${p.symbol} ${p.strike} ${p.right} @ ${px} | P&L ₹${Math.round(pnl).toLocaleString("en-IN")}`);
  await archive.archiveClosePosition(userId, p, px);
  return { ...p, status: "CLOSED" as const, exitPrice: px, pnl };
}

type TickCtx = { chains: Map<string, Promise<AgentChain | null>>; bars: Map<string, Promise<Bar[]>>; claudeBudget: number; settings: store.AgentSettings };
export const newTickCtx = (settings: store.AgentSettings, claudeBudget = 1): TickCtx => ({ chains: new Map(), bars: new Map(), claudeBudget, settings });

export async function tick(userId: number, pos: store.StoredPosition, ctx: TickCtx): Promise<store.StoredPosition> {
  if (pos.expiry < istDate(new Date())) {
    const { fresh, alerted } = freshAlerts([{ level: "exit", code: "expired", message: `This contract expired on ${pos.expiry}. Log your exit (I exited / /exit ${pos.id}) to close the record.` }], pos.alerted);
    if (fresh.length) {
      await store.updatePosition(userId, pos.id, { alerted });
      await addAlert(userId, pos, "exit", "expired", fresh[0].message);
    }
    throw new Error(`${pos.symbol} ${pos.strike} ${pos.right} expired on ${pos.expiry}.`);
  }
  const ck = `${pos.symbol}|${pos.expiry}`;
  if (!ctx.chains.has(ck)) ctx.chains.set(ck, loadChain(userId, pos.symbol, pos.style, pos.expiry).then((r) => r.chain));
  const bk = `${pos.symbol}|${pos.style}`;
  if (!ctx.bars.has(bk)) ctx.bars.set(bk, loadBars(userId, pos.symbol, pos.style));
  const [chain, bars] = await Promise.all([ctx.chains.get(ck)!, ctx.bars.get(bk)!]);
  const row = chain?.rows.find((r) => r.strike === pos.strike);
  const leg = row ? (pos.right === "CE" ? row.ce : row.pe) : null;
  const ltp = leg?.ltp ?? (leg ? midOf(leg) : null);
  if (!chain || !leg || !ltp) throw new Error(`No live price for ${pos.symbol} ${pos.strike} ${pos.right} (${pos.expiry}).`);

  const adv = evaluate(pos, ltp, chain.spot, leg.iv, new Date(), chain, bars);
  const { fresh, alerted } = freshAlerts(adv.alerts, pos.alerted);
  const fields: Parameters<typeof store.updatePosition>[2] = {
    lastLtp: ltp, lastSpot: chain.spot, lastIv: leg.iv, hwm: adv.hwm, t1Hit: adv.t1Hit, stopLoss: adv.stopLoss,
    flatSince: adv.flatSince, alerted, lastUpdate: new Date().toISOString(),
    advice: { action: adv.action, stopLoss: adv.stopLoss, t1Hit: adv.t1Hit, pnlPct: adv.pnlPct, alerts: adv.alerts },
  };
  let llm: ClaudeMonitor | LlmError | null = null;
  const important = fresh.some((a) => a.level !== "info");
  const since = pos.lastLlmAt ? Date.now() - Date.parse(pos.lastLlmAt) : Infinity;
  if (important && ctx.settings.monitor.autoClaude && claudeConfigured() && ctx.claudeBudget > 0 && since > 10 * 60_000) {
    ctx.claudeBudget--;
    llm = await askClaudeRaw({ ...pos, lastLtp: ltp, lastSpot: chain.spot, lastIv: leg.iv, stopLoss: adv.stopLoss, hwm: adv.hwm, t1Hit: adv.t1Hit, advice: fields.advice as store.StoredPosition["advice"] }, chain, bars);
    fields.lastLlm = llm;
    fields.lastLlmAt = new Date().toISOString();
  }
  await store.updatePosition(userId, pos.id, fields);
  const updated = (await store.getPosition(userId, pos.id))!;
  for (const a of fresh) await addAlert(userId, updated, a.level, a.code, a.message);
  await archive.archiveTick(userId, pos, updated, adv.alerts.map((a) => a.message), llm && !isLlmError(llm) ? llm : null, agentModel());
  if (llm && !isLlmError(llm)) await addAlert(userId, updated, llm.action === "EXIT" ? "exit" : "warn", "claude", `Claude: ${llm.action.replace("_", " ")}. ${llm.headline}`, llm.rationale.slice(0, 4));
  return updated;
}

async function askClaudeRaw(pos: store.StoredPosition, chain: AgentChain | null, bars: Bar[]) {
  return reviewPosition({
    nowIst: new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 16),
    position: {
      symbol: pos.symbol, expiry: pos.expiry, strike: pos.strike, right: pos.right, qty: pos.qty, style: pos.style, entryPrice: pos.entryPrice,
      entryTime: pos.entryTime, stopLoss: pos.stopLoss, initialSl: pos.initialSl, target1: pos.target1, target2: pos.target2,
      underlyingStop: pos.underlyingStop, highestPremium: pos.hwm, t1Hit: pos.t1Hit, lastLtp: pos.lastLtp, lastSpot: pos.lastSpot,
      lastIv: pos.lastIv, entryIv: pos.entryIv, entryContext: pos.entryCtx,
    },
    pnlPct: pos.lastLtp ? Math.round((pos.lastLtp / pos.entryPrice - 1) * 10000) / 100 : null,
    ruleAlerts: pos.advice?.alerts ?? [],
    chainMetrics: chain ? chainMetrics(chain) : null,
    technicals: bars.length ? technicals(bars) : null,
  });
}

/** On-demand Claude view of one position (dashboard button / Telegram /ask). */
export async function askClaude(userId: number, id: number) {
  let pos = await store.getPosition(userId, id);
  if (!pos) throw new Error(`No position #${id}`);
  const settings = await store.getSettings(userId);
  const ctx = newTickCtx({ ...settings, monitor: { autoClaude: false } }, 0);
  try {
    pos = await tick(userId, pos, ctx);
  } catch {
    /* use last known numbers */
  }
  const chain = await (ctx.chains.get(`${pos.symbol}|${pos.expiry}`) ?? Promise.resolve(null)).catch(() => null);
  const bars = await (ctx.bars.get(`${pos.symbol}|${pos.style}`) ?? Promise.resolve([])).catch(() => []);
  const res = await askClaudeRaw(pos, chain, bars);
  await store.updatePosition(userId, id, { lastLlm: res, lastLlmAt: new Date().toISOString() });
  if (!isLlmError(res)) await archive.archiveTick(userId, pos, pos, [], res, agentModel());
  return { position: (await store.getPosition(userId, id))!, claude: res };
}

export async function runMonitor(userId: number, deadline: number) {
  const settings = await store.getSettings(userId);
  const ctx = newTickCtx(settings, 1);
  const out: { id: number; ok: boolean; note?: string }[] = [];
  for (const p of await store.listPositions(userId, "OPEN")) {
    if (Date.now() > deadline) break;
    try {
      await tick(userId, p, ctx);
      out.push({ id: p.id, ok: true });
    } catch (e) {
      out.push({ id: p.id, ok: false, note: (e as Error).message });
    }
  }
  return out;
}


// ------------------------------------------------------------------ scanner
const minutes = (hm: string) => {
  const [h, m] = hm.split(":").map(Number);
  return h * 60 + m;
};
const hhmm = (d: Date) => {
  const { h, m } = istHm(d);
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
};

/** Start of the current clock-aligned scan slot (09:30, 09:45, ...) in epoch ms, or null outside the window. */
export function currentSlot(s: store.ScanSettings, now = new Date()): number | null {
  const { h, m, dow } = istHm(now);
  if (dow === 0 || dow === 6) return null;
  const cur = h * 60 + m;
  const start = minutes(s.start);
  if (cur < start || cur > minutes(s.end)) return null;
  const slotMin = start + Math.floor((cur - start) / s.interval) * s.interval;
  const hh = String(Math.floor(slotMin / 60)).padStart(2, "0");
  const mm = String(slotMin % 60).padStart(2, "0");
  return Date.parse(`${istDate(now)}T${hh}:${mm}:00+05:30`);
}

export function nextSlotLabel(s: store.ScanSettings, now = new Date()): string {
  const rs = scanRunState(s, istDate(now));
  if (rs.state === "stopped") return "stopped";
  if (rs.state === "paused") return `after ${s.pausedUntil}`;
  const slot = currentSlot(s, now);
  if (slot === null) return `${s.start} next trading day`;
  const next = new Date(slot + s.interval * 60_000);
  const { h, m } = istHm(next);
  return h * 60 + m > minutes(s.end) ? `${s.start} next trading day` : hhmm(next);
}

export type ScanRow = {
  symbol: string; style: Style; action: string; score: number; summary: string; claude: string | null; signal: boolean; status: string;
  conviction: number; pick: string | null; spot: number; pcr: number | null; support: number | null; resistance: number | null;
  dayChangePct: number | null; probProfit: number | null; error?: string; msg?: string; sigKey?: string;
  /** XI.01: where the row stopped (lib/agent/research.ts), its rule strength, and the chain's data time and broker. */
  stage?: Stage; strength?: number; asOf?: string | null; broker?: string | null;
  /** Claude's error for this row's review, when the review failed (shown in Agent Health). */
  llmError?: string;
  /** Ideas at or above IDEA_MIN_CONVICTION: the contract to buy and defined-risk strategies, with Greeks in rupees. */
  ideas?: { contract: ContractIdea | null; strategies: StrategyIdea[] };
  /** XI.20: the chain's expiry and, for signal rows, the picked contract and its levels (archived as the original). */
  expiry?: string;
  signalLevels?: { strike: number; right: Right; premium: number | null; stopLoss: number | null; target1: number | null; target2: number | null; underlyingStop: number | null; source: "Claude + rules" | "rules" };
};

/**
 * Analyses (symbol, style) jobs in parallel. Claude reviews only signals, strongest first, within
 * `claudeLeft` (cached reviews are free). Returns rows ready for display; signal rows carry the
 * Telegram message text so a batched scan can send them later.
 */
async function analyseJobs(userId: number, jobs: { sym: string; style: Style }[], settings: store.AgentSettings, opts: { llm: boolean; claudeLeft: number; late: boolean }) {
  const sc = settings.scan;
  const state = settings.state;
  const analysed = await Promise.all(jobs.map(async (j) => {
    try {
      const [{ raw, chain }, bars] = await Promise.all([loadChain(userId, j.sym, j.style), loadBars(userId, j.sym, j.style)]);
      return { ...j, raw, chain, plan: buildPlan(chain, bars, j.style), error: null as string | null };
    } catch (e) {
      return { ...j, raw: null, chain: null, plan: null, error: (e as Error).message };
    }
  }));

  const claudeCache = { ...(state.claudeCache ?? {}) };
  const repeatMs = sc.repeatMin * 60_000;
  const lateFor = (style: Style) => style === "intraday" && opts.late;
  // Strongest rule signals get Claude's limited budget first.
  const order = analysed.map((a, i) => ({ a, i })).sort((x, y) => Math.abs(y.a.plan?.biasScore ?? 0) - Math.abs(x.a.plan?.biasScore ?? 0));
  const reviews = new Map<number, ClaudePick | LlmError | null>();
  let claudeUsed = 0;
  await Promise.all(order.map(async ({ a, i }) => {
    if (!a.plan || !a.chain) return;
    const ruleSignal = a.plan.action === "BUY" && !lateFor(a.style);
    if (!opts.llm || !(sc.llm === "always" || (sc.llm === "on_signal" && ruleSignal))) return;
    const ruleKey = a.plan.contract ? `${a.plan.contract.right}|${a.plan.contract.strike}` : `WAIT|${Math.round(a.plan.biasScore / 10)}`;
    const ck = `${a.sym}|${a.style}`;
    const hit = claudeCache[ck];
    if (hit && hit.ruleKey === ruleKey && Date.now() - hit.at < repeatMs) return void reviews.set(i, hit.review as ClaudePick);
    if (claudeUsed >= opts.claudeLeft) return; // budget spent: rules only for the rest
    claudeUsed++;
    const r = await claudeFor(a.plan, a.chain);
    if (!isLlmError(r)) claudeCache[ck] = { at: Date.now(), ruleKey, review: r };
    reviews.set(i, r);
  }));

  // Defined-risk strategies on the favoured side. Directional conviction: rules + Claude when Claude took the
  // single-option trade, otherwise rules only (a spread can suit a setup where buying the option outright
  // does not, e.g. high IV or fast decay; Claude then reviews the strategy itself).
  const strategies = new Map<number, StrategyIdea[]>();
  await Promise.all(order.map(async ({ a, i }) => {
    if (!a.plan || !a.chain || !a.raw || lateFor(a.style)) return;
    const rv = reviews.get(i);
    const c = rv && !isLlmError(rv) && rv.verdict === "TAKE" ? rv : null;
    const directional = conviction(a.plan.biasScore, c ? { verdict: c.verdict, confidence: c.confidence } : null);
    if (directional < IDEA_MIN_CONVICTION - 20) return; // cannot reach the threshold (strategy conviction ≤ 0.6·directional + 40)
    const prov = { source: `broker:${a.raw.broker ?? "unknown"}`, exchangeTime: a.raw.asOf ?? null, receivedAt: new Date().toISOString(), ageSeconds: null, freshness: "real-time" as const, entitlement: "user-broker-session" as const, missing: [], validation: "valid" as const };
    let ideas = strategyIdeas(a.chain, { kind: a.raw.kind, prov, now: new Date(), score: a.plan.biasScore, directional, style: a.style, maxRiskPerTrade: Number.MAX_SAFE_INTEGER, capital: Number.MAX_SAFE_INTEGER }).filter((x) => x.conviction >= IDEA_MIN_CONVICTION);
    if (!ideas.length) return;
    if (opts.llm && sc.llm !== "never") {
      const ck = `${a.sym}|${a.style}|strategies`;
      const ruleKey = ideas.map((x) => `${x.id}@${x.legs.map((l) => l.strike).join("/")}`).join(",");
      const hit = claudeCache[ck];
      let out: ClaudeStrategyReview[] | LlmError | null = hit && hit.ruleKey === ruleKey && Date.now() - hit.at < repeatMs ? (hit.review as ClaudeStrategyReview[]) : null;
      if (!out && claudeUsed < opts.claudeLeft) {
        claudeUsed++;
        out = await reviewStrategies({
          symbol: a.sym, style: a.style, spot: a.plan.metrics.spot, bias_score: a.plan.biasScore, reasons: a.plan.reasons, metrics: a.plan.metrics, technicals: a.plan.technicals,
          strategies: ideas.map((x) => ({ id: x.id, name: x.name, view: x.view, expiry: x.expiry, legs: x.legs, net_premium_per_lot: x.netPremium, max_profit: x.maxProfit, max_loss: x.maxLoss, breakevens: x.breakevens, reward_risk: x.rewardRisk, rank_score: x.rankScore, rule_notes: x.analysis, greekPnl: x.greekPnl })),
        });
        if (!isLlmError(out)) claudeCache[ck] = { at: Date.now(), ruleKey, review: out };
      }
      if (out && !isLlmError(out)) {
        const byId = new Map(out.map((r) => [r.id, r]));
        ideas = ideas.map((x) => (byId.has(x.id) ? withClaude(x, byId.get(x.id)!) : x)).filter((x) => x.conviction >= IDEA_MIN_CONVICTION);
      }
    }
    if (ideas.length) strategies.set(i, ideas.sort((x, y) => y.conviction - x.conviction));
  }));

  const sent = state.sent ?? {};
  const rows: ScanRow[] = analysed.map((a, i) => {
    if (!a.plan || !a.chain) {
      return { symbol: a.sym, style: a.style, action: "ERROR", score: 0, summary: a.error ?? "failed", claude: null, signal: false, status: "", conviction: 0, pick: null, spot: 0, pcr: null, support: null, resistance: null, dayChangePct: null, probProfit: null, error: a.error ?? "failed", stage: "error", strength: 0, asOf: null, broker: null };
    }
    const plan = a.plan;
    const claude = reviews.get(i) ?? null;
    const c = claude && !isLlmError(claude) ? claude : null;
    let signal = plan.action === "BUY" && !lateFor(a.style);
    if (c) signal = c.verdict === "TAKE" && !lateFor(a.style);
    const take = c && c.verdict === "TAKE" ? c : null;
    const conv = signal ? conviction(plan.biasScore, c ? { verdict: c.verdict, confidence: c.confidence } : null) : 0;
    const pick = signal ? (take ? `${take.strike} ${take.option_type}` : `${plan.contract!.strike} ${plan.contract!.right}`) : null;
    let status = "";
    let sigKey: string | undefined;
    if (signal) {
      sigKey = take ? `${take.option_type}|${take.strike}` : `${plan.contract!.right}|${plan.contract!.strike}`;
      const prev = sent[`${a.sym}|${a.style}`];
      if (prev && prev.key === sigKey && Date.now() - prev.at < repeatMs) status = `still valid (sent ${hhmm(new Date(prev.at))})`;
      else status = prev && prev.key.split("|")[0] !== sigKey.split("|")[0] && Date.now() - prev.at < 3 * 3600_000 ? "🔄 FLIPPED" : "🆕 NEW";
    }
    const t = plan.technicals;
    const tm = take?.tradeMath ?? plan.tradeMath;
    const contract = signal && conv >= IDEA_MIN_CONVICTION
      ? take
        ? contractIdea({ symbol: a.sym, style: a.style, right: take.option_type as Right, strike: take.strike!, expiry: a.chain.expiry, lotSize: a.chain.lotSize, premium: take.tradeMath?.premium ?? take.entry_high ?? 0, stopLoss: take.stop_loss, target1: take.target1, target2: take.target2, underlyingStop: take.underlying_stop, conviction: conv, tradeMath: take.tradeMath, claude: take })
        : plan.contract
          ? contractIdea({ symbol: a.sym, style: a.style, right: plan.contract.right, strike: plan.contract.strike, expiry: a.chain.expiry, lotSize: a.chain.lotSize, premium: plan.tradeMath?.premium ?? plan.contract.ltp, stopLoss: plan.stopLoss ?? null, target1: plan.target1 ?? null, target2: plan.target2 ?? null, underlyingStop: plan.underlyingStop ?? null, conviction: conv, tradeMath: plan.tradeMath, claude: null })
          : null
      : null;
    const strat = strategies.get(i) ?? [];
    const signalLevels: ScanRow["signalLevels"] = !signal ? undefined
      : take
        ? { strike: take.strike!, right: take.option_type as Right, premium: take.tradeMath?.premium ?? take.entry_high ?? null, stopLoss: take.stop_loss ?? null, target1: take.target1 ?? null, target2: take.target2 ?? null, underlyingStop: take.underlying_stop ?? null, source: "Claude + rules" }
        : plan.contract
          ? { strike: plan.contract.strike, right: plan.contract.right, premium: plan.tradeMath?.premium ?? plan.contract.ltp ?? null, stopLoss: plan.stopLoss ?? null, target1: plan.target1 ?? null, target2: plan.target2 ?? null, underlyingStop: plan.underlyingStop ?? null, source: "rules" }
          : undefined;
    const stage: Stage = signal ? "signal"
      : plan.action === "BUY" ? (c?.verdict === "AVOID" ? "claude_avoid" : c?.verdict === "WAIT" ? "claude_wait" : "cutoff")
        : plan.summary.startsWith("Bias found") ? "no_contract" : "no_edge";
    return {
      stage, strength: ruleStrength(plan.biasScore), asOf: a.raw?.asOf ?? null, broker: a.raw?.broker ?? null,
      ...(claude && isLlmError(claude) ? { llmError: claude.error } : {}),
      ideas: contract || strat.length ? { contract, strategies: strat } : undefined, expiry: a.chain.expiry, signalLevels,
      symbol: a.sym, style: a.style, action: plan.action, score: plan.biasScore, summary: plan.summary, signal, status, conviction: conv, pick,
      claude: c ? c.verdict : null, spot: plan.metrics.spot, pcr: plan.metrics.pcrNear, support: plan.metrics.support, resistance: plan.metrics.resistance,
      dayChangePct: t.available ? t.dayChangePct : null, probProfit: signal && tm ? tm.probProfitExpiry : null,
      sigKey, msg: signal ? `<b>Conviction ${conv}/100</b> · ${a.style}\n` + recoMessage(plan, claude) : undefined,
    };
  });
  await store.patchState(userId, { claudeCache });
  // Second-order Greeks for the conviction-80 contract ideas, when the Python engine is enabled (bounded; never blocks).
  await attachAdvancedGreeks(rows.flatMap((r) => (r.ideas?.contract ? [r.ideas.contract] : [])), quantRouter()).catch(() => 0);
  return { rows, claudeUsed };
}

/** A scan row without the internal Telegram text and signal key. */
function publicRow(r: ScanRow): ScanRow {
  const copy = { ...r };
  delete copy.msg;
  delete copy.sigKey;
  return copy;
}

/** Quick on-demand scan of up to 8 symbols for the dashboard (rules only unless llm). No Telegram. */
export async function scanSymbols(userId: number, symbols: string[], styles: Style[], llm = false) {
  const settings = await store.getSettings(userId);
  const jobs = symbols.slice(0, 8).flatMap((sym) => styles.map((style) => ({ sym: sym.toUpperCase(), style })));
  const { rows } = await analyseJobs(userId, jobs, settings, { llm, claudeLeft: llm ? settings.scan.maxClaude : 0, late: false });
  return rows.map(publicRow);
}

/** Starts a (possibly multi-minute) scan job over the saved selection or an explicit symbol list. */
/** Owner edit of a logged position's levels or quantity, from the web or Telegram: archived as LEVELS_EDITED. */
export async function editPosition(userId: number, id: number, fields: Parameters<typeof store.updatePosition>[2]) {
  const before = await store.getPosition(userId, id);
  await store.updatePosition(userId, id, fields);
  const after = await store.getPosition(userId, id);
  if (before && after) await archive.archivePositionEdit(userId, before, after);
  return after;
}

/** Owner deletes a logged position (web delete, Telegram /undo): an open one is archived as retracted first. */
export async function removePosition(userId: number, id: number, how: string) {
  const p = await store.getPosition(userId, id);
  if (p && p.status === "OPEN") await archive.archivePositionRetracted(userId, "options", id, how);
  await store.deletePosition(userId, id);
}

export async function startScanJob(userId: number, opts: { scheduled: boolean; send: boolean; symbols?: string[] }) {
  const settings = await store.getSettings(userId);
  const symbols = opts.symbols?.length ? opts.symbols.map((s) => s.toUpperCase()) : resolveSelection(settings.scan, await getUniverse());
  const queue = symbols.flatMap((sym) => settings.scan.styles.map((style) => ({ sym, style })));
  const job: store.ScanJob = { id: Date.now(), scheduled: opts.scheduled, send: opts.send, queue, total: queue.length, rows: [], claudeUsed: 0, startedAt: Date.now() };
  await store.patchState(userId, { scanJob: job });
  return job;
}

/** Processes the next batch of the running scan job; finalises (digest + alerts) when the queue is empty. */
/** A job is stale once it is older than ~an hour or began on an earlier IST day: its signals are out of date. */
export const scanJobStale = (job: store.ScanJob, now = new Date()) =>
  istDate(new Date(job.startedAt)) !== istDate(now) || now.getTime() - job.startedAt > 60 * 60_000;

const CANCELLED_NOTE = "Scan stopped, paused or cancelled before it finished.";
/** Clears the scan in progress (Stop, Pause, Cancel), archiving it as a cancelled run. */
export async function cancelScanJob(userId: number): Promise<void> {
  const job = (await store.getSettings(userId)).state.scanJob;
  await store.patchState(userId, { scanJob: null });
  if (job) await archive.archiveFailedRun(userId, "options", "cancelled", job, CANCELLED_NOTE);
}

export async function advanceScanJob(userId: number, deadline: number) {
  let settings = await store.getSettings(userId);
  let job = settings.state.scanJob;
  if (job && scanJobStale(job)) {
    await store.patchState(userId, { scanJob: null }); // never send yesterday's (or hour-old) ideas
    await archive.archiveFailedRun(userId, "options", "expired", job, `Scan expired with ${job.queue.length} of ${job.total} left; its ideas were not sent.`);
    return { expired: true, batches: 0 };
  }
  let batches = 0;
  while (job && job.queue.length && Date.now() < deadline - 25_000) {
    const batch = job.queue.slice(0, SCAN_BATCH);
    const { h, m } = istHm(new Date());
    const { rows, claudeUsed } = await analyseJobs(userId, batch, settings, { llm: true, claudeLeft: Math.max(0, settings.scan.maxClaude - job.claudeUsed), late: h * 60 + m > minutes(settings.scan.intradayCutoff) });
    job = { ...job, queue: job.queue.slice(batch.length), rows: [...job.rows, ...rows], claudeUsed: job.claudeUsed + claudeUsed };
    // Stop / Pause / Cancel during the batch cleared the job: don't bring it back.
    if (!(await store.saveScanJobIfCurrent(userId, job))) {
      await archive.archiveFailedRun(userId, "options", "cancelled", job, CANCELLED_NOTE);
      return { cancelled: true, batches };
    }
    settings = await store.getSettings(userId);
    batches++;
  }
  if (job && !job.queue.length) {
    await finalizeScan(userId, settings, job);
    return { done: true, batches, total: job.total };
  }
  return { done: !job, batches, remaining: job?.queue.length ?? 0 };
}

async function finalizeScan(userId: number, settings: store.AgentSettings, job: store.ScanJob) {
  const rows = job.rows as ScanRow[];
  const tg = settings.telegram;
  const now = new Date();
  // Holiday / stalled-feed guard: identical spots to the previous scheduled scan => don't message.
  const spots = Object.fromEntries(rows.filter((r) => r.spot).map((r) => [r.symbol, r.spot]));
  const frozen = job.scheduled && Object.keys(spots).length > 0 && JSON.stringify(spots) === JSON.stringify(settings.state.lastSpots ?? {});
  const fresh = rows.filter((r) => r.status === "🆕 NEW" || r.status === "🔄 FLIPPED");
  // Re-check the intraday cutoff at send time: a multi-batch scan can cross it after early rows were found.
  const { h: nh, m: nm } = istHm(now);
  const pastCutoff = nh * 60 + nm > minutes(settings.scan.intradayCutoff);
  const wanted = fresh
    .filter((r) => r.conviction >= tg.minConviction && (r.style === "intraday" ? tg.newIntraday && !pastCutoff : tg.newPositional))
    .sort((a, b) => b.conviction - a.conviction);
  const sent = { ...(settings.state.sent ?? {}) };
  const repeatMs = settings.scan.repeatMin * 60_000;
  const signalSent = new Map<string, boolean>();
  let ideasDelivered: boolean | null = null;
  let shownKeys: string[] = [];
  const ideasSent = Object.fromEntries(Object.entries(settings.state.ideasSent ?? {}).filter(([, at]) => now.getTime() - at < Math.max(repeatMs, 86_400_000)));
  if (job.send && telegramConfigured() && !frozen) {
    // Quiet mode skips scheduled digests with nothing new. Conviction-80 ideas (contracts or strategies)
    // count as new only when not already sent within the repeat window, like signals.
    const withIdeas = sendableIdeas(rows, pastCutoff);
    // Judged on what the digest would show, so an idea below the per-side cut can't keep waking quiet mode.
    const shown = digestIdeaKeys(withIdeas);
    const freshIdeas = shown.filter((k) => !(now.getTime() - (ideasSent[k] ?? -Infinity) < repeatMs));
    const quietSkip = settings.scan.quiet && job.scheduled;
    if (tg.digest && !(quietSkip && !wanted.length && !freshIdeas.length)) {
      await sendTelegram(await digest(userId, rows, settings, pastCutoff, now));
      // Calls, puts and strategies at the conviction threshold: their own message(s), split on line
      // boundaries so an HTML tag is never cut (a cut tag makes Telegram reject the whole message).
      if (freshIdeas.length || !quietSkip) { // manual scans always get their ideas
        let ok = true;
        for (const part of chunkLines(ideasDigest(withIdeas))) ok = (await sendTelegram(part)).ok && ok;
        if (ok) for (const k of shown) ideasSent[k] = now.getTime(); // only what the digest showed
        ideasDelivered = ok;
        shownKeys = shown;
      }
    }
    // A signal counts as sent (muted for repeatMin) only once its message was delivered.
    for (const r of wanted) {
      const res = await sendTelegram((r.status === "🔄 FLIPPED" ? "🔄 <b>Signal flipped</b>\n" : "🆕 <b>New trade idea</b>\n") + (r.msg ?? ""));
      if (res.ok && r.sigKey) sent[`${r.symbol}|${r.style}`] = { at: Date.now(), key: r.sigKey };
      signalSent.set(`${r.symbol}|${r.style}`, res.ok);
    }
  }
  const publicRows = rows.map(publicRow);
  await store.patchState(userId, { sent, ideasSent, lastSpots: spots, scanJob: null, lastScanResult: { at: Date.now(), scheduled: job.scheduled, total: job.total, rows: publicRows } });
  // XI.20: archive the run and its recommendations (append-only). A frozen feed (holiday / stalled data) is archived as
  // a run note only: its stale prices are not archived as recommendations.
  if (frozen) await archive.archiveFailedRun(userId, "options", "failed", job, "Feed frozen: prices identical to the previous scheduled scan, so nothing was sent or archived as a recommendation.");
  else await archive.archiveOptionsScan(userId, job, rows, { telegram: job.send && telegramConfigured(), signalSent, ideasSent: ideasDelivered, ideaKeys: new Set(shownKeys) }, agentModel());
}

async function digest(userId: number, rows: ScanRow[], settings: store.AgentSettings, late: boolean, now: Date) {
  const sc = settings.scan;
  const ok = rows.filter((r) => !r.error);
  const signals = ok.filter((r) => r.signal).sort((a, b) => b.conviction - a.conviction);
  const errors = rows.filter((r) => r.error);
  const lines = [`📊 <b>Market scan ${hhmm(now)}</b> · ${ok.length} scanned · ${signals.length} signal${signals.length === 1 ? "" : "s"}${errors.length ? ` · ${errors.length} failed` : ""}`];
  const line = (r: ScanRow) => {
    const chg = r.dayChangePct === null ? "" : r.dayChangePct >= 0 ? ` ▲${r.dayChangePct.toFixed(2)}%` : ` ▼${Math.abs(r.dayChangePct).toFixed(2)}%`;
    const mood = r.score >= 22 ? "🟢" : r.score <= -22 ? "🔴" : "⚪";
    const what = r.signal ? `<b>BUY ${esc(r.pick)}</b> · conviction ${r.conviction} ${esc(r.status)}` : r.action === "BUY" && r.claude ? `Claude: ${r.claude}` : r.action === "BUY" && late && r.style === "intraday" ? "signal, past intraday cutoff" : "wait";
    return `${mood} <b>${esc(r.symbol)}</b>${sc.styles.length > 1 ? ` <i>${r.style.slice(0, 5)}</i>` : ""} ${f2(r.spot)}${chg} · bias ${r.score > 0 ? "+" : ""}${r.score} · ${what}`;
  };
  if (ok.length <= 12) lines.push(...ok.map(line));
  else {
    lines.push(...(signals.length ? signals.slice(0, 15).map(line) : ["No buy signals."]));
    const strong = ok.filter((r) => !r.signal).sort((a, b) => Math.abs(b.score) - Math.abs(a.score)).slice(0, 5);
    if (strong.length) lines.push("<i>Strongest without a signal:</i>", ...strong.map(line));
  }
  if (errors.length) lines.push(`⚠️ ${esc(errors.slice(0, 3).map((e) => `${e.symbol}: ${e.error}`).join(" · ")).slice(0, 300)}`);
  const open = await store.listPositions(userId, "OPEN");
  if (open.length) {
    const pnl = open.reduce((a, p) => a + ((p.lastLtp ?? p.entryPrice) - p.entryPrice) * p.qty, 0);
    const exits = open.filter((p) => p.advice?.action === "EXIT").map((p) => `#${p.id}`);
    lines.push(`\n💼 Open positions: ${open.length} · P&amp;L <b>₹${Math.round(pnl).toLocaleString("en-IN")}</b>${exits.length ? ` · ⚠️ EXIT advised: ${exits.join(", ")}` : ""}  (/positions)`);
  }
  if (late) lines.push(`<i>Past ${sc.intradayCutoff}: no new intraday entries.</i>`);
  lines.push(`<i>Trade alerts: conviction ≥ ${settings.telegram.minConviction}. Next scan ${nextSlotLabel(sc, now)}.</i>`);
  return lines.join("\n");
}

// ------------------------------------------------------------------ scheduler entry point
/** Called every minute by an external scheduler (cron-job.org) during market hours. */
export async function cronRun(budgetMs = 50_000) {
  const owner = await store.ownerUserId();
  if (!owner) return { ok: false, note: "No owner account: set AGENT_OWNER_EMAIL (or ADMIN_EMAILS) to your login email." };
  const now = new Date();
  const win = agentWindow(now);
  if (!win.open) return { ok: true, note: win.note };
  if (!(await agentLock())) return { ok: true, note: "previous run still in progress" };
  try {
    const deadline = Date.now() + budgetMs;
    // XI.20: untriggered ideas past their entry window are archived as NOT_TRIGGERED / EXPIRED (never as trades).
    await archive.archiveSweep(owner.id);
    // Open positions are always monitored, even when scans are stopped or paused.
    const monitor = await runMonitor(owner.id, deadline - 25_000).catch((e) => [{ id: 0, ok: false, note: (e as Error).message }]);
    const settings = await store.getSettings(owner.id);
    const rs = scanRunState(settings.scan, istDate(now));
    let scan: unknown = rs.state === "running" ? "not due" : rs.label;
    if (settings.state.scanJob && settings.state.scanJob.scheduled && rs.state !== "running") {
      await cancelScanJob(owner.id); // stopped / paused: drop a leftover scheduled scan
    } else if (settings.state.scanJob) {
      const job = settings.state.scanJob;
      scan = await advanceScanJob(owner.id, deadline).catch(async (e) => { await archive.archiveFailedRun(owner.id, "options", "failed", job, `Scan batch failed: ${(e as Error).message}`); return { error: (e as Error).message }; });
    } else if (rs.state === "running") {
      const slot = currentSlot(settings.scan, now);
      if (slot !== null && (settings.state.lastScanAt ?? 0) < slot) {
        await store.patchState(owner.id, { lastScanAt: Date.now() }); // claim this slot before the slow part
        const job = await startScanJob(owner.id, { scheduled: true, send: true });
        scan = await advanceScanJob(owner.id, deadline).catch(async (e) => { await archive.archiveFailedRun(owner.id, "options", "failed", job, `Scan batch failed: ${(e as Error).message}`); return { error: (e as Error).message }; });
      }
    }
    const note = `monitor ${monitor.length} position(s); scan ${typeof scan === "string" ? scan : JSON.stringify(scan)}`;
    await store.patchState(owner.id, { lastCron: { at: Date.now(), note } });
    return { ok: true, monitor, scan };
  } finally {
    await agentUnlock();
  }
}

/**
 * XI.01: records that an authorised scheduler call arrived, inside or outside market hours, so Agent Health can
 * tell "the scheduler is not calling" apart from "the market is closed". Best effort; never throws.
 */
export async function recordHeartbeat(note: string) {
  const owner = await store.ownerUserId().catch(() => null);
  if (owner) await store.patchState(owner.id, { lastCron: { at: Date.now(), note } }).catch(() => {});
}

/** One agent run at a time (scheduler, manual scans): overlapping runs would double-process and double-alert. */
export async function agentLock(seconds = 125): Promise<boolean> {
  const sql = await db();
  const [lock] = await sql<{ name: string }[]>`
    INSERT INTO job_locks (name, until) VALUES ('options-agent', now() + ${seconds} * interval '1 second')
    ON CONFLICT (name) DO UPDATE SET until = EXCLUDED.until WHERE job_locks.until < now()
    RETURNING name`;
  return Boolean(lock);
}
export async function agentUnlock() {
  const sql = await db();
  await sql`DELETE FROM job_locks WHERE name = 'options-agent'`.catch(() => {});
}

/** Starts a scan now and works through it for up to ~budget; the scheduler finishes anything left. */
export async function runScanNow(userId: number, opts: { send: boolean; symbols?: string[] }, budgetMs = 95_000) {
  if (!(await agentLock())) throw new Error("A scan or scheduler run is in progress; try again in a minute.");
  try {
    const job = await startScanJob(userId, { scheduled: false, send: opts.send, symbols: opts.symbols });
    const r = await advanceScanJob(userId, Date.now() + budgetMs);
    return { total: job.total, ...r };
  } finally {
    await agentUnlock();
  }
}
