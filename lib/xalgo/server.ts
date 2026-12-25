import "server-only";
/**
 * XI.23 XAlgo on the server (owner only). Configuration, emergency controls and algorithm definitions are kept in
 * agent_settings.settings.xalgo (works without any migration). Orders need migration 018. Every action is written to
 * audit_logs (`xalgo.*`). Orders go only to the paper account or the owner's approval queue: there is no live route.
 */
import { db } from "../db";
import { audit } from "../auth";
import { serverSources } from "../intelligence/xi/sources";
import { evaluateStrategy } from "../intelligence/xi/xstrategy";
import { STRATEGY_BY_ID } from "../xchart-pro/strategy/registry";
import { portfolioState } from "../intelligence/xi/xrisk-server";
import { cancelOrder, paperAvailable, placeOrder } from "../intelligence/paper/store";
import {
  applyBrokerEvent, applyControl, clientOrderId, CONTROL_ACTIONS, DEFAULT_CONFIG, DEFAULT_CONTROLS, newOrder, pipeline, sanitizeConfig, TERMINAL,
  type AssetClass, type Context, type ControlAction, type Controls, type ModeKey, type Order, type OrderState, type Signal, type XAlgoConfig,
} from "./core";

type Sql = Awaited<ReturnType<typeof db>>;
export type Algorithm = { id: string; name: string; strategy: string; series: string; assetClass: AssetClass; mode: "research" | "paper" | "assisted"; qty: number; enabled: boolean; createdAt: string; lastRun: { at: string; result: string } | null };
export type XAlgoState = { config: XAlgoConfig; controls: Controls; algorithms: Algorithm[]; configSaved: boolean };

const IST = 19_800_000;
const istTime = (d: Date) => new Date(d.getTime() + IST).toISOString().slice(11, 16);

export async function loadState(userId: number): Promise<XAlgoState> {
  const sql = await db();
  const [r] = await sql<{ x: Partial<XAlgoState> | null }[]>`SELECT settings->'xalgo' AS x FROM agent_settings WHERE user_id = ${userId}`.catch(() => []);
  const x = r?.x ?? {};
  return { config: x.config ? sanitizeConfig(x.config) : DEFAULT_CONFIG, controls: { ...DEFAULT_CONTROLS, ...(x.controls ?? {}), liveDisabled: true }, algorithms: Array.isArray(x.algorithms) ? x.algorithms : [], configSaved: Boolean(x.config) };
}

async function saveState(userId: number, s: XAlgoState) {
  const sql = await db();
  const xalgo = { config: s.config, controls: { ...s.controls, liveDisabled: true }, algorithms: s.algorithms };
  await sql`INSERT INTO agent_settings (user_id, settings, updated_at) VALUES (${userId}, ${sql.json({ xalgo } as never)}, now())
            ON CONFLICT (user_id) DO UPDATE SET settings = agent_settings.settings || EXCLUDED.settings, updated_at = now()`;
}

export async function saveConfig(userId: number, actor: number, input: unknown): Promise<XAlgoConfig> {
  const s = await loadState(userId);
  s.config = sanitizeConfig(input);
  await saveState(userId, s);
  await audit(actor, "xalgo.config.saved", { config: s.config });
  return s.config;
}

/** Applies an emergency control. Release actions must be re-authenticated by the caller (password) before this runs. */
export async function setControl(userId: number, actor: number | null, by: string, action: ControlAction, reason: string, now = new Date()): Promise<Controls> {
  const s = await loadState(userId);
  s.controls = applyControl(s.controls, action, by, reason, now);
  await saveState(userId, s);
  await audit(actor, `xalgo.control.${action}`, { by, reason, safe: CONTROL_ACTIONS[action].safe, controls: s.controls });
  return s.controls;
}

const ALGO_ID = /^[a-z0-9-]{3,40}$/;
export async function saveAlgorithm(userId: number, actor: number, input: Partial<Algorithm>, now = new Date()): Promise<Algorithm[]> {
  const s = await loadState(userId);
  const id = String(input.id ?? "").toLowerCase();
  if (!ALGO_ID.test(id)) throw new Error("Algorithm id: 3–40 lower-case letters, digits or dashes.");
  if (!input.strategy || !STRATEGY_BY_ID[input.strategy]) throw new Error("Choose a strategy from the registry.");
  if (!input.series || !/^(NSE|NSEIDX|DELTA):[A-Z0-9 &.-]{1,40}$/.test(input.series)) throw new Error("Series must look like NSE:RELIANCE.");
  const mode = input.mode === "paper" || input.mode === "assisted" ? input.mode : "research";
  const qty = Math.max(1, Math.min(100_000, Math.floor(Number(input.qty) || 1)));
  const assetClass: AssetClass = input.series.startsWith("DELTA:") ? "crypto" : "equity";
  const prev = s.algorithms.find((a) => a.id === id);
  const algo: Algorithm = { id, name: String(input.name ?? id).slice(0, 80), strategy: input.strategy, series: input.series, assetClass, mode, qty, enabled: input.enabled !== false, createdAt: prev?.createdAt ?? now.toISOString(), lastRun: prev?.lastRun ?? null };
  s.algorithms = [...s.algorithms.filter((a) => a.id !== id), algo].slice(0, 50);
  await saveState(userId, s);
  await audit(actor, "xalgo.algorithm.saved", { algo });
  return s.algorithms;
}

export async function orderStoreReady(sql: Sql): Promise<boolean> {
  const [r] = await sql<{ t: string | null }[]>`SELECT to_regclass('public.xalgo_orders')::text AS t`.catch(() => [{ t: null }]);
  return Boolean(r?.t);
}

type OrderRow = { id: number; client_order_id: string; signal_id: string; mode: ModeKey; strategy: string; instrument: string; asset_class: AssetClass; side: "BUY" | "SELL"; qty: number; order_type: "MARKET" | "LIMIT"; limit_price: number | null; stop_loss: number | null; target: number | null; ref_price: number | null; ref_price_at: Date | null; state: OrderState; filled_qty: number; avg_fill_price: number | null; broker: string; broker_order_id: string | null; paper_order_id: number | null; pipeline: unknown; created_at: Date; updated_at: Date };
export type OrderView = { id: number; clientOrderId: string; mode: string; strategy: string; instrument: string; side: string; qty: number; state: OrderState; filledQty: number; avgFillPrice: number | null; broker: string; paperOrderId: number | null; pipeline: ReturnType<typeof pipeline> | null; createdAt: string; updatedAt: string; events: { at: string; state: string; note: string; actor: string }[] };

export async function listOrders(userId: number, limit = 100): Promise<OrderView[]> {
  const sql = await db();
  if (!(await orderStoreReady(sql))) return [];
  const rows = await sql<OrderRow[]>`SELECT * FROM xalgo_orders WHERE user_id = ${userId} ORDER BY created_at DESC LIMIT ${limit}`;
  const ev = rows.length ? await sql<{ order_id: number; at: Date; state: string; note: string; actor: string }[]>`SELECT order_id, at, state, note, actor FROM xalgo_order_events WHERE order_id IN ${sql(rows.map((r) => r.id))} ORDER BY id` : [];
  return rows.map((r) => ({ id: Number(r.id), clientOrderId: r.client_order_id, mode: r.mode, strategy: r.strategy, instrument: r.instrument, side: r.side, qty: r.qty, state: r.state, filledQty: r.filled_qty, avgFillPrice: r.avg_fill_price, broker: r.broker, paperOrderId: r.paper_order_id === null ? null : Number(r.paper_order_id), pipeline: r.pipeline as OrderView["pipeline"], createdAt: r.created_at.toISOString(), updatedAt: r.updated_at.toISOString(), events: ev.filter((e) => Number(e.order_id) === Number(r.id)).map((e) => ({ at: e.at.toISOString(), state: e.state, note: e.note, actor: e.actor })) }));
}

async function context(sql: Sql, userId: number, st: XAlgoState, mode: ModeKey, s: Signal, ownerAuthorised: boolean, now: Date, riskVerdict: Context["riskVerdict"] = null): Promise<Context> {
  const ready = await orderStoreReady(sql);
  const ids = ready ? new Set((await sql<{ c: string }[]>`SELECT client_order_id AS c FROM xalgo_orders WHERE user_id = ${userId} AND client_order_id = ${clientOrderId(s, mode)}`).map((r) => r.c)) : new Set<string>();
  const lastMinute = ready ? Number((await sql<{ n: number }[]>`SELECT count(*)::int AS n FROM xalgo_orders WHERE user_id = ${userId} AND created_at > now() - interval '1 minute' AND state <> 'BLOCKED'`)[0].n) : 0;
  const pf = await portfolioState(userId, now).catch(() => null);
  const paperOpen = (await paperAvailable(sql).catch(() => false)) ? await sql<{ n: number; v: number }[]>`SELECT count(*)::int AS n, COALESCE(sum(abs(qty * avg_price)), 0)::float AS v FROM paper_positions WHERE user_id = ${userId} AND qty <> 0`.then((r) => r[0]).catch(() => ({ n: 0, v: 0 })) : { n: 0, v: 0 };
  const inUse = (pf?.holdings.reduce((a, h) => a + h.notional, 0) ?? 0) + Number(paperOpen.v);
  return {
    config: st.config, controls: st.controls, mode, now, istTime: istTime(now), existingIds: ids, ordersLastMinute: lastMinute,
    openPositions: (pf?.holdings.length ?? 0) + Number(paperOpen.n), realisedToday: pf?.realisedToday ?? 0, realisedWeek: pf?.realisedWeek ?? 0,
    capitalInUse: inUse, correlatedExposure: inUse, marginAvailable: null, strategyApproved: st.config.strategies.includes(s.strategy.toLowerCase()),
    riskVerdict, riskReasons: [], ownerAuthorised, orderStoreReady: ready,
  };
}

async function insertOrder(sql: Sql, userId: number, o: Order, pl: ReturnType<typeof pipeline>, actor: string): Promise<number | null> {
  const [r] = await sql<{ id: number }[]>`INSERT INTO xalgo_orders (user_id, client_order_id, signal_id, mode, strategy, instrument, asset_class, side, qty, order_type, limit_price, stop_loss, target, ref_price, ref_price_at, state, broker, pipeline)
    VALUES (${userId}, ${o.clientOrderId}, ${o.id}, ${o.mode === "assisted" ? "assisted" : "paper"}, ${o.strategy}, ${o.instrument}, ${o.assetClass}, ${o.side}, ${o.qty}, ${o.orderType}, ${o.limit}, ${o.stop}, ${o.target}, ${o.price}, ${o.priceAt}, ${o.state}, ${o.broker}, ${sql.json(pl as never)})
    ON CONFLICT (user_id, client_order_id) DO NOTHING RETURNING id`;
  if (!r) return null;
  await sql`INSERT INTO xalgo_order_events (order_id, state, note, actor) VALUES (${r.id}, ${o.state}, ${o.events[0].note}, ${actor})`;
  return Number(r.id);
}

async function setState(sql: Sql, id: number, o: Pick<Order, "state" | "filledQty" | "avgFillPrice">, note: string, actor: string, extra: { paperOrderId?: number } = {}) {
  await sql`UPDATE xalgo_orders SET state = ${o.state}, filled_qty = ${o.filledQty}, avg_fill_price = ${o.avgFillPrice}, paper_order_id = COALESCE(${extra.paperOrderId ?? null}, paper_order_id), updated_at = now() WHERE id = ${id}`;
  await sql`INSERT INTO xalgo_order_events (order_id, state, note, actor) VALUES (${id}, ${o.state}, ${note}, ${actor})`;
}

/** Paper instruments use the paper engine's notation (NSE:SYM). Only cash equity is routed to paper from XAlgo. */
const paperInstrument = (s: Signal) => (s.assetClass === "equity" && /^NSE:[A-Z0-9&.-]+$/.test(s.instrument) ? s.instrument : null);

export type SubmitResult = { order: OrderView | null; pipeline: ReturnType<typeof pipeline>; duplicate: boolean; stored: boolean };

/** Steps 1–9 for one signal. Nothing here can reach a live broker. */
export async function submitSignal(userId: number, actor: number, s: Signal, mode: ModeKey, now = new Date()): Promise<SubmitResult> {
  const sql = await db();
  const st = await loadState(userId);
  const ctx = await context(sql, userId, st, mode, s, false, now);
  const pl = pipeline(s, ctx);
  const dup = pl.checks.find((c) => c.id === "duplicate")?.ok === false;
  await audit(actor, "xalgo.pipeline", { signal: s.id, mode, allowed: pl.allowed, destination: pl.destination, blockReason: pl.blockReason });
  if (dup) return { order: (await listOrders(userId, 200)).find((o) => o.clientOrderId === clientOrderId(s, mode)) ?? null, pipeline: pl, duplicate: true, stored: false };
  if (!ctx.orderStoreReady || (mode !== "paper" && mode !== "assisted")) return { order: null, pipeline: pl, duplicate: false, stored: false };
  const state: OrderState = pl.destination === "paper" ? "APPROVED" : pl.destination === "approval" ? "AWAITING_APPROVAL" : "BLOCKED";
  let o = newOrder(s, mode, state, pl.destination === "paper" ? "paper" : "none", pl.blockReason ?? (state === "AWAITING_APPROVAL" ? "awaiting owner review" : "passed pre-trade checks"), now);
  const id = await insertOrder(sql, userId, o, pl, `user:${actor}`);
  if (id === null) return { order: null, pipeline: pl, duplicate: true, stored: false };
  if (pl.destination === "paper") {
    const inst = paperInstrument(s);
    if (!inst || !(await paperAvailable(sql))) {
      o = { ...o, state: "BLOCKED" };
      await setState(sql, id, o, inst ? "paper trading (migration 007) is not set up" : "only NSE cash equities are routed to the paper account", "oms");
    } else {
      o = { ...o, state: "SUBMITTED" };
      try {
        const p = await placeOrder(sql, userId, { instrument: inst, side: s.side, qty: s.qty, type: s.orderType, limit: s.limit, validSessions: 5 });
        await setState(sql, id, o, "sent to the paper account", "oms");
        o = applyBrokerEvent(o, { kind: "ack", brokerOrderId: `PAPER-${(p as { id?: number }).id ?? ""}` }, now);
        await setState(sql, id, o, `paper order ${(p as { id?: number }).id ?? ""} accepted`, "paper", { paperOrderId: (p as { id?: number }).id });
      } catch (e) {
        o = applyBrokerEvent(o, { kind: "reject", reason: (e as Error).message }, now);
        await setState(sql, id, o, `paper rejected: ${(e as Error).message}`, "paper");
      }
    }
  }
  return { order: (await listOrders(userId, 200)).find((x) => x.id === id) ?? null, pipeline: pl, duplicate: false, stored: true };
}

/** Owner authorisation of an assisted proposal: re-runs every check; with live execution disabled it is recorded and blocked. */
export async function authorise(userId: number, actor: number, orderId: number, now = new Date()): Promise<OrderView | null> {
  const sql = await db();
  const [r] = await sql<OrderRow[]>`SELECT * FROM xalgo_orders WHERE id = ${orderId} AND user_id = ${userId}`;
  if (!r || r.state !== "AWAITING_APPROVAL") throw new Error("Only an order awaiting approval can be authorised.");
  const st = await loadState(userId);
  const s: Signal = { id: r.signal_id, source: "assisted", strategy: r.strategy, instrument: r.instrument, assetClass: r.asset_class, side: r.side, qty: r.qty, orderType: r.order_type, limit: r.limit_price, stop: r.stop_loss, target: r.target, price: r.ref_price ?? r.limit_price, priceAt: r.ref_price_at ? r.ref_price_at.toISOString() : null, addsExposure: r.side === "BUY", validated: true, reason: "owner authorisation" };
  const ctx = await context(sql, userId, st, "assisted", s, true, now);
  const pl = pipeline(s, { ...ctx, existingIds: new Set() });
  await setState(sql, orderId, { state: "BLOCKED", filledQty: 0, avgFillPrice: null }, pl.blockReason ?? "Live execution is disabled: the authorised proposal is recorded and not sent.", `user:${actor}`);
  await audit(actor, "xalgo.order.authorised", { orderId, outcome: "blocked", reason: pl.blockReason });
  return (await listOrders(userId, 200)).find((x) => x.id === orderId) ?? null;
}

/** Step 8 for paper orders: take the paper account's state; never resubmit. */
export async function reconcilePaper(userId: number, actor: string, now = new Date()): Promise<{ checked: number; updated: number; notes: string[] }> {
  const sql = await db();
  if (!(await orderStoreReady(sql)) || !(await paperAvailable(sql))) return { checked: 0, updated: 0, notes: ["order store or paper trading not set up"] };
  const rows = await sql<(OrderRow & { p_status: string | null; p_price: number | null })[]>`SELECT o.*, p.status AS p_status, p.fill_price AS p_price FROM xalgo_orders o LEFT JOIN paper_orders p ON p.id = o.paper_order_id
      WHERE o.user_id = ${userId} AND o.paper_order_id IS NOT NULL AND o.state NOT IN ('FILLED', 'REJECTED', 'CANCELLED', 'EXPIRED', 'BLOCKED')`;
  let updated = 0; const notes: string[] = [];
  for (const r of rows) {
    const base = { ...newOrder({ id: r.signal_id, source: "", strategy: r.strategy, instrument: r.instrument, assetClass: r.asset_class, side: r.side, qty: r.qty, orderType: r.order_type, limit: r.limit_price, stop: r.stop_loss, target: r.target, price: null, priceAt: null, addsExposure: true, validated: true, reason: "" }, r.mode, r.state, r.broker, "", now), filledQty: r.filled_qty, avgFillPrice: r.avg_fill_price };
    let n: Order | null = null;
    if (r.p_status === null) { notes.push(`${r.client_order_id}: the paper order is missing — investigate; not resubmitted`); continue; }
    if (r.p_status === "FILLED" && r.p_price !== null) n = applyBrokerEvent(base, { kind: "fill", qty: r.qty - r.filled_qty, price: r.p_price }, now);
    else if (r.p_status === "CANCELLED") n = applyBrokerEvent(base, { kind: "cancelled" }, now);
    else if (r.p_status === "REJECTED") n = applyBrokerEvent(base, { kind: "reject", reason: "rejected by the paper engine" }, now);
    else if (r.p_status === "EXPIRED") n = { ...base, state: "EXPIRED" };
    if (n) { await setState(sql, Number(r.id), n, `reconciled with paper order ${r.paper_order_id}: ${r.p_status}`, actor); updated++; }
  }
  return { checked: rows.length, updated, notes };
}

/** Cancels open paper orders (an authorised workflow, separate from blocking new orders). Positions are not closed. */
export async function cancelPending(userId: number, actor: number): Promise<{ cancelled: number }> {
  const sql = await db();
  if (!(await orderStoreReady(sql))) return { cancelled: 0 };
  const rows = await sql<{ id: number; paper_order_id: number | null; state: OrderState }[]>`SELECT id, paper_order_id, state FROM xalgo_orders WHERE user_id = ${userId} AND state IN ('AWAITING_APPROVAL', 'ACKNOWLEDGED', 'SUBMITTED', 'PARTIALLY_FILLED')`;
  let n = 0;
  for (const r of rows) {
    if (r.state === "AWAITING_APPROVAL") { await setState(sql, Number(r.id), { state: "EXPIRED", filledQty: 0, avgFillPrice: null }, "withdrawn by the emergency workflow", `user:${actor}`); n++; continue; }
    if (r.paper_order_id !== null) { await cancelOrder(sql, userId, Number(r.paper_order_id)).catch(() => null); await setState(sql, Number(r.id), { state: "CANCEL_REQUESTED", filledQty: 0, avgFillPrice: null }, "cancel requested in the paper account", `user:${actor}`); n++; }
  }
  await audit(actor, "xalgo.control.cancel_pending", { cancelled: n });
  return { cancelled: n };
}

/** Evaluates one algorithm on its latest completed bars and sends any new signal through the pipeline. */
export async function runAlgorithm(userId: number, actor: number, algoId: string, now = new Date()): Promise<{ result: string; submit: SubmitResult | null }> {
  const st = await loadState(userId);
  const a = st.algorithms.find((x) => x.id === algoId);
  if (!a) throw new Error("Unknown algorithm.");
  const record = async (result: string) => { const s2 = await loadState(userId); s2.algorithms = s2.algorithms.map((x) => (x.id === a.id ? { ...x, lastRun: { at: now.toISOString(), result } } : x)); await saveState(userId, s2); };
  if (st.controls.algosPaused) { await record("paused by the emergency controls"); return { result: "Algorithms are paused.", submit: null }; }
  if (!a.enabled) return { result: "The algorithm is disabled.", submit: null };
  const spec = STRATEGY_BY_ID[a.strategy];
  const fb = await serverSources(userId, now).frameBars!(a.series, "1D");
  if (!fb.bars.length || !spec) { await record(fb.unavailable ?? "no bars"); return { result: `No bars: ${fb.unavailable ?? "none"}`, submit: null }; }
  const ev = evaluateStrategy(spec, fb.bars, { intraday: false, walkForward: false });
  if (ev.status !== "ok") { await record(ev.reason); return { result: ev.reason, submit: null }; }
  const next = ev.next as { action: string; side: "long" | "short"; signalTime: number; note: string } | null;
  if (!next || next.action !== "enter") { await record("no new entry signal"); return { result: "No new entry signal on the latest completed bar.", submit: null }; }
  const last = fb.bars.at(-1)!;
  const atr = Math.max(...fb.bars.slice(-14).map((b) => b.h - b.l));
  const side = next.side === "long" ? "BUY" : "SELL";
  const sig: Signal = {
    id: `algo:${a.id}:${next.signalTime}`, source: `algo:${a.id}`, strategy: a.strategy, instrument: a.series, assetClass: a.assetClass, side, qty: a.qty, orderType: "MARKET", limit: null,
    stop: side === "BUY" ? last.c - 2 * atr : last.c + 2 * atr, target: null, price: last.c, priceAt: new Date(last.t * 1000).toISOString(), addsExposure: true, validated: true,
    reason: `${spec.name} (${ev.version}): ${next.note}`,
  };
  if (a.mode === "research") { await record(`research signal: ${side}`); await audit(actor, "xalgo.algorithm.signal", { algo: a.id, signal: sig.id, mode: "research" }); return { result: `Research signal: ${side} ${a.series}. No order (research mode).`, submit: null }; }
  const submit = await submitSignal(userId, actor, sig, a.mode, now);
  await record(submit.pipeline.blockReason ?? `sent to ${submit.pipeline.destination}`);
  return { result: submit.pipeline.blockReason ?? `Order sent to ${submit.pipeline.destination}.`, submit };
}

export async function auditTrail(limit = 200): Promise<{ at: string; action: string; user: number | null; detail: unknown }[]> {
  const sql = await db();
  const rows = await sql<{ created_at: Date; action: string; user_id: number | null; detail: unknown }[]>`SELECT created_at, action, user_id, detail FROM audit_logs WHERE action LIKE 'xalgo.%' ORDER BY id DESC LIMIT ${limit}`.catch(() => []);
  return rows.map((r) => ({ at: r.created_at.toISOString(), action: r.action, user: r.user_id === null ? null : Number(r.user_id), detail: r.detail }));
}

export { TERMINAL };
