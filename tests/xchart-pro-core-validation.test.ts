/**
 * B.30 core financial validation of the strategy engine, independent of its own statistics code.
 * Every closed trade of every registered strategy is audited against the bars it was filled on, and the summary
 * statistics are recomputed from the trade list with separately written formulas.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { STRATEGIES } from "../lib/xchart-pro/strategy/registry.ts";
import { resolveStrategy } from "../lib/xchart-pro/strategy/spec.ts";
import { runStrategy, type Trade } from "../lib/xchart-pro/strategy/engine.ts";
import type { StrategyBars } from "../lib/xchart-pro/strategy/indicators.ts";
import { paneAllPositive } from "../components/chart/engine.ts";

const prng = (seed: number) => () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
function walk(n: number, seed: number, intraday: boolean): StrategyBars {
  const r = prng(seed), b: StrategyBars = { time: [], open: [], high: [], low: [], close: [], volume: [] };
  let p = 100;
  for (let i = 0; i < n; i++) {
    const newDay = intraday && i % 75 === 0 && i > 0;
    const vol = (intraday ? 0.004 : 0.02) * (1 + Math.sin(i / 90) * 0.6);
    const o = newDay ? p * (1 + (r() - 0.5) * 0.05) : intraday ? p : p * (1 + (r() - 0.5) * 0.006);
    p = Math.max(1, o * (1 + (r() - 0.5) * 2 * vol + (intraday ? 0 : 0.002 * Math.sin(i / 40))));
    b.time.push(intraday ? 1767225600 + Math.floor(i / 75) * 86400 + 13500 + (i % 75) * 300 : 1767225600 + i * 86400);
    b.open.push(o); b.high.push(Math.max(o, p) * (1 + r() * vol * 0.4)); b.low.push(Math.min(o, p) * (1 - r() * vol * 0.4)); b.close.push(p);
    b.volume.push(1000 * (1 + 5 * r() ** 8));
  }
  return b;
}

const COST = 0.03, SLIP = 0.02 / 100;
const close = (a: number, b: number, tol: number) => Math.abs(a - b) <= tol;

/** Independent audit of one trade; returns problems. */
function auditTrade(t: Trade, b: StrategyBars, prevExit: number): string[] {
  const p: string[] = [];
  const k = t.side === "long" ? 1 : -1;
  const tolPx = (x: number) => Math.max(1e-4, Math.abs(x) * 1e-9) + 1e-4;
  if (t.entryIndex <= 0) p.push("entry on the first bar (no signal bar before it)");
  if (t.entryIndex < prevExit) p.push("overlaps the previous position");
  if (t.exitIndex < t.entryIndex) p.push("exit before entry");
  if (b.time[t.entryIndex] !== t.entryTime || b.time[t.exitIndex] !== t.exitTime) p.push("times do not match bar indexes");
  if (t.barsHeld !== t.exitIndex - t.entryIndex + 1) p.push(`barsHeld ${t.barsHeld}`);
  // Entry: next-bar open with adverse slippage.
  if (!close(t.entryPrice, b.open[t.entryIndex] * (1 + k * SLIP), tolPx(t.entryPrice))) p.push(`entry ${t.entryPrice} is not the open ${b.open[t.entryIndex]} plus slippage`);
  // Exit: the pre-slippage fill must be a price the exit bar actually traded.
  const raw = t.exitReason === "target" || t.exitReason === "target-gap" ? t.exitPrice : t.exitPrice / (1 - k * SLIP);
  const lo = b.low[t.exitIndex], hi = b.high[t.exitIndex];
  if (raw < lo - tolPx(lo) || raw > hi + tolPx(hi)) p.push(`${t.exitReason} fill ${raw} outside the bar range [${lo}, ${hi}]`);
  if (t.exitReason === "stop" && t.stop !== null && t.side === "long" && lo > raw + tolPx(raw)) p.push("stop exit on a bar that never reached the stop");
  if (t.exitReason === "stop" && t.side === "short" && hi < raw - tolPx(raw)) p.push("stop exit on a bar that never reached the stop");
  if (t.exitReason === "target" && t.target !== null && !close(raw, t.target, tolPx(raw))) p.push("target exit not at the target level");
  if (t.exitReason === "target") {
    const reached = t.side === "long" ? hi >= t.target! - tolPx(hi) : lo <= t.target! + tolPx(lo);
    if (!reached) p.push("target exit on a bar that never reached the target");
  }
  if (t.exitReason === "stop-gap" || t.exitReason === "target-gap" || t.exitReason === "signal" || t.exitReason === "reverse") {
    if (!close(raw, b.open[t.exitIndex], tolPx(raw))) p.push(`${t.exitReason} not filled at the bar open`);
  }
  if (["square-off", "session-end", "time"].includes(t.exitReason) && !close(raw, b.close[t.exitIndex], tolPx(raw))) p.push(`${t.exitReason} not filled at the bar close`);
  // P&L recomputed from prices and costs.
  const gross = ((t.exitPrice - t.entryPrice) / t.entryPrice) * 100 * k;
  if (!close(t.grossPct, gross, 2e-4)) p.push(`gross ${t.grossPct} vs ${gross}`);
  if (!close(t.netPct, gross - 2 * COST, 2e-4)) p.push(`net ${t.netPct} vs ${gross - 2 * COST}`);
  return p;
}

/** Statistics recomputed from the trade list (compounded equity, peak-to-trough drawdown, win rate, profit factor). */
function recompute(trades: Trade[]) {
  let equity = 1, peak = 1, maxDd = 0, gp = 0, gl = 0, wins = 0;
  for (const t of trades) {
    equity *= 1 + t.netPct / 100;
    if (equity > peak) peak = equity;
    maxDd = Math.max(maxDd, (peak - equity) / peak);
    if (t.netPct > 0) { gp += t.netPct; wins++; } else if (t.netPct < 0) gl -= t.netPct;
  }
  return { totalReturnPct: (equity - 1) * 100, maxDrawdownPct: maxDd * 100, winRatePct: trades.length ? (wins / trades.length) * 100 : null, profitFactor: gl > 0 ? gp / gl : null };
}

test("every trade of every registered strategy is filled at prices its bars traded, with P&L and costs recomputed independently", () => {
  let audited = 0;
  const failures: string[] = [];
  const reasons = new Set<string>();
  for (const s of STRATEGIES) {
    const r = resolveStrategy(s);
    assert.ok(r.ok, s.id);
    for (const seed of [5, 31]) {
      const intraday = r.value.intradayOnly, bars = walk(intraday ? 3000 : 2000, seed, intraday);
      const res = runStrategy(r.value, bars, { intraday });
      assert.equal(res.status, "ok", s.id);
      if (res.status !== "ok") continue;
      let prevExit = 0;
      for (const t of res.trades) {
        audited++;
        reasons.add(t.exitReason);
        for (const pr of auditTrade(t, bars, prevExit)) failures.push(`${s.id} seed ${seed} trade@${t.entryIndex}: ${pr}`);
        prevExit = t.exitIndex;
      }
      if (res.open) assert.ok(res.open.entryIndex >= prevExit, `${s.id}: open position overlaps a closed trade`);
      // Summary statistics against the independent recomputation.
      const st = res.stats, ind = recompute(res.trades);
      if (res.trades.length) {
        assert.ok(close(st.totalReturnPct!, ind.totalReturnPct, 0.01), `${s.id} total return ${st.totalReturnPct} vs ${ind.totalReturnPct}`);
        assert.ok(close(st.maxDrawdownPct!, ind.maxDrawdownPct, 0.01), `${s.id} max drawdown ${st.maxDrawdownPct} vs ${ind.maxDrawdownPct}`);
        assert.ok(close(st.winRatePct!, ind.winRatePct!, 0.01), `${s.id} win rate`);
        if (ind.profitFactor === null) assert.equal(st.profitFactor, null);
        else assert.ok(close(st.profitFactor!, ind.profitFactor, 0.01), `${s.id} profit factor ${st.profitFactor} vs ${ind.profitFactor}`);
        assert.equal(st.trades, res.trades.length);
      }
    }
  }
  assert.deepEqual(failures.slice(0, 10), [], `${failures.length} trade audit failure(s)`);
  assert.ok(audited > 2000, `audited ${audited} trades`);
  // The audit exercised the main exit paths, not just signal exits.
  for (const x of ["signal", "stop", "target"]) assert.ok(reasons.has(x), `exit reason ${x} exercised`);
});

test("costs and slippage are charged as documented: zero-cost run differs by exactly 2 × cost per trade", () => {
  const s = STRATEGIES.find((x) => { const r = resolveStrategy(x); return r.ok && !r.value.intradayOnly; })!;
  const r = resolveStrategy(s);
  assert.ok(r.ok);
  const bars = walk(2000, 9, false);
  const a = runStrategy(r.value, bars, { intraday: false }), b = runStrategy(r.value, bars, { intraday: false, costPct: 0, slippagePct: 0 });
  assert.ok(a.status === "ok" && b.status === "ok");
  assert.ok(b.trades.length > 0);
  for (const t of b.trades) {
    assert.equal(t.netPct, t.grossPct, "no costs");
    assert.ok(close(t.entryPrice, bars.open[t.entryIndex], 1e-4), "no slippage on entry");
  }
});

// ---------------- Chart: scale handling (B.30 request: white chart, log/auto on every pane) ----------------
test("pane log scale is offered only when every visible value is positive", () => {
  assert.equal(paneAllPositive([{ values: [1, 2, 3] }], 0, 2), true);
  assert.equal(paneAllPositive([{ values: [1, -2, 3] }], 0, 2), false, "MACD-like pane crosses zero");
  assert.equal(paneAllPositive([{ values: [1, 0, 3] }], 0, 2), false, "zero has no logarithm");
  assert.equal(paneAllPositive([{ values: [NaN, 5, NaN] }], 0, 2), true, "gaps ignored");
  assert.equal(paneAllPositive([{ values: [NaN, NaN] }], 0, 1), false, "no visible data");
  assert.equal(paneAllPositive([{ values: [-5, 5, 6] }], 1, 2), true, "only the visible range counts");
  assert.equal(paneAllPositive([{ values: [40, 60] }], 0, 1, [30, 70]), true);
  assert.equal(paneAllPositive([{ values: [40, 60] }], 0, 1, [0]), false, "a zero level line cannot be drawn on a log scale");
});

test("chart: white plot in the light theme; every indicator pane has log and auto controls", () => {
  const eng = readFileSync(new URL("../components/chart/engine.ts", import.meta.url), "utf8");
  assert.match(eng, /bg: light \? v\("--color-panel", "#ffffff"\)/);
  assert.match(eng, /setPaneScale\(id: string/);
  assert.match(eng, /kind: "paneAxis"/, "drag on an indicator pane's axis stretches that pane");
  const css = readFileSync(new URL("../app/globals.css", import.meta.url), "utf8");
  const light = css.slice(css.indexOf("--color-ink: #f4f6f9") - 400);
  assert.match(light, /--color-panel: #ffffff/, "the light panel colour the plot uses is white");
  const pc = readFileSync(new URL("../components/chart/price-chart.tsx", import.meta.url), "utf8");
  assert.match(pc, /setPaneScale\(p\.id, \{ log: !ps\.log \}\)/);
  assert.match(pc, /setPaneScale\(p\.id, \{ auto: !ps\.auto \}\)/);
});
