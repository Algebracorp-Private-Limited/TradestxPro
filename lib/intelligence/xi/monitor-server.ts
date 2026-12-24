import "server-only";
/**
 * XI.18 monitor tick (owner only). One bounded pass over the tasks the schedule says are due. It is called by the
 * persistent worker (scripts/xi-monitor-worker.mjs) and can also be called by an external scheduler, so it never
 * depends on a browser. State, checkpoints, backoff and the heartbeat live in agent_settings.settings.xiMonitor
 * (an existing table): a restarted worker resumes where the last one stopped. A lock prevents overlapping ticks.
 *
 * No order is ever placed. Decisions are stored and, when they matter, sent as in-app notifications.
 */
import { db } from "../../db";
import { ResearchContext } from "./context.ts";
import { marketBrief } from "./market-server.ts";
import { profileResearch } from "./mtf-research.ts";
import { PROFILES, type MtfResult } from "./mtf.ts";
import { technicalOnBars, type FrameSet } from "./asset-core.ts";
import { serverSources } from "./sources.ts";
import { decide, type Evidence, type MonitorDecision, type MonitorInput } from "./monitor-decision.ts";
import { backoffMinutes, DEFAULT_SCHEDULE, dueTasks, type TaskId } from "./monitor-schedule.ts";
import { loadRiskConfig, portfolioState } from "./xrisk-server.ts";
import { notify } from "../monitoring/alerts.ts";
import { UNDERLYING_INDEX } from "../../options/underlyings.ts";

export type StoredDecision = MonitorDecision & { key: string; label: string; series: string; at: string; changedAt: string };
export type RunLog = { task: TaskId; at: string; ms: number; ok: boolean; note: string };
export type MonitorState = {
  beat: number | null; last: Partial<Record<TaskId, number>>; failures: Partial<Record<TaskId, number>>; retryAt: Partial<Record<TaskId, number>>;
  cursor: number; evidence: Record<string, { at: string; items: Evidence[] }>; market: { at: string; regime: string | null; lean: Evidence["lean"]; note: string } | null;
  decisions: Record<string, StoredDecision>; runs: RunLog[]; days: Record<string, { decisions: number; alerts: number; failures: number; note: string }>;
  lock: { until: number; by: string } | null;
};
const EMPTY: MonitorState = { beat: null, last: {}, failures: {}, retryAt: {}, cursor: 0, evidence: {}, market: null, decisions: {}, runs: [], days: {}, lock: null };

export async function monitorState(userId: number): Promise<MonitorState> {
  const sql = await db();
  const [r] = await sql<{ m: MonitorState | null }[]>`SELECT settings->'xiMonitor' AS m FROM agent_settings WHERE user_id = ${userId}`.catch(() => []);
  return { ...EMPTY, ...(r?.m ?? {}) };
}

async function save(userId: number, s: MonitorState) {
  const sql = await db();
  await sql`UPDATE agent_settings SET settings = jsonb_set(settings, '{xiMonitor}', ${sql.json(s as never)}), updated_at = now() WHERE user_id = ${userId}`;
}

/** Take the tick lock for `ms`; false when another tick holds it. */
async function lock(userId: number, by: string, ms: number, now: number): Promise<boolean> {
  const sql = await db();
  await sql`INSERT INTO agent_settings (user_id, settings) VALUES (${userId}, '{}'::jsonb) ON CONFLICT (user_id) DO NOTHING`;
  await sql`UPDATE agent_settings SET settings = jsonb_set(settings, '{xiMonitor}', COALESCE(settings->'xiMonitor', '{}'::jsonb)) WHERE user_id = ${userId}`;
  const r = await sql`UPDATE agent_settings SET settings = jsonb_set(settings, '{xiMonitor,lock}', ${sql.json({ until: now + ms, by } as never)})
                       WHERE user_id = ${userId} AND COALESCE((settings->'xiMonitor'->'lock'->>'until')::bigint, 0) < ${now}`;
  return r.count > 0;
}

const DIRECTIONAL = new Set(["trend", "momentum", "structure", "volume", "patterns", "derivatives", "volatility", "breadth", "alignment", "statistical"]);
const IST_DAY = (d: Date) => new Date(d.getTime() + 19_800_000).toISOString().slice(0, 10);

async function evidenceFor(userId: number, symbol: string, now: Date): Promise<Evidence[]> {
  const src = serverSources(userId, now);
  let votes: MtfResult["votes"];
  if (symbol.startsWith("DELTA:")) {
    // Crypto has no NSE series: the XI.06 swing profile on the Delta bars, as the crypto agent does.
    const frames: FrameSet = {};
    for (const { tf } of PROFILES.swing.frames) { const fb = await src.frameBars!(symbol, tf); if (fb.bars.length) frames[tf] = fb.bars; }
    votes = technicalOnBars("swing", frames, "Delta Exchange").votes;
  } else {
    const ctx = new ResearchContext({ symbol, assetClass: UNDERLYING_INDEX[symbol] ? "index" : "equity" }, src, now);
    votes = (await profileResearch(ctx, "swing", now)).votes;
  }
  return votes.filter((v) => DIRECTIONAL.has(v.group)).map((v) => ({ group: v.group === "alignment" ? "trend" : v.group, lean: v.lean, detail: v.note || [...v.supporting, ...v.contradicting].slice(0, 2).join("; "), completed: true }));
}

type Item = { key: string; label: string; series: string; evidenceKey: string; invert: boolean; input: Omit<MonitorInput, "evidence" | "risk" | "events" | "qualifiedSetup"> };

/** Open positions from the agent stores. Option levels are premiums (long); evidence comes from the underlying. */
async function openItems(userId: number, now: Date): Promise<Item[]> {
  const sql = await db();
  const fresh = (at: Date | null) => (at ? (now.getTime() - at.getTime()) / 1000 : null);
  const stocks = await sql<{ id: number; symbol: string; entry_price: number; stop_loss: number; target1: number; target2: number; t1_hit: boolean; last_price: number | null; last_update: Date | null }[]>`
    SELECT id, symbol, entry_price, stop_loss, target1, target2, t1_hit, last_price, last_update FROM agent_stock_positions WHERE user_id = ${userId} AND status = 'OPEN'`.catch(() => []);
  const opts = await sql<{ id: number; symbol: string; strike: number; opt_right: string; expiry: Date; entry_price: number; stop_loss: number; target1: number; target2: number; t1_hit: boolean; last_ltp: number | null; last_update: Date | null }[]>`
    SELECT id, symbol, strike, opt_right, expiry, entry_price, stop_loss, target1, target2, t1_hit, last_ltp, last_update FROM agent_positions WHERE user_id = ${userId} AND status = 'OPEN'`.catch(() => []);
  return [
    ...stocks.map((r): Item => ({ key: `equity:${r.id}`, label: `${r.symbol} (stock)`, series: `NSE:${r.symbol}`, evidenceKey: r.symbol, invert: false, input: {
      state: "ACTIVE", side: "LONG", entry: r.entry_price, stop: r.stop_loss, targets: [r.target1, r.target2], t1Hit: r.t1_hit,
      price: r.last_price === null ? null : { value: r.last_price, at: r.last_update?.toISOString() ?? "", completed: false }, dataAgeSeconds: fresh(r.last_update), maxAgeSeconds: 600 } })),
    ...opts.map((r): Item => ({ key: `options:${r.id}`, label: `${r.symbol} ${r.strike} ${r.opt_right} ${r.expiry.toISOString().slice(0, 10)}`, series: r.symbol, evidenceKey: r.symbol, invert: r.opt_right === "PE", input: {
      state: "ACTIVE", side: "LONG", entry: r.entry_price, stop: r.stop_loss, targets: [r.target1, r.target2], t1Hit: r.t1_hit,
      price: r.last_ltp === null ? null : { value: r.last_ltp, at: r.last_update?.toISOString() ?? "", completed: false }, dataAgeSeconds: fresh(r.last_update), maxAgeSeconds: 300 } })),
  ];
}

const flip = (e: Evidence): Evidence => ({ ...e, lean: e.lean === "bullish" ? "bearish" : e.lean === "bearish" ? "bullish" : e.lean });
const ALERT_ACTIONS = new Set(["EXIT", "PARTIAL EXIT", "REVERSAL CONFIRMED", "REDUCE", "DATA INTERRUPTED"]);

async function runTask(task: TaskId, userId: number, s: MonitorState, now: Date): Promise<string> {
  const sql = await db();
  const items = await openItems(userId, now);
  const symbols = [...new Set(items.map((i) => i.evidenceKey))];
  if (task === "pre-market" || task === "wider-scan" || task === "eod") {
    const b = await marketBrief(userId, now);
    const reg = b.classification?.regime ?? null;
    s.market = { at: now.toISOString(), regime: reg, lean: reg?.includes("bullish") ? "bullish" : reg?.includes("bearish") ? "bearish" : reg ? "neutral" : null, note: b.classification?.basis ?? (b.classificationMissing.join("; ") || "no classification") };
    if (task === "eod") {
      const day = IST_DAY(now), todays = Object.values(s.decisions).filter((d) => d.at.slice(0, 10) === day);
      const failures = s.runs.filter((r) => !r.ok && r.at.slice(0, 10) === day).length;
      s.days[day] = { decisions: todays.length, alerts: todays.filter((d) => ALERT_ACTIONS.has(d.action)).length, failures, note: todays.length ? `${todays.length} monitored item${todays.length === 1 ? "" : "s"}; market ${reg ?? "unclassified"}` : `No open positions monitored; market ${reg ?? "unclassified"}` };
      for (const k of Object.keys(s.days).sort().slice(0, -60)) delete s.days[k];
    }
    return `market ${reg ?? "unclassified"}`;
  }
  if (task === "priority-scan" || task === "initial-scan" || task === "crypto") {
    const crypto = (process.env.XI_MONITOR_CRYPTO ?? "DELTA:BTCUSD,DELTA:ETHUSD").split(",").map((x) => x.trim()).filter(Boolean);
    const queue = task === "crypto" ? crypto : symbols;
    if (!queue.length) return "nothing to scan";
    // Resumable: a page of at most 8 instruments per tick, continuing from the saved cursor.
    const start = task === "crypto" ? 0 : s.cursor % queue.length, page = queue.slice(start, start + 8);
    let done = 0;
    for (const sym of page) {
      try { s.evidence[sym] = { at: now.toISOString(), items: await evidenceFor(userId, sym, now) }; done++; } catch (e) { s.evidence[sym] = { at: now.toISOString(), items: [] }; console.error("xi monitor evidence", sym, (e as Error).message); }
    }
    if (task !== "crypto") s.cursor = (start + page.length) % queue.length;
    return `${done}/${page.length} instruments (${queue.length} queued)`;
  }
  // positions
  const [{ config }, pf] = await Promise.all([loadRiskConfig(userId), portfolioState(userId, now)]);
  const exposurePct = (pf.holdings.reduce((a, h) => a + h.notional, 0) / config.capital) * 100;
  const risk = {
    lossLimitBreach: pf.realisedToday !== null && -pf.realisedToday >= config.dailyLossLimit ? `Daily loss limit reached (realised ₹${Math.round(-pf.realisedToday).toLocaleString("en-IN")} of ₹${config.dailyLossLimit.toLocaleString("en-IN")}).` : pf.realisedWeek !== null && -pf.realisedWeek >= config.weeklyLossLimit ? `Weekly loss limit reached (realised ₹${Math.round(-pf.realisedWeek).toLocaleString("en-IN")}).` : null,
    exposureBreach: exposurePct > config.maxPortfolioExposurePct ? `Portfolio exposure ${Math.round(exposurePct)}% is above the ${config.maxPortfolioExposurePct}% limit.` : null,
  };
  let alerts = 0;
  const seen = new Set<string>();
  for (const it of items) {
    seen.add(it.key);
    const ev = (s.evidence[it.evidenceKey]?.items ?? []).map((e) => (it.invert ? flip(e) : e));
    const marketEv: Evidence[] = s.market?.lean ? [{ group: "breadth", lean: it.invert ? flip({ group: "", lean: s.market.lean, detail: "", completed: true }).lean : s.market.lean, detail: `Market regime: ${s.market.regime}`, completed: true }] : [];
    const d = decide({ ...it.input, evidence: [...ev, ...marketEv], risk, events: [], qualifiedSetup: false });
    const prev = s.decisions[it.key];
    const changed = !prev || prev.action !== d.action || prev.severity !== d.severity;
    s.decisions[it.key] = { ...d, key: it.key, label: it.label, series: it.series, at: now.toISOString(), changedAt: changed ? now.toISOString() : prev!.changedAt };
    if (changed && (ALERT_ACTIONS.has(d.action) || d.severity === "L2" || d.severity === "L3" || d.severity === "L4")) {
      alerts++;
      await notify(sql, userId, { kind: "alert", title: `${d.action}${d.severity ? ` (${d.severity})` : ""}: ${it.label}`, body: d.reasons.join(" "), link: "/agent/xintelligence/monitor", d: IST_DAY(now) }).catch(() => {});
    }
  }
  for (const k of Object.keys(s.decisions)) if (!seen.has(k)) delete s.decisions[k];
  return `${items.length} positions, ${alerts} alert${alerts === 1 ? "" : "s"}`;
}

/** One monitor pass. `budgetMs` bounds the work so the caller's time limit is never exceeded. */
export async function monitorTick(userId: number, by: string, now = new Date(), budgetMs = 240_000): Promise<{ ran: RunLog[]; skipped: string | null; state: MonitorState }> {
  const t0 = Date.now(), nowS = Math.floor(now.getTime() / 1000);
  if (!(await lock(userId, by, budgetMs + 30_000, nowS))) return { ran: [], skipped: "another monitor tick holds the lock", state: await monitorState(userId) };
  const s = await monitorState(userId);
  const ran: RunLog[] = [];
  try {
    s.beat = nowS;
    const plan = dueTasks(now, s.last, DEFAULT_SCHEDULE);
    for (const d of plan.due) {
      if ((s.retryAt[d.id] ?? 0) > nowS) continue;
      if (Date.now() - t0 > budgetMs) break; // the rest stays due and runs on the next tick
      const t = Date.now();
      try {
        const note = await runTask(d.id, userId, s, now);
        s.last[d.id] = nowS; s.failures[d.id] = 0; delete s.retryAt[d.id];
        ran.push({ task: d.id, at: now.toISOString(), ms: Date.now() - t, ok: true, note });
      } catch (e) {
        const f = (s.failures[d.id] ?? 0) + 1;
        s.failures[d.id] = f; s.retryAt[d.id] = nowS + backoffMinutes(f) * 60;
        ran.push({ task: d.id, at: now.toISOString(), ms: Date.now() - t, ok: false, note: ((e as Error).message || "failed").slice(0, 200) });
      }
    }
    s.runs = [...ran, ...s.runs].slice(0, 60);
  } finally {
    s.lock = null;
    await save(userId, s);
  }
  return { ran, skipped: null, state: s };
}
