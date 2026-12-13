import { test } from "node:test";
import assert from "node:assert/strict";
import type { DepthSnapshot, TradeEvent } from "../lib/xchart-pro/contracts/market-data.ts";
import type { Provenance } from "../lib/xchart-pro/contracts/provenance.ts";
import { footprintFromTrades } from "../lib/xchart-pro/flow/footprint.ts";
import { ORDER_FLOW_STRATEGIES } from "../lib/xchart-pro/strategy/order-flow.ts";
import { eventsFromIntervals, eventsFromTrades, momentumBacktest, momentumStrategy, xflowmom, XFLOWMOM_DEFAULTS, type XFlowMomResult } from "../lib/xchart-pro/studies/xflowmom.ts";
import { STUDY_READINESS } from "../lib/xchart-pro/study-readiness.ts";

const T0 = Date.UTC(2026, 0, 5, 4, 0) / 1000; // 09:30 IST
const prov = (provider: string, instrument: string, t: number): Provenance => ({ provider, instrument, exchange: "NSE", exchangeTime: t, receiptTime: t, quality: "provider", freshness: "historical", entitlement: "user-file", nature: "observed", missing: [] });

/**
 * 30 minutes of balanced one-per-second trades (seeded), with a planted buy burst at 900–940 s (5 buys of 50 per
 * second, price +0.05 each) and a planted sell burst at 1400–1430 s. `extra` adds more planted seconds.
 */
function planted(extra?: (s: number, add: (t: number, side: 1 | -1, qty: number, dp: number) => void) => boolean): TradeEvent[] {
  let seed = 11;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const out: TradeEvent[] = [];
  let px = 1000, id = 0;
  const add = (t: number, side: 1 | -1, qty: number, dp: number) => {
    px = Math.round((px + dp) * 20) / 20;
    out.push({ p: prov("file", "NSE:TEST", t), price: px, qty, tradeId: String(++id), side: side > 0 ? "buy-aggressor" : "sell-aggressor", sideMethod: "file-supplied" });
  };
  for (let s = 0; s < 1800; s++) {
    if (extra?.(s, add)) continue;
    if (s >= 900 && s < 940) { for (let k = 0; k < 5; k++) add(T0 + s + k / 5, 1, 50, 0.05); continue; }
    if (s >= 1400 && s < 1430) { for (let k = 0; k < 5; k++) add(T0 + s + k / 5, -1, 50, -0.05); continue; }
    const side = rnd() < 0.5 ? 1 : -1;
    add(T0 + s + rnd() * 0.9, side, 10 + Math.floor(rnd() * 20), side * 0.05 * (rnd() < 0.5 ? 1 : 0));
  }
  return out;
}
const ok = (r: XFlowMomResult) => { assert.equal(r.status, "ok"); return r as Extract<XFlowMomResult, { status: "ok" }>; };

test("xflowmom: window metrics on a planted burst", () => {
  const r = ok(xflowmom(eventsFromTrades(planted()), { basis: "classified-trades" }));
  assert.equal(r.windows.length, 180);
  const w = r.windows[91];
  assert.equal(w.t0, T0 + 910);
  assert.equal(w.events, 50);
  assert.equal(w.rate, 5, "prints per second");
  assert.equal(w.buy, 2500); assert.equal(w.sell, 0); assert.equal(w.delta, 2500);
  assert.equal(w.velocity, 250, "delta per second");
  assert.equal(w.acceleration, 0, "same velocity as the previous window");
  assert.equal(r.windows[90].acceleration, (250 - r.windows[89].velocity) / 10);
  assert.equal(w.cvd - r.windows[90].cvd, 2500, "cumulative delta");
  assert.equal(r.windows[93].run, 4, "four consecutive buying windows");
  assert.ok(Math.abs(r.windows[93].impact! - 0.001) < 2e-4, "price moved 0.05 per 50 bought: 0.001 per unit");
  assert.ok(r.windows[91].rvBps! > r.windows[80].rvBps!, "short-term volatility rises in the burst");
  assert.ok(r.windows[93].persistence! > 0 && r.windows[93].persistence! <= 1);
  assert.ok(r.windows.slice(0, -1).every((x) => x.final));
  assert.equal(r.windows.at(-1)!.final, false, "without `now`, the last window is still forming");
  const done = ok(xflowmom(eventsFromTrades(planted()), { basis: "classified-trades", now: T0 + 1800 }));
  assert.equal(done.windows.at(-1)!.final, true, "final once `now` passes its end");
});

test("xflowmom: planted bursts are momentum episodes; reversal, fade and time-based invalidation end them", () => {
  const r = ok(xflowmom(eventsFromTrades(planted()), { basis: "classified-trades" }));
  const up = r.episodes.find((e) => e.start === 90)!, down = r.episodes.find((e) => e.start === 140)!;
  assert.ok(up && down);
  assert.equal(up.side, "buy"); assert.equal(down.side, "sell");
  assert.ok(up.peakZ > 10 && down.peakZ > 10);
  assert.equal(up.reason, "faded"); assert.equal(up.end, 96, "three quiet windows after the burst");
  assert.equal(up.extreme, 1009.9); assert.equal(up.startPrice, 999.9);
  assert.equal(up.outcome, "continued");
  for (const e of r.episodes) assert.ok(e.end === null || e.end >= e.start);

  // Time-based invalidation: heavy buying that stops moving price after its first window.
  const stall = ok(xflowmom(eventsFromTrades(planted((s, add) => {
    if (s >= 600 && s < 700) { for (let k = 0; k < 5; k++) add(T0 + s + k / 5, 1, 50, s < 610 ? 0.05 : 0); return true; }
    return false;
  })), { basis: "classified-trades" }));
  const st = stall.episodes.find((e) => e.start === 60)!;
  assert.equal(st.reason, "expired");
  assert.equal(st.end, 60 + XFLOWMOM_DEFAULTS.maxWindows, "no new high for maxWindows windows");

  // Reversal: a buy burst met by a sell burst straight after.
  const rev = ok(xflowmom(eventsFromTrades(planted((s, add) => {
    if (s >= 600 && s < 640) { for (let k = 0; k < 5; k++) add(T0 + s + k / 5, 1, 50, 0.05); return true; }
    if (s >= 640 && s < 660) { for (let k = 0; k < 5; k++) add(T0 + s + k / 5, -1, 50, -0.05); return true; }
    return false;
  })), { basis: "classified-trades" }));
  const rv = rev.episodes.find((e) => e.start === 60)!;
  assert.equal(rv.reason, "reversal");
  assert.equal(rv.end, 64);
});

test("xflowmom: causal — a prefix of the trades reproduces every final window and decided episode", () => {
  const ev = eventsFromTrades(planted());
  const full = ok(xflowmom(ev, { basis: "classified-trades" }));
  for (const cut of [905, 935, 965, 1100, 1415, 1500]) {
    const pre = ok(xflowmom(ev.filter((e) => e.t < T0 + cut), { basis: "classified-trades" }));
    const fin = pre.windows.filter((w) => w.final);
    for (const w of fin) assert.deepEqual(w, full.windows[w.index], `window ${w.index} at ${cut}`);
    assert.equal(pre.windows.at(-1)!.final, false);
    for (const e of pre.episodes) {
      const f = full.episodes.find((x) => x.start === e.start)!;
      assert.ok(f, `episode ${e.start} at ${cut}`);
      assert.equal(e.side, f.side);
      if (e.end !== null) { assert.equal(e.end, f.end); assert.equal(e.reason, f.reason); } else assert.ok(f.end === null || f.end >= fin.length - 1);
      if (e.outcome !== "pending") assert.equal(e.outcome, f.outcome);
    }
    assert.equal(pre.episodes.length, full.episodes.filter((x) => x.start < fin.length).length);
  }
});

test("xflowmom: depth context, approximate basis and outcome statistics", () => {
  const depth: DepthSnapshot[] = [];
  for (let s = 600; s < 1000; s++) {
    const t = T0 + s, spread = s >= 905 && s < 915 ? 0.5 : 0.05;
    const asks = [0, 1, 2, 3, 4].map((k) => ({ price: +(1000 + spread / 2 + k * 0.05).toFixed(2), qty: k === 2 && s < 912 ? 5000 : 100 }));
    const bids = [0, 1, 2, 3, 4].map((k) => ({ price: +(1000 - spread / 2 - k * 0.05).toFixed(2), qty: 100 }));
    depth.push({ p: prov("rec", "NSE:TEST", t), bids, asks, levels: 5 });
  }
  const r = ok(xflowmom(eventsFromTrades(planted()), { basis: "classified-trades", depth }));
  assert.ok(r.windows[90].spreadExpansion && r.windows[90].spreadRatio! >= 10);
  assert.equal(r.windows[89].spreadExpansion, false);
  assert.equal(r.windows[91].withdrawals.ask, 1, "the large ask level was withdrawn during the buying");
  const up = r.episodes.find((e) => e.start === 90)!;
  assert.equal(up.spreadExpansion, true);
  assert.equal(up.supportingWithdrawals, 1);
  assert.ok(r.components.every((c) => c.available));
  const noDepth = ok(xflowmom(eventsFromTrades(planted()), { basis: "classified-trades" }));
  assert.deepEqual(noDepth.components.filter((c) => !c.available).map((c) => c.id).sort(), ["liquidity-withdrawal", "spread-expansion"]);
  assert.match(noDepth.label, /Identified trades/);

  // Snapshot intervals keep the approximation label; unknown sides stay out of delta.
  const iv = eventsFromIntervals([
    { kind: "inferred", p: { ...prov("rec", "X", T0), nature: "approximated" }, from: T0, to: T0 + 1, volume: 100, side: "buy-aggressor", sideBasis: "price-move", lastPrice: 10, method: "snapshot-volume-delta" },
    { kind: "inferred", p: { ...prov("rec", "X", T0), nature: "approximated" }, from: T0 + 1, to: T0 + 2, volume: 40, side: "unknown", sideBasis: "none", lastPrice: 10, method: "snapshot-volume-delta" },
  ]);
  const a = ok(xflowmom(iv, { basis: "snapshot-approximation" }));
  assert.match(a.label, /APPROXIMATE/);
  assert.equal(a.windows[0].delta, 100); assert.equal(a.windows[0].unknown, 40);

  for (const s of [r.stats.episodes, r.stats.baseline]) {
    assert.equal(s.continued + s.reversed + s.flat + s.pending, s.n);
    if (s.share !== null) assert.ok(s.ci![0] <= s.share && s.share <= s.ci![1]);
  }
  assert.ok(r.stats.baseline.n > 100, "baseline: every other final window with a non-zero delta");
  assert.equal(xflowmom(eventsFromTrades(planted()).slice(0, 1), { basis: "classified-trades" }).status, "unavailable");
});

test("xflowmom: entry and exit rules run on the existing order-flow engine; components match the assessment", () => {
  const spec = momentumStrategy();
  assert.ok(!ORDER_FLOW_STRATEGIES.some((s) => s.id === spec.id), "the study's rule set is not added to the strategy library");
  const fp = footprintFromTrades(planted(), { timeframeS: 60, tick: 0.05 });
  const bt = momentumBacktest(fp, { costPct: 0.03, hold: 3 });
  assert.equal(bt.status, "ok");
  if (bt.status === "ok") {
    assert.equal(bt.strategy, "xflowmom-rules");
    assert.equal(bt.costs.length, 5, "B.48 cost ladder");
    assert.equal(bt.report.stats.trades, 1, "the planted sell burst (footprint bar 23) triggers a short, closed by the 3-bar time exit");
    assert.equal(bt.flow.approximate, false);
  }
  const spec2 = STUDY_READINESS.find((s) => s.study === "xflowmom")!;
  const r = ok(xflowmom(eventsFromTrades(planted()), { basis: "classified-trades" }));
  assert.deepEqual(r.components.map((c) => c.id).sort(), spec2.components.map((c) => c.id).sort());
});
