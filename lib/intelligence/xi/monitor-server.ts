import { lastCompletedSession } from "../core/freshness.ts";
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
import { appendEvent } from "../../agent/archive/store.ts";
import type { EventKind } from "../../agent/archive/model.ts";
import { activeDiscoveryRecs, discoverySchedulerBeat, discoveryReady } from "./discovery-store.ts";
import { discoveryTick } from "./discovery-server.ts";

export type StoredDecision = MonitorDecision & { key: string; label: string; series: string; at: string; changedAt: string };
export type RunLog = { task: TaskId; at: string; ms: number; ok: boolean; note: string };
export type MonitorState = {
  beat: number | null; last: Partial<Record<TaskId, number>>; failures: Partial<Record<TaskId, number>>; retryAt: Partial<Record<TaskId, number>>;
  cursor: number; evidence: Record<string, { at: string; items: Evidence[]; price?: { value: number; high: number; low: number; at: string } | null }>; market: { at: string; regime: string | null; lean: Evidence["lean"]; note: string } | null;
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

/** Lock expiry in epoch seconds. `now` is in seconds and `ms` in milliseconds (XI.25A.05 fix: the expiry used to add
 * milliseconds to seconds, so a tick killed mid-run left the monitor locked for days instead of minutes). */
export const lockUntil = (now: number, ms: number) => now + Math.ceil(ms / 1000);

/** Take the tick lock for `ms`; false when another tick holds it. */
async function lock(userId: number, by: string, ms: number, now: number): Promise<boolean> {
  const sql = await db();
  await sql`INSERT INTO agent_settings (user_id, settings) VALUES (${userId}, '{}'::jsonb) ON CONFLICT (user_id) DO NOTHING`;
  await sql`UPDATE agent_settings SET settings = jsonb_set(settings, '{xiMonitor}', COALESCE(settings->'xiMonitor', '{}'::jsonb)) WHERE user_id = ${userId}`;
  const r = await sql`UPDATE agent_settings SET settings = jsonb_set(settings, '{xiMonitor,lock}', ${sql.json({ until: lockUntil(now, ms), by } as never)})
                       WHERE user_id = ${userId} AND (COALESCE((settings->'xiMonitor'->'lock'->>'until')::bigint, 0) < ${now}
                         -- A lock written by the old unit bug expires days ahead; no real tick holds one beyond an hour.
                         OR (settings->'xiMonitor'->'lock'->>'until')::bigint > ${now + 3600})`;
  return r.count > 0;
}

const DIRECTIONAL = new Set(["trend", "momentum", "structure", "volume", "patterns", "derivatives", "volatility", "breadth", "alignment", "statistical"]);
const IST_DAY = (d: Date) => new Date(d.getTime() + 19_800_000).toISOString().slice(0, 10);

type Px = { value: number; high: number; low: number; at: string } | null;
/** IST trading date of a daily bar from its timestamp. */
export const barDay = (at: string) => new Date(Date.parse(at) + 19_800_000).toISOString().slice(0, 10);
const lastPx = (bars: readonly { t: number; c: number; h: number; l: number }[]): Px => { const b = bars.at(-1); return b ? { value: b.c, high: b.h, low: b.l, at: new Date(b.t * 1000).toISOString() } : null; };

async function evidenceFor(userId: number, symbol: string, now: Date): Promise<{ items: Evidence[]; price: Px }> {
  const src = serverSources(userId, now);
  let votes: MtfResult["votes"], price: Px = null;
  if (symbol.startsWith("DELTA:")) {
    // Crypto has no NSE series: the XI.06 swing profile on the Delta bars, as the crypto agent does.
    const frames: FrameSet = {};
    for (const { tf } of PROFILES.swing.frames) { const fb = await src.frameBars!(symbol, tf); if (fb.bars.length) frames[tf] = fb.bars; }
    votes = technicalOnBars("swing", frames, "Delta Exchange").votes;
    price = lastPx(frames[PROFILES.swing.frames[0].tf] ?? []);
  } else {
    const ctx = new ResearchContext({ symbol, assetClass: UNDERLYING_INDEX[symbol] ? "index" : "equity" }, src, now);
    votes = (await profileResearch(ctx, "swing", now)).votes;
    const inst = await ctx.instrument().catch(() => null);
    if (inst) price = lastPx((await ctx.bars(inst.series).catch(() => ({ value: [] }))).value);
  }
  const items = votes.filter((v) => DIRECTIONAL.has(v.group)).map((v) => ({ group: v.group === "alignment" ? "trend" : v.group, lean: v.lean, detail: v.note || [...v.supporting, ...v.contradicting].slice(0, 2).join("; "), completed: true }));
  return { items, price };
}

type Item = { key: string; label: string; series: string; evidenceKey: string; invert: boolean; recId?: number; qualified?: boolean; expiry?: string | null; input: Omit<MonitorInput, "evidence" | "risk" | "events" | "qualifiedSetup"> };

/** Archive event kind for a monitor action (migration 019). */
const EVENT_OF: Partial<Record<string, EventKind>> = {
  ENTER: "ENTRY_TRIGGERED", HOLD: "HOLD", ADD: "ADD", "TRAIL SL": "TRAIL_SL", "PARTIAL EXIT": "PARTIAL_EXIT", REDUCE: "REDUCE", HEDGE: "HEDGE", EXIT: "EXIT",
  "REVERSAL WARNING": "REVERSAL_WARNING", "REVERSAL CONFIRMED": "REVERSAL_CONFIRMED", "RE-ENTRY WATCH": "RE_ENTRY_WATCH", WAIT: "WAIT", "NO TRADE": "NO_TRADE", "DATA INTERRUPTED": "DATA_INTERRUPTED",
};

/** Lanes whose archived recommendations the monitor can follow on the price it already reads (the instrument's own bars). */
const MONITORABLE = ["equity", "investment", "crypto"];

/**
 * Open recommendations from the autonomous pipeline (source xi_discovery). Equity and crypto are monitored on their own
 * bars; option, future, commodity and forex recommendations need a live contract quote the monitor does not read yet,
 * so they are counted as unmonitored, never guessed.
 */
async function discoveryItems(userId: number, now: Date): Promise<{ items: Item[]; unmonitored: number }> {
  const sql = await db();
  const rows = await activeDiscoveryRecs(sql, userId, now).catch(() => []);
  const today = IST_DAY(now);
  let unmonitored = 0;
  const items: Item[] = [];
  for (const r of rows) {
    if (!MONITORABLE.includes(r.agent)) { unmonitored++; continue; }
    const kinds = r.kinds ?? [];
    const crypto = r.agent === "crypto";
    const key = crypto ? `DELTA:${r.instrument.replace(/^DELTA:/, "")}` : r.underlying;
    items.push({
      key: `rec:${r.id}`, label: `${r.underlying} ${r.horizon} ${r.action} (#${r.id})`, series: r.instrument, evidenceKey: key, invert: r.action === "SELL", recId: Number(r.id),
      qualified: (r.research_date instanceof Date ? r.research_date.toISOString().slice(0, 10) : String(r.research_date)) === today || kinds.includes("REAFFIRMED"),
      expiry: r.original?.contract?.expiry ?? null,
      input: {
        state: kinds.includes("ENTRY_TRIGGERED") || kinds.includes("POSITION_LOGGED") ? "ACTIVE" : "WATCHING", side: r.action === "SELL" ? "SHORT" : "LONG",
        entry: r.entry, entryZone: r.original?.entryZone ?? null, stop: r.stop_loss, targets: (r.targets ?? []).map(Number), t1Hit: kinds.includes("TARGET_HIT") || kinds.includes("PARTIAL_EXIT"),
        price: null, dataAgeSeconds: null,
        // Daily-horizon research is followed on completed daily bars: a weekend and a holiday are within the limit.
        maxAgeSeconds: crypto ? 2 * 3600 : 4 * 86_400,
      },
    });
  }
  return { items, unmonitored };
}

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
  const ready = await discoveryReady(sql).catch(() => ({ archive: false, multiAsset: false, jobs: false, missing: ["017", "019", "020"] }));
  const disc = ready.archive ? await discoveryItems(userId, now) : { items: [], unmonitored: 0 };
  const items = [...(await openItems(userId, now)), ...disc.items];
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
    if (task === "wider-scan") {
      // XI.25A.03: the wider scan is the autonomous discovery pass (bounded; resumes from its checkpoints).
      if (ready.missing.length) return `market ${reg ?? "unclassified"}; discovery waiting for migrations ${ready.missing.join(", ")}`;
      // Fallback only: the dedicated discovery scheduler (/api/cron/xi-discovery) normally runs it. When that has
      // beaten in the last 20 minutes the monitor leaves discovery to it, so the two never duplicate the work.
      const sch = await discoverySchedulerBeat(sql);
      if (sch !== null && now.getTime() - sch < 20 * 60_000) return `market ${reg ?? "unclassified"}; discovery runs on its own scheduler (last ${Math.round((now.getTime() - sch) / 60_000)} min ago)`;
      const d = await discoveryTick(userId, `monitor-${process.pid}`, { budgetMs: 120_000, now, role: "monitor" });
      return `market ${reg ?? "unclassified"}; discovery ${d.skipped ?? d.lanes.map((l) => `${l.lane} ${l.note}`).join("; ")}`;
    }
    return `market ${reg ?? "unclassified"}`;
  }
  if (task === "priority-scan" || task === "initial-scan" || task === "crypto") {
    const crypto = (process.env.XI_MONITOR_CRYPTO ?? "DELTA:BTCUSD,DELTA:ETHUSD").split(",").map((x) => x.trim()).filter(Boolean);
    const queue = task === "crypto" ? [...new Set([...crypto, ...symbols.filter((x) => x.startsWith("DELTA:"))])] : symbols.filter((x) => !x.startsWith("DELTA:"));
    if (!queue.length) return "nothing to scan";
    // Resumable: a page of at most 8 instruments per tick, continuing from the saved cursor.
    const start = task === "crypto" ? 0 : s.cursor % queue.length, page = queue.slice(start, start + 8);
    let done = 0;
    for (const sym of page) {
      try { const r = await evidenceFor(userId, sym, now); s.evidence[sym] = { at: now.toISOString(), items: r.items, price: r.price }; done++; } catch (e) { s.evidence[sym] = { at: now.toISOString(), items: [], price: null }; console.error("xi monitor evidence", sym, (e as Error).message); }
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
    // XI.25A.10: a discovery record whose instrument the paged evidence scan has not reached yet waits for it; writing
    // DATA INTERRUPTED (an immutable event) before the first look would record a gap that does not exist.
    if (it.recId && !s.evidence[it.evidenceKey]) continue;
    // Discovery recommendations take the price the evidence scan read (a completed bar); positions keep their own.
    const px = it.recId ? s.evidence[it.evidenceKey]?.price ?? null : null;
    // Daily-bar recommendations (all but crypto) are current when their bar is from the last completed NSE session.
    const daily = it.recId !== undefined && !it.evidenceKey.startsWith("DELTA:");
    const session = daily && px ? { bar: barDay(px.at), required: lastCompletedSession(now) } : undefined;
    const input = it.recId ? { ...it.input, price: px ? { value: px.value, high: px.high, low: px.low, at: px.at, completed: true } : null, dataAgeSeconds: px ? (now.getTime() - Date.parse(px.at)) / 1000 : null, session } : it.input;
    const events = it.expiry && (Date.parse(it.expiry) - now.getTime()) / 86_400_000 <= 2 ? [`contract expiry on ${it.expiry}`] : [];
    const d = decide({ ...input, evidence: [...ev, ...marketEv], risk, events, qualifiedSetup: Boolean(it.qualified) });
    const prev = s.decisions[it.key];
    const changed = !prev || prev.action !== d.action || prev.severity !== d.severity;
    s.decisions[it.key] = { ...d, key: it.key, label: it.label, series: it.series, at: now.toISOString(), changedAt: changed ? now.toISOString() : prev!.changedAt };
    // The decision is kept with the recommendation it is about (append-only; the original is never changed).
    if (changed && it.recId && ready.multiAsset && EVENT_OF[d.action]) {
      await appendEvent(sql, userId, it.recId, { kind: EVENT_OF[d.action]!, reason: d.reasons.join(" ").slice(0, 1000) || d.action, details: { severity: d.severity, pnlPct: d.pnlPct, deteriorating: d.deteriorating } }, now).catch((e) => console.error("xi monitor archive event", it.recId, (e as Error).message));
    }
    if (changed && (ALERT_ACTIONS.has(d.action) || d.severity === "L2" || d.severity === "L3" || d.severity === "L4")) {
      alerts++;
      await notify(sql, userId, { kind: "alert", title: `${d.action}${d.severity ? ` (${d.severity})` : ""}: ${it.label}`, body: d.reasons.join(" "), link: "/agent/xintelligence/monitor", d: IST_DAY(now) }).catch(() => {});
    }
  }
  for (const k of Object.keys(s.decisions)) if (!seen.has(k)) delete s.decisions[k];
  const nPos = items.length - disc.items.length;
  return `${nPos} position${nPos === 1 ? "" : "s"}, ${disc.items.length} archived recommendation${disc.items.length === 1 ? "" : "s"} monitored${disc.unmonitored ? `, ${disc.unmonitored} not monitored (needs a live contract quote)` : ""}, ${alerts} alert${alerts === 1 ? "" : "s"}`;
}

/**
 * Refresh on request (the owner's "Refresh prices" button): reads the latest completed bar and evidence of every
 * monitored instrument now, instead of eight per scheduled tick, then re-evaluates every item. Same lock as the
 * scheduled pass, so the two never run together; bounded by `budgetMs` (instruments not reached keep their last read).
 */
export async function monitorRefresh(userId: number, by: string, now = new Date(), budgetMs = 200_000): Promise<{ read: number; total: number; skipped: string | null; note: string }> {
  const t0 = Date.now(), nowS = Math.floor(now.getTime() / 1000);
  if (!(await lock(userId, by, budgetMs + 30_000, nowS))) return { read: 0, total: 0, skipped: "the monitor is running right now; try again in a minute", note: "" };
  const s = await monitorState(userId);
  let read = 0, total = 0, note = "";
  try {
    const sql = await db();
    const ready = await discoveryReady(sql).catch(() => ({ archive: false }));
    const disc = ready.archive ? await discoveryItems(userId, now) : { items: [], unmonitored: 0 };
    const symbols = [...new Set([...(await openItems(userId, now)), ...disc.items].map((i) => i.evidenceKey))];
    total = symbols.length;
    let next = 0;
    const worker = async () => {
      while (next < symbols.length && Date.now() - t0 < budgetMs) {
        const sym = symbols[next++];
        try { const r = await evidenceFor(userId, sym, now); s.evidence[sym] = { at: now.toISOString(), items: r.items, price: r.price }; read++; } catch (e) { console.error("xi monitor refresh", sym, (e as Error).message); }
      }
    };
    await Promise.all(Array.from({ length: Math.min(4, Math.max(1, symbols.length)) }, worker));
    note = await runTask("positions", userId, s, now);
    s.last.positions = nowS;
    s.runs = [{ task: "positions" as const, at: now.toISOString(), ms: Date.now() - t0, ok: true, note: `refresh by the owner: ${read}/${total} instruments read; ${note}` }, ...s.runs].slice(0, 60);
  } finally {
    s.lock = null;
    await save(userId, s);
  }
  return { read, total, skipped: null, note };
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
