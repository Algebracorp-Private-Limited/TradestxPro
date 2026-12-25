import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import {
  applyBrokerEvent, applyControl, clientOrderId, CONTROL_ACTIONS, DEFAULT_CONFIG, DEFAULT_CONTROLS, modeAvailable, newOrder, pipeline, reconcile, sanitizeConfig, SECTIONS, transition,
  type Context, type Order, type Signal,
} from "../lib/xalgo/core.ts";
import { BROKERS, capabilities, liveAdapter, LiveExecutionDisabled, SimBroker, submitToAdapter } from "../lib/xalgo/broker.ts";
import { MIGRATIONS } from "../lib/migrations/index.ts";
import { makeUser, noDbReason, scratchDb } from "./helpers/test-db.ts";

const NOW = new Date("2026-12-18T05:00:00Z"); // 10:30 IST
const sig = (o: Partial<Signal> = {}): Signal => ({ id: "s1", source: "manual", strategy: "ema-cross", instrument: "NSE:RELIANCE", assetClass: "equity", side: "BUY", qty: 10, orderType: "MARKET", limit: null, stop: 1450, target: null, price: 1500, priceAt: new Date(NOW.getTime() - 30_000).toISOString(), addsExposure: true, validated: true, reason: "test", ...o });
const cfg = sanitizeConfig({ ...DEFAULT_CONFIG, instruments: ["NSE:RELIANCE"], strategies: ["ema-cross"] });
const ctx = (o: Partial<Context> = {}): Context => ({ config: cfg, controls: DEFAULT_CONTROLS, mode: "paper", now: NOW, istTime: "10:30", existingIds: new Set(), ordersLastMinute: 0, openPositions: 0, realisedToday: 0, realisedWeek: 0, capitalInUse: 0, correlatedExposure: 0, marginAvailable: null, strategyApproved: true, riskVerdict: "pass", riskReasons: [], ownerAuthorised: false, orderStoreReady: true, ...o });

test("modes: research, paper and assisted only; private autonomous and public always disabled", () => {
  assert.equal(modeAvailable("paper").ok, true);
  assert.equal(modeAvailable("private_autonomous").ok, false);
  assert.equal(modeAvailable("public").ok, false);
  const p = pipeline(sig(), ctx({ mode: "private_autonomous", marginAvailable: 1e9 }));
  assert.equal(p.allowed, false);
  assert.match(p.blockReason!, /Step 4/);
  assert.equal(pipeline(sig(), ctx({ mode: "public" })).allowed, false);
  assert.equal(SECTIONS.length, 17);
});

test("pipeline: a clean signal goes to paper; every failed rule blocks with a recorded reason", () => {
  const ok = pipeline(sig(), ctx());
  assert.equal(ok.allowed, true); assert.equal(ok.destination, "paper"); assert.equal(ok.steps.length, 5);
  const cases: [Partial<Signal>, Partial<Context>, RegExp][] = [
    [{ validated: false }, {}, /Step 1/],
    [{ instrument: "NSE:TCS" }, {}, /Step 2.*allowlist/],
    [{}, { strategyApproved: false }, /Step 2.*not approved/],
    [{ qty: 1000 }, {}, /Step 3.*quantity/],
    [{ stop: null }, {}, /Step 3.*stop-loss/],
    [{ priceAt: new Date(NOW.getTime() - 3_600_000).toISOString() }, {}, /Step 3.*data_fresh/],
    [{}, { realisedToday: -6000 }, /Step 3.*daily_loss/],
    [{}, { openPositions: 3 }, /Step 3.*open_positions/],
    [{}, { istTime: "15:25" }, /Step 3.*trading_hours/],
    [{}, { ordersLastMinute: 5 }, /Step 3.*rate_limit/],
    [{}, { riskVerdict: "block", riskReasons: ["XRisk: sector cap"] }, /Step 3.*sector cap/],
    [{}, { controls: { ...DEFAULT_CONTROLS, newOrdersBlocked: true } }, /Step 4.*blocked by the emergency/],
    [{}, { controls: { ...DEFAULT_CONTROLS, exposureBlocked: true } }, /Step 4.*exposure/],
    [{}, { mode: "research" }, /Step 4.*Research mode/],
    [{}, { orderStoreReady: false }, /Step 4.*migration 018/],
  ];
  for (const [s, c, re] of cases) { const p = pipeline(sig(s), ctx(c)); assert.equal(p.allowed, false, String(re)); assert.match(p.blockReason!, re); assert.equal(p.destination, "none"); }
  // A reducing order passes while exposure is blocked.
  assert.equal(pipeline(sig({ side: "SELL", addsExposure: false }), ctx({ controls: { ...DEFAULT_CONTROLS, exposureBlocked: true } })).allowed, true);
});

test("assisted mode: proposals wait for the owner; an authorised proposal is still blocked (live disabled)", () => {
  assert.equal(pipeline(sig(), ctx({ mode: "assisted" })).destination, "approval");
  const auth = pipeline(sig(), ctx({ mode: "assisted", ownerAuthorised: true }));
  assert.equal(auth.allowed, false); assert.equal(auth.destination, "none"); assert.match(auth.blockReason!, /live execution is disabled/);
});

test("idempotency: the same signal yields the same client order id, and a repeat is blocked as a duplicate", () => {
  const a = clientOrderId(sig(), "paper"), b = clientOrderId(sig(), "paper");
  assert.equal(a, b); assert.notEqual(a, clientOrderId(sig({ id: "s2" }), "paper")); assert.notEqual(a, clientOrderId(sig(), "assisted"));
  const p = pipeline(sig(), ctx({ existingIds: new Set([a]) }));
  assert.equal(p.allowed, false); assert.match(p.blockReason!, /Duplicate/);
});

test("order state machine: partial fills accumulate, overfills and illegal transitions are refused", () => {
  let o: Order = newOrder(sig(), "paper", "APPROVED", "simulation", "ok", NOW);
  o = transition(o, "SUBMITTED", "sent", NOW);
  o = applyBrokerEvent(o, { kind: "ack", brokerOrderId: "B1" }, NOW);
  o = applyBrokerEvent(o, { kind: "fill", qty: 4, price: 100 }, NOW);
  assert.equal(o.state, "PARTIALLY_FILLED"); assert.equal(o.filledQty, 4);
  o = applyBrokerEvent(o, { kind: "fill", qty: 6, price: 110 }, NOW);
  assert.equal(o.state, "FILLED"); assert.equal(o.avgFillPrice, 106);
  assert.throws(() => applyBrokerEvent(o, { kind: "fill", qty: 1, price: 1 }, NOW), /illegal|exceeds/);
  assert.throws(() => transition(newOrder(sig(), "paper", "BLOCKED", "none", "x", NOW), "SUBMITTED", "", NOW), /illegal/);
  const rej = applyBrokerEvent(transition(newOrder(sig(), "paper", "APPROVED", "sim", "", NOW), "SUBMITTED", "", NOW), { kind: "reject", reason: "RMS" }, NOW);
  assert.equal(rej.state, "REJECTED");
});

test("simulated broker: timeout → UNKNOWN → reconcile takes the broker's state; never resubmits", async () => {
  const broker = new SimBroker((o) => (o.id === "t" ? { timeout: true } : o.id === "p" ? { ack: true, fills: [{ qty: 3, price: 100 }] } : o.id === "r" ? { reject: "insufficient funds" } : { ack: true }));
  const place = async (id: string) => { const o = transition(newOrder(sig({ id }), "paper", "APPROVED", "simulation", "", NOW), "SUBMITTED", "", NOW); const r = await broker.place(o); return "timeout" in r ? applyBrokerEvent(o, { kind: "timeout" }, NOW) : "error" in r ? applyBrokerEvent(o, { kind: "reject", reason: String(r.error) }, NOW) : applyBrokerEvent(o, { kind: "ack", brokerOrderId: r.brokerOrderId }, NOW); };
  const t = await place("t"), p = await place("p"), r = await place("r");
  assert.equal(t.state, "UNKNOWN"); assert.equal(r.state, "REJECTED");
  broker.fillAtBroker(t.clientOrderId, 10, 101);
  const acts = reconcile([t, p, r], await broker.book());
  assert.deepEqual(acts.find((a) => a.clientOrderId === t.clientOrderId)!.to, "FILLED");
  assert.equal(acts.find((a) => a.clientOrderId === p.clientOrderId)!.to, "PARTIALLY_FILLED");
  assert.ok(!acts.some((a) => a.clientOrderId === r.clientOrderId), "terminal orders are not reconciled");
  // An unknown order the broker has no record of is never resubmitted: it is left for investigation.
  broker.forget(t.clientOrderId);
  const again = reconcile([t], await broker.book());
  assert.equal(again[0].action, "investigate"); assert.match(again[0].note, /Do NOT resubmit/);
  assert.ok(!("resubmit" in broker), "the simulated broker has no resubmit path");
});

test("live adapters refuse to place, modify or cancel; capability table never offers live trading", async () => {
  for (const b of BROKERS) {
    const cap = capabilities(b);
    assert.equal(cap.place, "disabled"); assert.equal(cap.modify, "disabled"); assert.equal(cap.cancel, "disabled");
    await assert.rejects(liveAdapter(b).place(newOrder(sig(), "paper", "APPROVED", b, "", NOW)), LiveExecutionDisabled);
    await assert.rejects(liveAdapter(b).cancel("x"), LiveExecutionDisabled);
  }
  assert.equal(capabilities("dhan").positions, "read-only implemented");
});

test("emergency controls: stop actions are safe, releases are not; stopping never cancels or closes", () => {
  let c = applyControl(DEFAULT_CONTROLS, "stop_all", "user:1", "test", NOW);
  assert.deepEqual([c.algosPaused, c.newOrdersBlocked, c.exposureBlocked, c.liveDisabled], [true, true, true, true]);
  c = applyControl(c, "allow_new_orders", "user:1", "", NOW);
  assert.equal(c.newOrdersBlocked, false); assert.equal(c.algosPaused, true);
  for (const [k, a] of Object.entries(CONTROL_ACTIONS)) assert.equal(a.safe, !/^(resume|allow)/.test(k), k);
  assert.ok(!Object.keys(CONTROL_ACTIONS).some((k) => /cancel|close/.test(k)), "cancel/close are separate workflows");
  // liveDisabled cannot be turned off by any action or by stored state.
  for (const k of Object.keys(CONTROL_ACTIONS) as (keyof typeof CONTROL_ACTIONS)[]) assert.equal(applyControl({ ...DEFAULT_CONTROLS, liveDisabled: false as never }, k, "x", "", NOW).liveDisabled, true);
});

test("risk configuration is sanitised: unknown asset classes, bad ranges and malformed lists are dropped", () => {
  const c = sanitizeConfig({ assetClasses: ["equity", "spaceships"], instruments: ["nse:tcs", "<script>"], maxQty: -5, maxLeverage: 500, tradingHours: { start: "25:00", end: "15:00" }, strategies: ["EMA-CROSS"], allocations: { "ema-cross": 1000, "BAD KEY": 5 } });
  assert.deepEqual(c.assetClasses, ["equity"]); assert.deepEqual(c.instruments, ["NSE:TCS"]); assert.deepEqual(c.strategies, ["ema-cross"]);
  assert.equal(c.maxQty, DEFAULT_CONFIG.maxQty); assert.equal(c.maxLeverage, DEFAULT_CONFIG.maxLeverage);
  assert.equal(c.tradingHours.start, DEFAULT_CONFIG.tradingHours.start); assert.equal(c.tradingHours.end, "15:00");
  assert.deepEqual(c.allocations, { "ema-cross": 1000 });
  assert.deepEqual(sanitizeConfig(null).instruments, [], "nothing is approved by default");
});

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => { const p = join(dir, f); return statSync(p).isDirectory() ? files(p) : [p]; });
}
test("security: XAlgo never reaches a broker order endpoint; the AI and XScript have no route to execution credentials", () => {
  const src = [...files("lib/xalgo"), ...files("app/api/agent/xalgo")].map((f) => [f, readFileSync(f, "utf8")] as const);
  for (const [f, s] of src) {
    assert.ok(!/method:\s*["'](POST|PUT|DELETE|PATCH)["']/.test(s) || f.endsWith("route.ts") === false || !/api\.dhan\.co/.test(s), f);
    assert.ok(!/\/v2\/orders\/|\/orders\/slicing|\/super\/orders|placeOrder\(\s*session|kite\.trade|\/orders\/regular/i.test(s.replace(/DHAN_READ_ONLY[^;]+;/, "")), `${f} must not reference broker order placement`);
  }
  const ro = readFileSync("lib/xalgo/dhan-readonly.ts", "utf8");
  assert.match(ro, /method: "GET"/); assert.ok(!/method: "(POST|PUT|DELETE)"/.test(ro));
  for (const dir of ["lib/xscript", "lib/intelligence/xi"]) {
    for (const f of (() => { try { return files(dir); } catch { return []; } })()) {
      const s = readFileSync(f, "utf8");
      assert.ok(!/brokers\/(store|vault)|brokerSession|xalgo\/(server|broker|dhan)/.test(s), `${f} must not import broker credentials or XAlgo execution`);
    }
  }
});

test("out-of-band emergency endpoint: bearer secret, constant-time, stop only", () => {
  const s = readFileSync("app/api/emergency/xalgo/route.ts", "utf8");
  assert.match(s, /XALGO_EMERGENCY_SECRET/); assert.match(s, /timingSafeEqual/); assert.match(s, /secret\.length < 24/);
  assert.match(s, /"stop_all"/);
  assert.ok(!/resume_algorithms|allow_new_orders|allow_exposure|cancelPending/.test(s), "the endpoint can only stop activity");
});

test("broker disconnection: the order becomes UNKNOWN after one attempt and is never retried", async () => {
  const b = new SimBroker(() => ({ disconnected: true }));
  const o = await submitToAdapter(b, newOrder(sig(), "paper", "APPROVED", "simulation", "", NOW), NOW);
  assert.equal(o.state, "UNKNOWN"); assert.match(o.events.at(-1)!.note, /connectivity failure.*reconcile before any retry/);
  assert.equal(b.calls, 1);
  const r = reconcile([o], await b.book());
  assert.equal(r[0].action, "investigate", "nothing in the broker book: investigate, do not resubmit");
  const live = await submitToAdapter(liveAdapter("dhan"), newOrder(sig(), "paper", "APPROVED", "dhan", "", NOW), NOW);
  assert.equal(live.state, "REJECTED"); assert.match(live.events.at(-1)!.note, /Live order placement is disabled/);
});

test("worker restart: orders reloaded from the store resume by reconciliation, not by resubmission", async () => {
  const b = new SimBroker((x) => (x.id === "late" ? { timeout: true } : { ack: true, fills: [{ qty: 4, price: 99 }] }));
  const before = [await submitToAdapter(b, newOrder(sig({ id: "late" }), "paper", "APPROVED", "simulation", "", NOW), NOW), await submitToAdapter(b, newOrder(sig({ id: "part" }), "paper", "APPROVED", "simulation", "", NOW), NOW)];
  const reloaded: Order[] = JSON.parse(JSON.stringify(before)); // what a restarted worker reads back
  b.fillAtBroker(reloaded[0].clientOrderId, 10, 100);
  const calls = b.calls;
  const acts = reconcile(reloaded, await b.book());
  assert.deepEqual(acts.map((a) => a.to), ["FILLED", "PARTIALLY_FILLED"]);
  assert.equal(b.calls, calls, "reconciliation never places an order");
});

const db = { skip: noDbReason };
test("migration 018: unique client order id, live orders impossible, append-only events", db, async () => {
  assert.ok(MIGRATIONS.some((m) => m.id === "018-xalgo-orders"));
  const { sql } = await scratchDb("xalgo");
  try {
    const uid = await makeUser(sql, "xalgo@example.test");
    const ins = (cid: string, live = false) => sql`INSERT INTO xalgo_orders (user_id, client_order_id, signal_id, mode, live, strategy, instrument, asset_class, side, qty, order_type, state, broker, pipeline)
      VALUES (${uid}, ${cid}, 's', 'paper', ${live}, 'ema-cross', 'NSE:RELIANCE', 'equity', 'BUY', 10, 'MARKET', 'APPROVED', 'paper', '{}'::jsonb) ON CONFLICT (user_id, client_order_id) DO NOTHING RETURNING id`;
    const [a] = await ins("XA-PAP-1");
    assert.ok(a);
    assert.equal((await ins("XA-PAP-1")).length, 0, "duplicate client order id is ignored");
    await assert.rejects(ins("XA-PAP-2", true), /check/i);
    await assert.rejects(sql`INSERT INTO xalgo_orders (user_id, client_order_id, signal_id, mode, strategy, instrument, asset_class, side, qty, order_type, state, broker, pipeline) VALUES (${uid}, 'x', 's', 'live', 's', 'i', 'equity', 'BUY', 1, 'MARKET', 'APPROVED', 'b', '{}'::jsonb)`, /check/i);
    await assert.rejects(sql`UPDATE xalgo_orders SET filled_qty = 11 WHERE id = ${a.id}`, /check/i, "overfill refused");
    await sql`INSERT INTO xalgo_order_events (order_id, state, note, actor) VALUES (${a.id}, 'APPROVED', 'x', 'test')`;
    await assert.rejects(sql`UPDATE xalgo_order_events SET note = 'y'`, /append-only/);
    await assert.rejects(sql`DELETE FROM xalgo_order_events`, /append-only/);
    await sql`DELETE FROM users WHERE id = ${uid}`; // cascade is allowed
    assert.equal((await sql`SELECT 1 FROM xalgo_order_events`).length, 0);
  } finally { await sql.end(); }
});
