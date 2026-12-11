/**
 * Historical liquidity heatmap (B.40). SYNTHETIC depth snapshots with hand-computed expectations — not market data.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { autoBucket, cellQuantile, inferTick, liquidityHeatmap, type Heatmap } from "../lib/xchart-pro/liquidity/heatmap.ts";
import type { DepthSnapshot } from "../lib/xchart-pro/contracts/market-data.ts";
import type { Provenance } from "../lib/xchart-pro/contracts/provenance.ts";
import { QUICK_TOOLBAR, RIGHT_PANEL, TOP_MENUS, quickStatus } from "../lib/xchart-pro/workspace.ts";

const P = (t: number, instrument = "NSE_EQ:1"): Provenance => ({ provider: "Test", instrument, exchange: "NSE_EQ", exchangeTime: null, receiptTime: t, quality: "provider", freshness: "historical", entitlement: "user-broker-session", nature: "observed", missing: [] });
const snap = (t: number, bids: [number, number][], asks: [number, number][], instrument?: string): DepthSnapshot =>
  ({ p: P(t, instrument), bids: bids.map(([price, qty]) => ({ price, qty })), asks: asks.map(([price, qty]) => ({ price, qty })), levels: Math.max(bids.length, asks.length) });
const at = (h: Heatmap, g: "bid" | "ask", price: number, col: number) => h[g][h.prices.indexOf(price) * h.times.length + col];

const S1 = snap(0, [[99, 10], [97, 30]], [[101, 5], [102, 7]]);
const S2 = snap(5, [[99, 20], [98, 4]], [[101, 5]]);

test("time-weighted cells: observed range counts empty prices as 0, prices outside stay unknown", () => {
  // Tick 1, one 10 s bucket; S1 holds 0–5 s, S2 holds 5–10 s (median interval).
  const h = liquidityHeatmap([S1, S2], { bucketS: 10, tick: 1 });
  assert.deepEqual(h.times, [0]);
  assert.deepEqual(h.prices, [97, 98, 99, 100, 101, 102]);
  assert.equal(at(h, "bid", 99, 0), 15); // (10·5 + 20·5) / 10
  assert.equal(at(h, "bid", 98, 0), 2); // S1 observed 98 empty (0·5), S2 4·5 → 20 / 10
  assert.equal(at(h, "bid", 97, 0), 30); // only S1 observed 97 (S2's bids span 98–99)
  assert.equal(at(h, "ask", 101, 0), 5);
  assert.equal(at(h, "ask", 102, 0), 7); // S2's asks span 101 only
  assert.ok(Number.isNaN(at(h, "bid", 100, 0)) && Number.isNaN(at(h, "ask", 100, 0)), "the spread is never painted");
  assert.ok(Number.isNaN(at(h, "ask", 99, 0)), "no ask observed at a bid price");
  assert.deepEqual(h.coverage, [1]);
  assert.deepEqual(h.mid, [100]);
  assert.equal(h.maxQty, 30);
  assert.equal(h.basis, "resting-liquidity");
  // Two 5 s buckets: each column holds one snapshot only.
  const h2 = liquidityHeatmap([S1, S2], { bucketS: 5, tick: 1 });
  assert.equal(at(h2, "bid", 97, 0), 30);
  assert.ok(Number.isNaN(at(h2, "bid", 97, 1)));
  assert.equal(at(h2, "bid", 98, 0), 0);
  assert.equal(at(h2, "bid", 98, 1), 4);
});

test("gaps, holds and rejections", () => {
  const a = snap(0, [[99, 10]], [[101, 10]]), b = snap(10, [[99, 10]], [[101, 10]]);
  const h = liquidityHeatmap([a, b], { bucketS: 10, tick: 1, maxGapS: 3 });
  assert.equal(h.gaps, 1);
  assert.deepEqual(h.coverage.map((c) => +c.toFixed(2)), [0.3, 0.3]); // each snapshot holds 3 s
  assert.equal(liquidityHeatmap([a, b], { bucketS: 10, tick: 1, end: 20 }).coverage[1], 1);
  const r = liquidityHeatmap([b, a, snap(11, [[99, 1]], [[101, 1]], "NSE_EQ:2")], { bucketS: 10, tick: 1 });
  assert.deepEqual(r.rejected.map((x) => x.reason), ["out of time order", "another instrument"]);
  assert.equal(r.snapshots, 1);
  assert.throws(() => liquidityHeatmap([a], { bucketS: 0 }), /bucketS/);
  assert.throws(() => liquidityHeatmap([snap(0, [[99, 1]], [[101, 1]]), snap(100_000, [[99, 1]], [[101, 1]])], { bucketS: 1, maxGapS: 1e9 }), /columns/);
  assert.equal(liquidityHeatmap([], { bucketS: 5 }).times.length, 0);
});

test("causality: columns that end before a snapshot do not change when later snapshots are added", () => {
  const xs: DepthSnapshot[] = [];
  let seed = 3;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < 120; i++) {
    const mid = 100 + Math.round(Math.sin(i / 9) * 6) * 0.05;
    const lv = (d: 1 | -1) => Array.from({ length: 5 }, (_, k): [number, number] => [+(mid + d * (k + 1) * 0.05).toFixed(2), 1 + Math.floor(rnd() * 500)]);
    xs.push(snap(i * 3 + (rnd() < 0.1 ? 1 : 0), lv(-1), lv(1)));
  }
  const full = liquidityHeatmap(xs, { bucketS: 15, tick: 0.05 });
  for (const k of [20, 55, 90]) {
    const part = liquidityHeatmap(xs.slice(0, k), { bucketS: 15, tick: 0.05 });
    const cut = xs[k - 1].p.receiptTime;
    for (let c = 0; c < part.times.length && part.times[c] + 15 <= cut; c++) {
      const fc = full.times.indexOf(part.times[c]);
      assert.equal(part.coverage[c], full.coverage[fc]);
      for (let r = 0; r < part.prices.length; r++) {
        const fr = full.prices.indexOf(part.prices[r]);
        const pv = part.bid[r * part.times.length + c], fv = full.bid[fr * full.times.length + fc];
        assert.ok(Number.isNaN(pv) ? Number.isNaN(fv) : Math.abs(pv - fv) < 1e-9, `k=${k} col ${c} price ${part.prices[r]}`);
      }
    }
  }
});

test("tick inference, row coarsening, colour scale and bucket choice", () => {
  assert.equal(inferTick([S1, S2]), 1);
  assert.equal(inferTick([snap(0, [[100, 1], [99.95, 1]], [[100.05, 1]])]), 0.05);
  const wide = liquidityHeatmap([snap(0, [[1000, 1], [1, 1]], [[2000, 1], [4000, 1]])], { bucketS: 5, tick: 1 });
  assert.ok(wide.rowTicks > 1 && wide.prices.length <= 1500);
  const h = liquidityHeatmap([S1, S2], { bucketS: 10, tick: 1 });
  assert.equal(cellQuantile(h, 0.99), 30);
  assert.equal(cellQuantile(h, 0.5), 7); // positive cells 2,5,7,15,30 → nearest rank 3
  assert.equal(autoBucket(600), 1);
  assert.equal(autoBucket(22_500), 60);
});

test("app wiring: Liquidity opens the heatmap; server history item planned; session capture is in memory only", () => {
  const it = QUICK_TOOLBAR.find((i) => i.id === "liquidity")!;
  assert.equal(quickStatus(it, new Set(), new Set(["liquidity"])).status, "active");
  assert.match(readFileSync("components/chart/chart-terminal.tsx", "utf8"), /new Set\(\[[^\]]*"liquidity"/);
  assert.equal(RIGHT_PANEL.find((x) => x.id === "liquidity")!.status, "active");
  const item = TOP_MENUS.find((m) => m.id === "liquidity")!.items.find((i) => i.id === "heatmap")!;
  assert.ok(item.status === "planned" && /migration/.test(item.reason) && /quick toolbar/.test(item.reason));
  const view = readFileSync("components/chart/pro/heatmap-view.tsx", "utf8");
  const panel = readFileSync("components/chart/pro/dom-panel.tsx", "utf8");
  assert.match(view, /liquidityHeatmap\(/);
  assert.match(panel, /SESSION_CAP/);
  assert.match(panel, /redistribution: "not-permitted"/);
  for (const src of [view, panel]) assert.ok(!/localStorage|indexedDB|eval\(|\/orders|placeOrder/i.test(src));
  assert.ok(!/fetch\(/.test(view), "the heatmap makes no requests");
  assert.match(readFileSync("lib/xchart-pro/liquidity/heatmap.ts", "utf8"), /never executed volume/);
});
