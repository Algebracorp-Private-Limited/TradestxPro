/**
 * XFlow delta and CVD (B.35). SYNTHETIC trades with hand-computed expectations.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { deltaSeries } from "../lib/xchart-pro/flow/delta.ts";
import { footprintFromIntervals, footprintFromTrades } from "../lib/xchart-pro/flow/footprint.ts";
import { inferFlowFromSnapshots } from "../lib/xchart-pro/microstructure/trades.ts";
import type { Provenance } from "../lib/xchart-pro/contracts/provenance.ts";
import type { QuoteEvent, TradeEvent, TradeSide } from "../lib/xchart-pro/contracts/market-data.ts";
import { LAYOUT_PRESETS, QUICK_TOOLBAR, TOP_MENUS, quickStatus } from "../lib/xchart-pro/workspace.ts";

const OPEN = Date.UTC(2026, 11, 9, 3, 45) / 1000; // Wed 09:15 IST
const P = (t: number): Provenance => ({ provider: "Test", instrument: "NSE_FNO:1", exchange: "NSE_FNO", exchangeTime: t, receiptTime: t, quality: "provider", freshness: "historical", entitlement: "licensed", nature: "observed", missing: [] });
let n = 0;
const T = (t: number, price: number, qty: number, side: TradeSide): TradeEvent => ({ p: P(t), price, qty, tradeId: `x${++n}`, side, sideMethod: side === "unknown" ? "none" : "exchange-flag" });
const fp = (trades: TradeEvent[]) => footprintFromTrades(trades, { timeframeS: 60, tick: 0.05 }, Infinity);

test("delta, delta %, unknown share and CVD candles (hand-computed)", () => {
  const trades = [
    // Bar 1 (09:15): +10, −30, +5, unknown 5 → delta −15; running 10, −20, −15 → min −20, max 10.
    T(OPEN + 1, 100, 10, "buy-aggressor"), T(OPEN + 2, 99.95, 30, "sell-aggressor"), T(OPEN + 3, 100, 5, "buy-aggressor"), T(OPEN + 4, 100, 5, "unknown"),
    // Bar 2 (09:16): +20, −4 → delta +16; running 20, 16.
    T(OPEN + 61, 100.05, 20, "buy-aggressor"), T(OPEN + 62, 100.1, 4, "sell-aggressor"),
  ];
  const s = deltaSeries(fp(trades));
  assert.equal(s.basis, "classified-trades");
  const [a, b] = s.bars;
  assert.deepEqual([a.buy, a.sell, a.unknown, a.delta], [15, 30, 5, -15]);
  assert.ok(Math.abs(a.deltaPct! - -15 / 45) < 1e-12);
  assert.equal(a.unknownShare, 0.1);
  assert.deepEqual([a.cvdOpen, a.cvdHigh, a.cvdLow, a.cvdClose], [0, 10, -20, -15]);
  assert.deepEqual([b.cvdOpen, b.cvdHigh, b.cvdLow, b.cvdClose], [-15, 5, -15, 1]);
  assert.ok(Math.abs(s.coverage - 69 / 74) < 1e-12, "known-side share of all volume");
  assert.equal(a.session, "2026-12-09");
});

test("CVD resets at each IST session with reset=session, continues with reset=none", () => {
  const day2 = OPEN + 86_400;
  const trades = [T(OPEN + 1, 100, 10, "buy-aggressor"), T(OPEN + 61, 100, 5, "buy-aggressor"), T(day2 + 1, 101, 3, "sell-aggressor"), T(day2 + 61, 101, 2, "buy-aggressor")];
  const sess = deltaSeries(fp(trades), { reset: "session" });
  assert.deepEqual(sess.bars.map((b) => [b.session, b.cvdOpen, b.cvdClose]), [["2026-12-09", 0, 10], ["2026-12-09", 10, 15], ["2026-12-10", 0, -3], ["2026-12-10", -3, -1]]);
  const cont = deltaSeries(fp(trades), { reset: "none" });
  assert.deepEqual(cont.bars.map((b) => b.cvdClose), [10, 15, 12, 14]);
  // Sessions follow the IST date: 09:15 and 23:57 IST on the same day are one session.
  const late = deltaSeries(fp([T(OPEN + 1, 100, 1, "buy-aggressor"), T(OPEN + 14.7 * 3600, 100, 1, "buy-aggressor")]));
  assert.deepEqual(late.bars.map((b) => b.session), ["2026-12-09", "2026-12-09"]);
  assert.deepEqual(late.bars.map((b) => b.cvdClose), [1, 2]);
  assert.throws(() => deltaSeries(fp(trades), { divergencePct: 2 }), /divergencePct/);
});

test("divergences: bar divergence above the threshold, CVD divergence at new closing highs and lows", () => {
  const trades = [
    // Bar 1: closes up (100 → 100.1) with delta +10. Sets the closing high (100.1, CVD 10) and low.
    T(OPEN + 1, 100, 5, "buy-aggressor"), T(OPEN + 2, 100.1, 5, "buy-aggressor"),
    // Bar 2: opens 100.1, closes up at 100.3 with net selling 2 buy / 12 sell → delta −10, deltaPct −10/14.
    // New closing high 100.3 with CVD 0 < 10 → bearish cvd-high; bar divergence bearish.
    T(OPEN + 61, 100.1, 2, "buy-aggressor"), T(OPEN + 62, 100.3, 12, "sell-aggressor"),
    // Bar 3: closes down to 99.8 with delta +6 (6 buy) → bullish bar divergence; new low 99.8 with CVD 6 > 10? no:
    // previous closing low is 100.1 at CVD 10 → 6 < 10 → no cvd-low divergence.
    T(OPEN + 121, 100.2, 3, "buy-aggressor"), T(OPEN + 122, 99.8, 3, "buy-aggressor"),
    // Bar 4: new closing low 99.7 with CVD 6 + 1 = 7 > 6 (CVD at the previous closing low) → bullish cvd-low.
    T(OPEN + 181, 99.7, 1, "buy-aggressor"),
  ];
  const s = deltaSeries(fp(trades), { divergencePct: 0.2 });
  const d = s.bars.map((b) => b.divergences.map((x) => `${x.kind}:${x.side}`).join("|"));
  assert.deepEqual(d, ["", "bar:bearish|cvd-high:bearish", "bar:bullish", "cvd-low:bullish"]);
  // A 90 % threshold drops bar 2 (|−10/14| ≈ 71 %) but keeps bar 3 (100 %); CVD divergences have no threshold.
  const strict = deltaSeries(fp(trades), { divergencePct: 0.9 });
  assert.deepEqual(strict.bars.map((b) => b.divergences.map((x) => x.kind).join("|")), ["", "cvd-high", "bar", "cvd-low"]);
});

test("causal: earlier bars are identical whatever comes later", () => {
  const all = Array.from({ length: 300 }, (_, i) => T(OPEN + i * 7, Math.round((100 + Math.sin(i / 9) * 2) * 20) / 20, 1 + (i % 4), i % 3 ? "buy-aggressor" : "sell-aggressor"));
  const full = deltaSeries(fp(all)).bars;
  for (const k of [50, 140, 299]) {
    const part = deltaSeries(footprintFromTrades(all.slice(0, k), { timeframeS: 60, tick: 0.05 })).bars.filter((b) => b.final);
    assert.deepEqual(part, full.slice(0, part.length), `prefix ${k}`);
  }
});

test("approximate input stays labelled; empty input is empty", () => {
  const q = (dt: number, ltp: number, v: number): QuoteEvent => ({ p: P(OPEN + dt), ltp, cumVolume: v });
  const f = footprintFromIntervals(inferFlowFromSnapshots([q(0, 100, 10), q(5, 100.05, 40), q(9, 100, 45)]).intervals, { timeframeS: 60, tick: 0.05 });
  const s = deltaSeries(f);
  assert.equal(s.basis, "snapshot-approximation");
  assert.match(s.label, /^Approximate delta/);
  assert.equal(s.bars[0].delta, 30 - 5);
  const e = deltaSeries(footprintFromTrades([], { timeframeS: 60, tick: 0.05 }));
  assert.deepEqual([e.bars.length, e.coverage], [0, 0]);
});

test("workspace: Delta and Cumulative Delta quick items open the file-fed panel; menu items stay planned", () => {
  for (const id of ["delta", "cvd"]) {
    const it = QUICK_TOOLBAR.find((i) => i.id === id)!;
    assert.equal(quickStatus(it, new Set(), new Set([id])).status, "active");
  }
  const src = readFileSync("lib/xchart-pro/rail-tools.ts", "utf8"); // the overlay list the terminal imports
  assert.match(src, /new Set\(\[[^\]]*"delta"[^\]]*"cvd"/, "delta and cvd are registered overlays in the terminal");
  const item = TOP_MENUS.find((m) => m.id === "order-flow")!.items.find((i) => i.id === "delta-cvd")!;
  assert.ok(item.status === "planned" && /quick toolbar/.test(item.reason));
  assert.equal(LAYOUT_PRESETS.find((p) => p.id === "order-flow")!.status, "planned");
  const panel = readFileSync("components/chart/pro/footprint-panel.tsx", "utf8");
  assert.ok(!/\bfetch\(|localStorage|eval\(/.test(panel));
  assert.match(panel, /deltaSeries\(/);
});
