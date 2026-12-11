import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { DepthSnapshot, QuoteEvent } from "../lib/xchart-pro/contracts/market-data.ts";
import { analyzeOrderBook } from "../lib/xchart-pro/liquidity/orderbook.ts";
import { stopRunSweeps } from "../lib/xchart-pro/liquidity/sweeps.ts";
import { PATTERN_CATEGORIES, TOP_MENUS, WORKSPACE_ACTIONS } from "../lib/xchart-pro/workspace.ts";

const P = (t: number, inst = "NSE_EQ:X") => ({ provider: "test", instrument: inst, exchange: "NSE_EQ", exchangeTime: null, receiptTime: t, quality: "provider" as const, freshness: "historical" as const, entitlement: "user-file" as const, nature: "observed" as const, missing: [] });
const D = (t: number, bids: [number, number][], asks: [number, number][], levels = 5, inst?: string): DepthSnapshot => ({ p: P(t, inst), bids: bids.map(([price, qty]) => ({ price, qty })), asks: asks.map(([price, qty]) => ({ price, qty })), levels });
const Q = (t: number, ltp: number, cumVolume: number): QuoteEvent => ({ p: P(t), ltp, cumVolume });
type L = [number, number][];
const book = (b: number, bq: number, a: number, aq: number): [L, L] => [[[b, bq], [b - 0.05, 100], [b - 0.1, 100], [b - 0.15, 100], [b - 0.2, 100]], [[a, aq], [a + 0.05, 100], [a + 0.1, 100], [a + 0.15, 100], [a + 0.2, 100]]];

test("touch changes are classified against trading seen in the same interval (hand-built)", () => {
  const s = [
    D(0, ...book(100, 500, 100.05, 400)),
    D(3, ...book(100, 300, 100.05, 600)), // bid reduced, ask added
    D(6, ...book(99.95, 200, 100.05, 600)), // bid 100 cleared (best moved down)
    D(9, ...book(100, 50, 100.05, 600)), // bid improved
  ];
  const noQ = analyzeOrderBook(s);
  assert.equal(noQ.tradeBasis, "none");
  assert.deepEqual(noQ.touch.map((e) => `${e.side}:${e.kind}`), ["bid:reduced", "ask:added", "bid:cleared", "bid:improved"]);
  // Quotes: a trade at 100 seen between 0 and 3; between 3 and 6 volume traded but only at 100.05.
  const q = [Q(0, 100, 1000), Q(2, 100, 1200), Q(5, 100.05, 1300), Q(8, 100.05, 1300)];
  const withQ = analyzeOrderBook(s, q);
  assert.equal(withQ.tradeBasis, "quote-snapshots");
  const bid = withQ.touch.filter((e) => e.side === "bid");
  assert.deepEqual(bid.map((e) => e.kind), ["reduced-with-trading", "cleared-without-trading", "improved"]);
  assert.equal(bid[0].intervalVolume, 200);
  assert.equal(bid[1].intervalVolume, 100);
  assert.equal(bid[0].before, 500); assert.equal(bid[0].after, 300);
  // Nothing is compared across a gap; out-of-order and other-instrument snapshots are rejected.
  const g = analyzeOrderBook([s[0], D(60, ...book(100, 100, 100.05, 400)), D(59, ...book(100, 1, 100.05, 1)), D(61, ...book(100, 1, 100.05, 1), 5, "NSE_EQ:Y")]);
  assert.equal(g.gaps, 1);
  assert.equal(g.touch.length, 0);
  assert.deepEqual(g.rejected.map((r) => r.reason), ["not after the previous snapshot", "another instrument"]);
});

test("large levels removed before price reached them are reported; reached or out-of-window ones are not", () => {
  // Ask wall 5000 at 100.25 (median 100) is shown 3 snapshots then removed while best ask stays 100.05.
  const a0 = book(100, 100, 100.05, 100);
  const withWall = (t: number) => D(t, a0[0], a0[1].map(([p, q]) => (p === 100.25 ? [p, 5000] : [p, q])) as [number, number][]);
  const s = [withWall(0), withWall(3), withWall(6), D(9, ...book(100, 100, 100.05, 100).map((x, i) => (i === 1 ? (x as [number, number][]).filter(([p]) => p !== 100.25).concat([[100.3, 100]]) : x)) as [[number, number][], [number, number][]])];
  const r = analyzeOrderBook(s);
  assert.equal(r.withdrawn.length, 1);
  assert.deepEqual({ side: r.withdrawn[0].side, price: r.withdrawn[0].price, peak: r.withdrawn[0].peakQty, life: r.withdrawn[0].lifetimeS }, { side: "ask", price: 100.25, peak: 5000, life: 9 });
  assert.equal(r.withdrawn[0].medianAtStart, 100);
  // The same wall that price reaches (best ask moves to it) is not a withdrawal.
  const reached = [withWall(0), withWall(3), D(6, [[100.2, 100], [100.15, 100], [100.1, 100], [100.05, 100], [100, 100]], [[100.25, 5000], [100.3, 100], [100.35, 100], [100.4, 100], [100.45, 100]]), D(9, [[100.25, 100], [100.2, 100], [100.15, 100], [100.1, 100], [100.05, 100]], [[100.3, 100], [100.35, 100], [100.4, 100], [100.45, 100], [100.5, 100]])];
  assert.equal(analyzeOrderBook(reached).withdrawn.length, 0);
  // A wall that drops off the visible five levels because better prices filled in is not called withdrawn.
  const pushed = [withWall(0), withWall(3), D(6, a0[0], [[100.05, 100], [100.06, 100], [100.07, 100], [100.08, 100], [100.09, 100]])];
  assert.equal(analyzeOrderBook(pushed).withdrawn.length, 0);
  // A wall that shrinks to a quarter of its peak (but stays) is also reported, with what is left.
  const shrunk = [withWall(0), withWall(3), D(6, a0[0], a0[1].map(([p, q]) => (p === 100.25 ? [p, 1000] : [p, q])) as L), D(9, a0[0], a0[1])];
  const sr = analyzeOrderBook(shrunk);
  assert.equal(sr.withdrawn.length, 1);
  assert.equal(sr.withdrawn[0].remaining, 1000); assert.equal(sr.withdrawn[0].removedAt, 6);
  // Threshold is a parameter: at 100× nothing qualifies.
  assert.equal(analyzeOrderBook(s, [], { largeK: 100 }).withdrawn.length, 0);
});

test("refill episodes need refills AND traded volume beyond the displayed size; reported when first met", () => {
  // Best bid 100 stays; displayed 300 → 100 → 300 → 100 → 300 while 400 trades each interval, all at 100.
  const qty = [300, 100, 300, 100, 300, 300];
  const s = qty.map((q, i) => D(i * 3, ...book(100, q, 100.05, 100)));
  const quotes: QuoteEvent[] = [Q(0, 100, 0)];
  for (let i = 1; i < qty.length; i++) quotes.push(Q(i * 3 - 1, 100, 400 * i));
  const r = analyzeOrderBook(s, quotes);
  const bids = r.refills.filter((e) => e.side === "bid");
  assert.equal(bids.length, 1);
  const e = bids[0];
  // Refills at t=6 (1st) and t=12 (2nd); traded by t=12 = 1600 ≥ 2 × 300 → known at 12.
  assert.equal(e.knownAt, 12);
  assert.equal(e.refills, 2);
  assert.equal(e.maxDisplayed, 300);
  assert.equal(e.tradedAtPrice, 2000);
  assert.equal(e.ongoing, true);
  // Without quotes nothing is reported; trading at another price is not attributed.
  assert.equal(analyzeOrderBook(s).refills.length, 0);
  const elsewhere = quotes.map((q) => ({ ...q, ltp: 100.05 }));
  assert.equal(analyzeOrderBook(s, elsewhere).refills.filter((x) => x.side === "bid").length, 0);
});

test("causality: analysing a prefix gives the same events up to its end (order book and sweeps)", () => {
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const snaps: DepthSnapshot[] = [], quotes: QuoteEvent[] = [];
  let mid = 1000, vol = 0;
  for (let i = 0; i < 400; i++) {
    mid += Math.round((rnd() - 0.5) * 2) * 0.05;
    const b = +(mid - 0.025).toFixed(2), a = +(mid + 0.025).toFixed(2);
    const lv = (p: number, d: number) => Array.from({ length: 5 }, (_, k) => [+(p + d * k * 0.05).toFixed(2), Math.round(50 + rnd() * 200 + (rnd() < 0.05 ? 3000 : 0))] as [number, number]);
    snaps.push(D(i * 2, lv(b, -1), lv(a, 1)));
    vol += Math.round(rnd() * 300);
    quotes.push(Q(i * 2 + 1, rnd() < 0.5 ? b : a, vol));
  }
  const full = analyzeOrderBook(snaps, quotes);
  assert.ok(full.touch.length > 300 && full.withdrawn.length > 0);
  for (const m of [50, 177, 333]) {
    const end = snaps[m].p.receiptTime;
    const pre = analyzeOrderBook(snaps.slice(0, m + 1), quotes.filter((q) => q.p.receiptTime <= end));
    assert.deepEqual(pre.touch, full.touch.filter((e) => e.t <= end));
    assert.deepEqual(pre.withdrawn, full.withdrawn.filter((w) => w.removedAt <= end));
    const known = (xs: typeof full.refills) => xs.filter((x) => x.knownAt <= end).map((x) => ({ side: x.side, price: x.price, start: x.start, knownAt: x.knownAt }));
    assert.deepEqual(known(pre.refills), known(full.refills));
  }
  // Sweeps on random-walk bars.
  const bars = [];
  let c = 100;
  for (let i = 0; i < 600; i++) {
    const o = c; c = +(c + (rnd() - 0.5) * 2).toFixed(2);
    bars.push({ o, h: Math.max(o, c) + rnd(), l: Math.min(o, c) - rnd(), c, v: 1000 + Math.round(rnd() * 500) });
  }
  const fs = stopRunSweeps(bars);
  assert.ok(fs.sweeps.length > 10);
  const strip = (x: (typeof fs.sweeps)[number]) => ({ ...x, outcome: null, outcomeIndex: null });
  for (const m of [100, 299, 450]) {
    const ps = stopRunSweeps(bars.slice(0, m + 1));
    assert.deepEqual(ps.sweeps.map(strip), fs.sweeps.filter((x) => x.confirmIndex <= m).map(strip));
    // An outcome is only given once its window has closed inside the prefix.
    for (const x of ps.sweeps) assert.equal(x.outcome === null, x.confirmIndex + ps.options.outcomeBars > m);
  }
});

test("stop-run sweeps: hand-built high and low sweeps with outcomes", () => {
  const flat = (n: number, hi = 101, lo = 99) => Array.from({ length: n }, () => ({ o: 100, h: hi, l: lo, c: 100, v: 100 }));
  // 20 bars in 99–101; bar 20 trades to 102 and closes 100.5 (back inside 101) → high sweep confirmed on bar 20.
  const bars = [...flat(20), { o: 100, h: 102, l: 99.5, c: 100.5, v: 300 }, ...flat(3, 100.5, 99.5), { o: 100, h: 100.2, l: 98.5, c: 98.8, v: 100 }, ...flat(8, 100.5, 99.5)];
  const r = stopRunSweeps(bars, { lookback: 20, outcomeBars: 5 });
  const h = r.sweeps.find((s) => s.kind === "high-sweep")!;
  assert.equal(h.sweepIndex, 20); assert.equal(h.confirmIndex, 20);
  assert.equal(h.level, 101); assert.equal(h.extreme, 102); assert.equal(h.penetration, 1);
  assert.equal(h.levelIndex, 19); // ties: the latest bar that set the extreme
  assert.equal(h.volRatio, 3);
  assert.ok(h.penAtr! > 0.4 && h.penAtr! < 0.6); // ATR of the flat bars is 2
  // ATR before the sweep = 2, so follow-through needs a low ≤ 99; bar 24 reaches 98.5.
  assert.equal(h.outcome, "followed-through"); assert.equal(h.outcomeIndex, 24);
  // A close beyond the level that is not reversed within confirmBars is a breakout, not a sweep.
  const breakout = [...flat(20), { o: 100, h: 102, l: 100, c: 101.8, v: 100 }, { o: 101.8, h: 102.5, l: 101.5, c: 102.2, v: 100 }, ...flat(3, 103, 102)];
  assert.equal(stopRunSweeps(breakout, { lookback: 20 }).sweeps.filter((s) => s.kind === "high-sweep" && s.sweepIndex === 20).length, 0);
  // Two-bar confirmation: closes above on bar 20, back below on bar 21.
  const two = [...flat(20), { o: 100, h: 101.6, l: 100, c: 101.3, v: 100 }, { o: 101.3, h: 101.4, l: 100, c: 100.4, v: 100 }, ...flat(2)];
  const t = stopRunSweeps(two, { lookback: 20, confirmBars: 2 }).sweeps.find((s) => s.sweepIndex === 20)!;
  assert.equal(t.confirmIndex, 21); assert.equal(t.extreme, 101.6);
  // Minimum penetration filter.
  assert.equal(stopRunSweeps(bars, { lookback: 20, minPenAtr: 1 }).sweeps.filter((s) => s.sweepIndex === 20).length, 0);
  assert.throws(() => stopRunSweeps(bars, { lookback: 1 }));
});

test("app wiring: DOM analysis view, Liquidity Patterns action, honest planned items", () => {
  assert.ok(WORKSPACE_ACTIONS.includes("orderbook") && WORKSPACE_ACTIONS.includes("stop-runs"));
  const lp = PATTERN_CATEGORIES.find((p) => p.id === "liquidity")!;
  assert.equal(lp.status, "active");
  assert.equal(lp.status === "active" && lp.action, "stop-runs");
  const menu = TOP_MENUS.find((m) => m.id === "liquidity")!;
  assert.equal(menu.status, "planned");
  const ice = menu.items.find((i) => i.id === "iceberg")!;
  assert.equal(ice.status, "planned");
  assert.match(ice.status === "planned" ? ice.reason : "", /market-by-order/);
  const term = readFileSync("components/chart/chart-terminal.tsx", "utf8");
  assert.match(term, /orderbook: \(\) => setDomOn\("analysis"\)/);
  assert.match(term, /"stop-runs": \(\) => setSweepOn/);
  const dom = readFileSync("components/chart/pro/dom-panel.tsx", "utf8");
  assert.match(dom, /\["analysis", "Analysis"\]/);
  assert.match(dom, /<OrderBookView/);
  const view = readFileSync("components/chart/pro/orderbook-view.tsx", "utf8");
  assert.doesNotMatch(view, /fetch\(/);
  assert.match(view, /not evidence of spoofing/);
});
