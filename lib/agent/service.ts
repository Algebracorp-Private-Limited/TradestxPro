import "server-only";
import { db } from "../db";
import { getOptionChain, UNDERLYING_INDEX, type ChainResponse } from "../options/chain";
import { getBars } from "../chart-data";
import { buildPlan, chainMetrics, mathFor, midOf, slimRows, STYLES, technicals, type AgentChain, type Bar, type Plan, type Right, type Style } from "./engine.ts";
import { defaultLevels, evaluate, freshAlerts, type Level } from "./rules.ts";
import { istDate, istHm } from "./payoff.ts";
import type { TradeMath } from "./payoff.ts";
import * as store from "./store";
import { claudeConfigured, isLlmError, reviewPlan, reviewPosition, type ClaudeMonitor, type ClaudeReco, type LlmError } from "./llm";
import { esc, LEVEL_ICON, LEVEL_RANK, sendTelegram, telegramConfigured } from "./telegram";

// Orchestration for the Options Agent: live chain + candles from the user's broker, rule engine,
// Claude review, position monitoring, the scheduled scan and alerts (dashboard + Telegram).

export type ClaudePick = ClaudeReco & { tradeMath?: TradeMath; entryNote?: string };
export type ChainTableRow = { strike: number; atm: boolean; ce: CompactLeg | null; pe: CompactLeg | null };
type CompactLeg = { ltp: number | null; oi: number | null; oiChg: number | null; vol: number | null; iv: number | null; delta: number | null; theta: number | null };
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
  return { raw, chain };
}

export async function loadBars(userId: number, symbol: string, style: Style): Promise<Bar[]> {
  const u = symbol.toUpperCase();
  const idx = UNDERLYING_INDEX[u];
  const series = idx ? `${idx === "SENSEX" || idx === "BANKEX" ? "BSEIDX" : "NSEIDX"}:${idx}` : `NSE:${u}`;
  const r = await getBars(series, style === "intraday" ? "5m" : "1D", userId).catch(() => null);
  return (r?.bars ?? []).slice(-300);
}

function tableRows(c: AgentChain, atm: number, step: number, window = 12): ChainTableRow[] {
  const leg = (l: AgentChain["rows"][number]["ce"]): CompactLeg | null =>
    l && { ltp: l.ltp, oi: l.oi, oiChg: l.oiChange, vol: l.volume, iv: l.iv !== null ? Math.round(l.iv * 1000) / 10 : null, delta: l.delta !== null ? Math.round(l.delta * 1000) / 1000 : null, theta: l.theta !== null ? Math.round(l.theta * 100) / 100 : null };
  return c.rows.filter((r) => Math.abs(r.strike - atm) <= window * step).map((r) => ({ strike: r.strike, atm: r.strike === atm, ce: leg(r.ce), pe: leg(r.pe) }));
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
    plan, claude, chain: tableRows(chain, plan.metrics.atm, plan.metrics.step),
    meta: { spotSource: raw.spotSource, broker: raw.broker, expiries: raw.expiries, lotSize: raw.lotSize, asOf: raw.asOf },
  };
  if (opts.notify) {
    const s = await store.getSettings(userId);
    if (s.telegram.sendRecos && actionable(plan, claude)) await sendTelegram(recoMessage(plan, claude));
  }
  return res;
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
  if (LEVEL_RANK[level] < LEVEL_RANK[s.telegram.minLevel]) return;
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

/** Start of the current clock-aligned scan slot (09:30, 09:45, ...) in epoch ms, or null outside the window. */
export function currentSlot(s: store.AgentSettings["scan"], now = new Date()): number | null {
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

export function nextSlotLabel(s: store.AgentSettings["scan"], now = new Date()): string {
  const slot = currentSlot(s, now);
  if (slot === null) return `${s.start} next trading day`;
  const next = new Date(slot + s.interval * 60_000);
  const { h, m } = istHm(next);
  return h * 60 + m > minutes(s.end) ? `${s.start} next trading day` : `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

export type ScanRow = { symbol: string; style: Style; action: string; score: number; summary: string; claude: string | null; signal: boolean; status: string; spot: number; pcr: number | null; support: number | null; resistance: number | null; dayChangePct: number | null; error?: string };

export async function runScan(userId: number, opts: { scheduled: boolean; send: boolean; symbols?: string[]; styles?: Style[] }) {
  const settings = await store.getSettings(userId);
  const sc = settings.scan;
  const state = settings.state;
  const now = new Date();
  const { h, m } = istHm(now);
  const late = h * 60 + m > minutes(sc.intradayCutoff);
  const jobs = (opts.symbols ?? sc.symbols).flatMap((sym) => (opts.styles ?? sc.styles).map((style) => ({ sym: sym.toUpperCase(), style })));

  // Fetch and analyse everything in parallel (keeps a scan inside the serverless time limit).
  const analysed = await Promise.all(jobs.map(async (j) => {
    try {
      const [{ chain }, bars] = await Promise.all([loadChain(userId, j.sym, j.style), loadBars(userId, j.sym, j.style)]);
      return { ...j, chain, plan: buildPlan(chain, bars, j.style), error: null as string | null };
    } catch (e) {
      return { ...j, chain: null, plan: null, error: (e as Error).message };
    }
  }));

  const claudeCache = { ...(state.claudeCache ?? {}) };
  const sent = { ...(state.sent ?? {}) };
  const repeatMs = sc.repeatMin * 60_000;
  const rows: (ScanRow & { plan?: Plan; claudeObj?: ClaudePick | LlmError | null; sigKey?: string })[] = await Promise.all(analysed.map(async (a) => {
    if (!a.plan || !a.chain) return { symbol: a.sym, style: a.style, action: "ERROR", score: 0, summary: a.error ?? "failed", claude: null, signal: false, status: "", spot: 0, pcr: null, support: null, resistance: null, dayChangePct: null, error: a.error ?? "failed" };
    const plan = a.plan;
    let signal = plan.action === "BUY" && !(a.style === "intraday" && late);
    let claude: ClaudePick | LlmError | null = null;
    if (sc.llm === "always" || (sc.llm === "on_signal" && signal)) {
      const ruleKey = plan.contract ? `${plan.contract.right}|${plan.contract.strike}` : `WAIT|${Math.round(plan.biasScore / 10)}`;
      const ck = `${a.sym}|${a.style}`;
      const hit = claudeCache[ck];
      if (hit && hit.ruleKey === ruleKey && Date.now() - hit.at < repeatMs) claude = hit.review as ClaudePick;
      else {
        claude = await claudeFor(plan, a.chain);
        if (!isLlmError(claude)) claudeCache[ck] = { at: Date.now(), ruleKey, review: claude };
      }
      if (!isLlmError(claude)) signal = claude.verdict === "TAKE" && !(a.style === "intraday" && late);
    }
    let status = "";
    let sigKey: string | undefined;
    if (signal) {
      const c = claude && !isLlmError(claude) && claude.verdict === "TAKE" ? claude : null;
      const key = c ? `${c.option_type}|${c.strike}` : `${plan.contract!.right}|${plan.contract!.strike}`;
      sigKey = key;
      const prev = sent[`${a.sym}|${a.style}`];
      if (prev && prev.key === key && Date.now() - prev.at < repeatMs) {
        const { h: ph, m: pm } = istHm(new Date(prev.at));
        status = `still valid (sent ${String(ph).padStart(2, "0")}:${String(pm).padStart(2, "0")})`;
      } else {
        status = prev && prev.key.split("|")[0] !== key.split("|")[0] && Date.now() - prev.at < 3 * 3600_000 ? "🔄 FLIPPED" : "🆕 NEW";
      }
    }
    const t = plan.technicals;
    return {
      symbol: a.sym, style: a.style, action: plan.action, score: plan.biasScore, summary: plan.summary, signal, status,
      claude: claude && !isLlmError(claude) ? claude.verdict : null, spot: plan.metrics.spot, pcr: plan.metrics.pcrNear,
      support: plan.metrics.support, resistance: plan.metrics.resistance, dayChangePct: t.available ? t.dayChangePct : null, plan, claudeObj: claude, sigKey,
    };
  }));

  // Holiday / stalled-feed guard: identical spots to the previous scheduled scan => don't message.
  const spots = Object.fromEntries(rows.filter((r) => r.spot).map((r) => [r.symbol, r.spot]));
  const frozen = opts.scheduled && Object.keys(spots).length > 0 && JSON.stringify(spots) === JSON.stringify(state.lastSpots ?? {});
  const fresh = rows.filter((r) => r.status === "🆕 NEW" || r.status === "🔄 FLIPPED");
  if (opts.send && telegramConfigured() && !frozen) {
    if (!(sc.quiet && opts.scheduled && !fresh.length)) await sendTelegram(await digest(userId, rows, late, sc, now));
    // Full recommendations honour the "Send scan recommendations" setting. A signal counts as sent
    // (and is muted for repeatMin) only once its message was actually delivered.
    if (settings.telegram.sendRecos) {
      for (const r of fresh) {
        const res = await sendTelegram((r.status === "🔄 FLIPPED" ? "🔄 <b>Signal flipped</b>\n" : "") + recoMessage(r.plan!, r.claudeObj ?? null));
        if (res.ok && r.sigKey) sent[`${r.symbol}|${r.style}`] = { at: Date.now(), key: r.sigKey };
      }
    }
  }
  await store.patchState(userId, { claudeCache, sent, lastSpots: spots, ...(opts.scheduled ? { lastScanAt: Date.now() } : {}) });
  const publicRows: ScanRow[] = rows.map((r) => {
    const copy = { ...r };
    delete copy.plan;
    delete copy.claudeObj;
    delete copy.sigKey;
    return copy;
  });
  return { rows: publicRows, frozen };
}

async function digest(userId: number, rows: ScanRow[], late: boolean, sc: store.AgentSettings["scan"], now: Date) {
  const { h, m } = istHm(now);
  const lines = [`📊 <b>Market scan ${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}</b>`];
  for (const r of rows) {
    if (r.error) {
      lines.push(`⚠️ <b>${esc(r.symbol)}</b>: ${esc(r.error).slice(0, 120)}`);
      continue;
    }
    const chg = r.dayChangePct === null ? "" : r.dayChangePct >= 0 ? ` ▲${r.dayChangePct.toFixed(2)}%` : ` ▼${Math.abs(r.dayChangePct).toFixed(2)}%`;
    const mood = r.score >= 22 ? "🟢" : r.score <= -22 ? "🔴" : "⚪";
    const what = r.signal ? `<b>BUY</b> ${esc(r.status)}` : r.action === "BUY" && r.claude ? `Claude: ${r.claude}` : r.action === "BUY" && late && r.style === "intraday" ? "signal, but past intraday cutoff" : "wait";
    lines.push(`${mood} <b>${esc(r.symbol)}</b>${sc.styles.length > 1 ? ` <i>${r.style.slice(0, 5)}</i>` : ""} ${f2(r.spot)}${chg} · bias ${r.score > 0 ? "+" : ""}${r.score} · PCR ${r.pcr ?? "–"} · S ${r.support ?? "–"} / R ${r.resistance ?? "–"} · ${what}`);
  }
  const open = await store.listPositions(userId, "OPEN");
  if (open.length) {
    const pnl = open.reduce((a, p) => a + ((p.lastLtp ?? p.entryPrice) - p.entryPrice) * p.qty, 0);
    const exits = open.filter((p) => p.advice?.action === "EXIT").map((p) => `#${p.id}`);
    lines.push(`\n💼 Open positions: ${open.length} · P&amp;L <b>₹${Math.round(pnl).toLocaleString("en-IN")}</b>${exits.length ? ` · ⚠️ EXIT advised: ${exits.join(", ")}` : ""}  (/positions)`);
  }
  if (late) lines.push(`<i>Past ${sc.intradayCutoff}: no new intraday entries.</i>`);
  lines.push(`<i>Next scan ${nextSlotLabel(sc, now)}</i>`);
  return lines.join("\n");
}

// ------------------------------------------------------------------ scheduler entry point
/** Called every minute by an external scheduler (cron-job.org) during market hours. */
export async function cronRun(budgetMs = 50_000) {
  const owner = await store.ownerUserId();
  if (!owner) return { ok: false, note: "No owner account: set AGENT_OWNER_EMAIL (or ADMIN_EMAILS) to your login email." };
  const now = new Date();
  const { h, m, dow } = istHm(now);
  const mins = h * 60 + m;
  if (dow === 0 || dow === 6 || mins < 9 * 60 + 15 || mins > 15 * 60 + 32) return { ok: true, note: "market closed" };
  // One run at a time: a slow scan must not overlap the next minute's call (double alerts).
  const sql = await db();
  const [lock] = await sql<{ name: string }[]>`
    INSERT INTO job_locks (name, until) VALUES ('options-agent', now() + interval '110 seconds')
    ON CONFLICT (name) DO UPDATE SET until = EXCLUDED.until WHERE job_locks.until < now()
    RETURNING name`;
  if (!lock) return { ok: true, note: "previous run still in progress" };
  try {
    const deadline = Date.now() + budgetMs;
    const monitor = await runMonitor(owner.id, deadline - 20_000).catch((e) => [{ id: 0, ok: false, note: (e as Error).message }]);
    const settings = await store.getSettings(owner.id);
    let scan: unknown = "not due";
    const slot = currentSlot(settings.scan, now);
    if (settings.scan.enabled && slot !== null && (settings.state.lastScanAt ?? 0) < slot) {
      await store.patchState(owner.id, { lastScanAt: Date.now() }); // claim this slot before the slow part
      scan = await runScan(owner.id, { scheduled: true, send: true }).then((r) => ({ rows: r.rows.length, frozen: r.frozen })).catch((e) => ({ error: (e as Error).message }));
    }
    const note = `monitor ${monitor.length} position(s); scan ${typeof scan === "string" ? scan : JSON.stringify(scan)}`;
    await store.patchState(owner.id, { lastCron: { at: Date.now(), note } });
    return { ok: true, monitor, scan };
  } finally {
    await sql`DELETE FROM job_locks WHERE name = 'options-agent'`.catch(() => {});
  }
}
