/**
 * XLiquidity Depth of Market (B.39). SYNTHETIC depth snapshots with hand-computed expectations — not market data.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { domLadder, snapshotFreshness, snapshotIndexAt } from "../lib/xchart-pro/liquidity/dom.ts";
import { depthTarget, toDepthSnapshot } from "../lib/xchart-pro/liquidity/broker-depth.ts";
import { parseRecording } from "../lib/xchart-pro/flow/import.ts";
import { RECORD_FORMAT, serialize, toLine } from "../lib/xchart-pro/microstructure/recorder.ts";
import type { DepthLevel, DepthSnapshot } from "../lib/xchart-pro/contracts/market-data.ts";
import type { Provenance } from "../lib/xchart-pro/contracts/provenance.ts";
import { COMPETITIVE_AUDIT } from "../lib/xchart-pro/competitive-audit.ts";
import { LAYOUT_PRESETS, QUICK_TOOLBAR, RIGHT_PANEL, TOP_MENUS, quickStatus } from "../lib/xchart-pro/workspace.ts";

const P = (t: number, instrument = "NSE_EQ:1"): Provenance => ({ provider: "Test", instrument, exchange: "NSE_EQ", exchangeTime: null, receiptTime: t, quality: "provider", freshness: "live", entitlement: "user-broker-session", nature: "observed", missing: [] });
const L = (xs: [number, number, number?][]): DepthLevel[] => xs.map(([price, qty, orders]) => (orders === undefined ? { price, qty } : { price, qty, orders }));
const snap = (t: number, bids: [number, number, number?][], asks: [number, number, number?][], instrument?: string): DepthSnapshot =>
  ({ p: P(t, instrument), bids: L(bids), asks: L(asks), levels: Math.max(bids.length, asks.length) });

const S1 = snap(100, [[99.9, 100, 2], [99.85, 50, 1], [99.8, 200, 4]], [[100, 80, 2], [100.05, 120, 3], [100.1, 60, 1]]);

test("ladder: price order, best levels, cumulative sizes, metrics", () => {
  const d = domLadder(S1);
  assert.deepEqual(d.rows.map((r) => r.price), [100.1, 100.05, 100, 99.9, 99.85, 99.8]);
  assert.equal(d.rows.find((r) => r.price === 99.9)!.best, "bid");
  assert.equal(d.rows.find((r) => r.price === 100)!.best, "ask");
  assert.deepEqual(d.rows.filter((r) => r.bid).map((r) => r.bid!.cum), [100, 150, 350]);
  assert.deepEqual(d.rows.filter((r) => r.ask).map((r) => r.ask!.cum).reverse(), [80, 200, 260]);
  assert.equal(d.maxQty, 200);
  assert.equal(d.maxCum, 350);
  assert.equal(d.metrics.spread, 0.1);
  assert.ok(Math.abs(d.metrics.mid! - 99.95) < 1e-9);
  // microprice = (99.9·80 + 100·100) / 180
  assert.ok(Math.abs(d.metrics.microprice! - (99.9 * 80 + 100 * 100) / 180) < 1e-9);
  // imbalance over 5 levels = (350 − 260) / 610
  assert.ok(Math.abs(d.metrics.imbalance! - 90 / 610) < 1e-12);
  assert.equal(d.metrics.basis, "resting-liquidity");
  assert.equal(d.changeBasis, null);
  assert.ok(d.rows.every((r) => (r.bid?.change ?? null) === null && (r.ask?.change ?? null) === null));
  assert.ok(d.check.ok);
});

test("derived changes: only inside both snapshots' visible ranges; out-of-range prices get null", () => {
  // Bids shift up one tick: 99.95 is new and above the previous best → unknown (null), not an "add".
  // 99.9 100→70 (−30); 99.85 50→50 (0); 99.8 was seen (200) and is now the deepest → 200→10 (−190).
  // Asks: 100 80→0 removed from view (not listed); 100.05 120→150 (+30); 100.1 60→60; 100.15 beyond prev deepest → null.
  const S2 = snap(103, [[99.95, 40], [99.9, 70], [99.85, 50], [99.8, 10]], [[100.05, 150], [100.1, 60], [100.15, 90]]);
  const d = domLadder(S2, S1);
  assert.equal(d.changeBasis, "derived-displayed-quantity");
  const ch = (p: number, side: "bid" | "ask") => d.rows.find((r) => r.price === p)![side]!.change;
  assert.equal(ch(99.95, "bid"), null);
  assert.equal(ch(99.9, "bid"), -30);
  assert.equal(ch(99.85, "bid"), 0);
  assert.equal(ch(99.8, "bid"), -190);
  assert.equal(ch(100.05, "ask"), 30);
  assert.equal(ch(100.1, "ask"), 0);
  assert.equal(ch(100.15, "ask"), null);
  // A previous snapshot of another instrument, or a later one, is ignored.
  assert.equal(domLadder(S2, snap(99, [[99.9, 1]], [[100, 1]], "NSE_EQ:2")).changeBasis, null);
  assert.equal(domLadder(S1, S2).changeBasis, null);
  // A price level present in the previous range with nothing at it counts from zero.
  const S3 = snap(106, [[99.9, 70], [99.875, 5], [99.85, 50]], [[100.05, 150]]);
  assert.equal(domLadder(S3, S2).rows.find((r) => r.price === 99.875)!.bid!.change, 5);
});

test("book checks, empty slots and freshness", () => {
  const crossed = domLadder(snap(1, [[100.1, 10]], [[100, 10]]));
  assert.ok(!crossed.check.ok && /crossed or locked/.test(crossed.check.problems.join()));
  const empty = domLadder(snap(1, [[99.9, 10], [0, 0]], [[100, 5], [0, 0]]));
  assert.deepEqual(empty.levels, { bids: 1, asks: 1 });
  assert.deepEqual(snapshotFreshness(100, 104, true), { ageS: 4, state: "fresh" });
  assert.deepEqual(snapshotFreshness(100, 130, true), { ageS: 30, state: "stale" });
  assert.equal(snapshotFreshness(100, 130, false).state, "closed");
  const xs = [snap(10, [], []), snap(20, [], []), snap(30, [], [])];
  assert.deepEqual([5, 10, 25, 30, 99].map((t) => snapshotIndexAt(xs, t)), [-1, 0, 1, 2, 2]);
});

test("broker depth → snapshot with provenance; which symbols can have a book", () => {
  const s = toDepthSnapshot({ bids: [{ price: 99.9, qty: 10, orders: 2 }, { price: 0, qty: 0 }], asks: [{ price: 100, qty: 5 }], source: "Dhan · 5 levels" }, "NSE:ABC", "NSE", 1_800_000_000);
  assert.deepEqual(s.bids, [{ price: 99.9, qty: 10, orders: 2 }]);
  assert.equal(s.levels, 1);
  assert.equal(s.p.exchangeTime, null);
  assert.deepEqual(s.p.missing, ["exchange time of the book"]);
  assert.equal(s.p.nature, "observed");
  assert.equal(s.p.entitlement, "user-broker-session");
  assert.deepEqual(depthTarget("NSE:reliance"), { exchange: "NSE", code: "RELIANCE" });
  assert.deepEqual(depthTarget("NFO:43210"), { exchange: "NFO", code: "43210" });
  assert.ok("unavailable" in depthTarget("NSEIDX:NIFTY 50"));
  assert.ok("unavailable" in depthTarget("DELTA:BTCUSD"));
  assert.ok("unavailable" in depthTarget("NFO:abc"));
});

test("recordings: depth lines are read as snapshots, quotes stay separate", () => {
  const header = { format: RECORD_FORMAT, owner: 0, provider: "Synthetic", entitlement: "user-broker-session", redistribution: "not-permitted", lttOffsetS: 0, startedAt: 100 };
  const lines = [JSON.stringify(header), serialize(toLine({ type: "depth", depth: S1 })), serialize(toLine({ type: "quote", quote: { p: P(101), ltp: 99.95 } }))];
  const r = parseRecording(lines.join("\n"));
  assert.ok(!("error" in r));
  const ds = r.depth.get("NSE_EQ:1")!;
  assert.equal(ds.length, 1);
  assert.deepEqual(ds[0].bids, S1.bids);
  assert.equal(ds[0].p.freshness, "historical");
  assert.equal(r.quotes.get("NSE_EQ:1")!.length, 1);
});

test("app wiring: DOM is active and read-only; streaming menu item planned; audit partial with a real path", () => {
  const it = QUICK_TOOLBAR.find((i) => i.id === "dom")!;
  assert.equal(quickStatus(it, new Set(), new Set(["dom"])).status, "active");
  assert.match(readFileSync("components/chart/chart-terminal.tsx", "utf8"), /new Set\(\[[^\]]*"dom"/);
  assert.equal(RIGHT_PANEL.find((x) => x.id === "dom")!.status, "active");
  assert.equal(LAYOUT_PRESETS.find((x) => x.id === "liquidity")!.status, "active");
  const menu = TOP_MENUS.find((m) => m.id === "liquidity")!;
  assert.equal(menu.status, "planned");
  const item = menu.items.find((i) => i.id === "dom")!;
  assert.ok(item.status === "planned" && /quick toolbar/.test(item.reason));
  const a = COMPETITIVE_AUDIT.find((e) => e.name === "Advanced DOM")!;
  assert.equal(a.status, "partial");
  assert.deepEqual(a.equivalent.uses.map((u) => u.action), ["dom"]);
  const panel = readFileSync("components/chart/pro/dom-panel.tsx", "utf8");
  const route = readFileSync("app/api/charts/depth/route.ts", "utf8");
  // Read-only: no order endpoints, no storage, no eval; the route checks the user and the rate limit.
  for (const src of [panel, route]) assert.ok(!/\/orders|placeOrder|localStorage|eval\(/i.test(src));
  assert.match(panel, /\/api\/charts\/depth\?symbol=/);
  assert.match(route, /userHandler/);
  assert.match(route, /rateLimit\("depth"/);
  assert.match(readFileSync("lib/xchart-pro/liquidity/dom.ts", "utf8"), /never executed volume/);
  // The streaming feed client stays unwired.
  assert.ok(!/feed-client/.test(panel + route));
});
