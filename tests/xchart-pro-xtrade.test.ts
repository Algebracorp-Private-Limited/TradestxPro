import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { Print } from "../lib/xchart-pro/flow/big-trades.ts";
import { TIERS, XTRADE_VERSION, xtradeClassify, type Classified } from "../lib/xchart-pro/flow/xtrade.ts";
import { ADVANCED_STUDIES, WORKSPACE_ACTIONS } from "../lib/xchart-pro/workspace.ts";

/** Deterministic uniform in [0, 1). */
function rng(seed: number) {
  let a = seed >>> 0;
  return () => { a = (Math.imul(a, 1664525) + 1013904223) >>> 0; return a / 2 ** 32; };
}
const T0 = 1_767_587_700; // a session start (UTC epoch seconds)
const p = (t: number, price: number, qty: number, side: Print["side"], fills = 1, low = price, high = price): Print =>
  ({ t0: t, t1: t, price, low, high, qty, side, fills, ids: [String(t)] });

/**
 * One print per second. Sizes are 10–100; every 50th print is a 5,000-lot. Planted rule: a big buy is followed by
 * price drifting up 0.1% over the next 20 s, a big sell by price drifting up as well (so big sells reverse).
 */
function planted(n = 2_000) {
  const r = rng(59), out: Print[] = [];
  let px = 1000, drift = 0, left = 0;
  for (let i = 0; i < n; i++) {
    const big = i > 0 && i % 50 === 0;
    const side: Print["side"] = r() < 0.5 ? "buy-aggressor" : "sell-aggressor";
    if (left > 0) { px += drift; left--; } else px += (r() - 0.5) * 0.02;
    out.push(p(T0 + i, Math.round(px * 100) / 100, big ? 5_000 : 10 + Math.floor(r() * 91), side));
    if (big) { drift = 0.05; left = 20; }
  }
  return out;
}

test("tiers use earlier prints only and big prints classify as very large", () => {
  const prints = planted();
  const r = xtradeClassify(prints, "trade", { lookback: 500, minHistory: 100 });
  assert.equal(r.status, "ok");
  if (r.status !== "ok") return;
  assert.equal(r.version, XTRADE_VERSION);
  assert.equal(r.totals.warmup, 100);
  assert.ok(r.prints.slice(0, 100).every((x) => x.tier === "warm-up" && x.thresholds === null));
  const bigs = r.prints.filter((x) => x.qty === 5_000 && x.tier !== "warm-up");
  assert.ok(bigs.length >= 35 && bigs.every((x) => x.tier === "very large"));
  // Threshold of print i equals the nearest-rank quantile of the previous ≤ 500 sizes.
  const i = 777, prev = prints.slice(i - 500, i).map((x) => x.qty).sort((a, b) => a - b);
  assert.equal(r.prints[i].thresholds!.p90, prev[Math.ceil(0.9 * 500) - 1]);
  assert.equal(r.prints[i].thresholds!.p50, prev[Math.ceil(0.5 * 500) - 1]);
  assert.deepEqual(Object.keys(r.totals.byTier), [...TIERS]);
});

test("post-trade outcome recovers the planted rule; buys follow through, sells reverse", () => {
  const r = xtradeClassify(planted(), "trade", { horizonS: 20, moveBps: 2 });
  assert.ok(r.status === "ok");
  if (r.status !== "ok") return;
  const vb = r.table.find((c) => c.tier === "very large" && c.side === "buy")!;
  const vs = r.table.find((c) => c.tier === "very large" && c.side === "sell")!;
  assert.ok(!vb.hidden && !vs.hidden);
  assert.ok(vb.followShare! >= 0.9, `big buys follow through (${vb.followShare})`);
  assert.ok(vs.reverse / vs.scored >= 0.9, "big sells reverse");
  assert.ok(vb.medianImpactBps! > 2 && vs.medianImpactBps! < -2);
  assert.ok(vb.ci![0] > r.baseline.followShare!, "above the all-print baseline");
  // The last prints cannot be judged yet: their horizon is beyond the data.
  const last = r.prints[r.prints.length - 1];
  assert.equal(last.outcome, "pending");
  assert.equal(last.impactBps, null);
});

test("prefix causality: tiers, bursts and completed outcomes never change with later prints", () => {
  const prints = planted(1_500);
  const full = xtradeClassify(prints, "trade");
  assert.ok(full.status === "ok");
  if (full.status !== "ok") return;
  for (const k of [400, 900, 1_300]) {
    const part = xtradeClassify(prints.slice(0, k), "trade");
    assert.ok(part.status === "ok");
    if (part.status !== "ok") continue;
    for (let i = 0; i < k; i++) {
      const a: Classified = part.prints[i], b: Classified = full.prints[i];
      assert.equal(a.tier, b.tier); assert.equal(a.burst, b.burst); assert.equal(a.clustered, b.clustered);
      if (a.outcome !== "pending") { assert.equal(a.outcome, b.outcome); assert.equal(a.impactBps, b.impactBps); }
    }
  }
});

test("bursts, multi-price prints, unknown sides, gaps and refusals", () => {
  const prints = planted(400);
  // Three 5,000-lots within 4 s; one aggregated multi-price print; one unknown side; a 20-minute gap.
  prints[300] = p(T0 + 300, prints[300].price, 6_000, "buy-aggressor");
  prints[302] = p(T0 + 302, prints[302].price, 6_000, "buy-aggressor");
  prints[304] = p(T0 + 304, prints[304].price, 6_000, "sell-aggressor", 3, prints[304].price - 0.1, prints[304].price + 0.05);
  prints[305] = { ...prints[305], side: "unknown" };
  const shifted = prints.map((x, i) => (i >= 350 ? { ...x, t0: x.t0 + 1_200, t1: x.t1 + 1_200 } : x));
  const r = xtradeClassify(shifted, "trade", { burstS: 10, burstMin: 3 });
  assert.ok(r.status === "ok");
  if (r.status !== "ok") return;
  assert.equal(r.prints[304].burst, 3);
  assert.ok(r.prints[304].clustered && !r.prints[300].clustered);
  assert.ok(r.prints[304].multiPrice);
  assert.ok(["moved, side unknown", "no material move", "pending"].includes(r.prints[305].outcome));
  assert.equal(r.gaps.length, 1);
  assert.equal(r.gaps[0].seconds, 1_201);
  assert.ok(r.arrival.minutes < (shifted[399].t1 - shifted[0].t0) / 60);
  const iv = xtradeClassify(shifted, "interval");
  assert.equal(iv.status, "unavailable");
  assert.match(iv.status === "unavailable" ? iv.reason : "", /not trades/);
  assert.equal(xtradeClassify(shifted.slice(0, 50), "trade").status, "unavailable");
  assert.throws(() => xtradeClassify([...shifted].reverse(), "trade"), /time order/);
});

test("labels never claim participant identity; menu entry is active and opens the classifier", () => {
  const src = readFileSync("lib/xchart-pro/flow/xtrade.ts", "utf8") + readFileSync("components/chart/pro/tape-panel.tsx", "utf8");
  assert.ok(!/\binstitution(al)?\s+(buyer|seller|order|trade)s?\b/i.test(src.replace(/never[^.]*\./gi, "")));
  assert.match(src, /never participant identity|does not identify who traded/);
  const menu = ADVANCED_STUDIES.find((s) => s.id === "xtrade")!;
  assert.equal(menu.status, "active");
  assert.ok((WORKSPACE_ACTIONS as readonly string[]).includes("xtrade"));
  assert.match(readFileSync("components/chart/chart-terminal.tsx", "utf8"), /xtrade: \(\) => setTapeOn\("classify"\)/);
});
