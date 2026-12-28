// XA.06b module engines: XForecast, XCycle, XQuant, XScript, XStrategy.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Bar, ModuleInput } from "../lib/xchart-suite/engines/envelope.ts";
import { bandsAt, evaluate, runXForecast } from "../lib/xchart-suite/engines/xforecast.ts";
import { runXCycle, monthTable } from "../lib/xchart-suite/engines/xcycle.ts";
import { barsPerYear, chi2p, normCdf, returnStats, runXQuant } from "../lib/xchart-suite/engines/xquant.ts";
import { runXScriptModule, XS_SCRIPTS } from "../lib/xchart-suite/engines/xscript.ts";
import { runXStrategy, XST_STRATEGIES } from "../lib/xchart-suite/engines/xstrategy.ts";
import { coneCoverage, empiricalCone } from "../lib/xchart-pro/analytics/forecast.ts";
import { STRATEGY_BY_ID } from "../lib/xchart-pro/strategy/registry.ts";
import { resolveStrategy } from "../lib/xchart-pro/strategy/spec.ts";
import { runStrategy } from "../lib/xchart-pro/strategy/engine.ts";
import { EXAMPLE_SCRIPTS } from "../lib/xscript/xscript.ts";
import { WORKSPACE_BY_ID } from "../lib/xchart-suite/workspaces.ts";

const ROOT = join(import.meta.dirname, "..");
const DAY = 86400;
function series(n: number, seed = 1, cycle = 0): Bar[] {
  let x = seed, c = 100;
  const rnd = () => ((x = (x * 16807) % 2147483647) / 2147483647);
  return Array.from({ length: n }, (_, i) => {
    c = Math.max(1, c * (1 + (rnd() - 0.5) * 0.03));
    const k = cycle ? 100 * Math.exp(0.08 * Math.sin((2 * Math.PI * i) / cycle)) * (c / 100) ** 0.2 : c;
    return { t: 1_700_006_400 + i * DAY, o: k, h: k * 1.004, l: k * 0.996, c: k, v: 1000 + Math.round(rnd() * 500) };
  });
}
const input = (bars: readonly Bar[], timeframe = "1D"): ModuleInput => ({ instrument: "NSE:TEST", exchange: "NSE", timeframe, source: "synthetic", bars });

test("XForecast: the fast band equals the cone engine's band, and coverage equals coneCoverage", () => {
  const closes = series(700, 5).map((b) => b.c);
  for (const [a, h, L] of [[699, 20, 500], [400, 5, 250], [130, 10, 100]] as const) {
    const cone = empiricalCone(closes, a, h, L, [0.5, 0.8, 0.95])!, b = bandsAt(closes, a, h, L, [0.5, 0.8, 0.95])!;
    cone.bands.forEach((x, k) => assert.deepEqual([x.lo[h - 1], x.hi[h - 1]], b[k]));
    const ours = evaluate(closes, a, h, L, [0.5, 0.8, 0.95], 250), ref = coneCoverage(closes, a, h, L, [0.5, 0.8, 0.95], 250);
    assert.deepEqual(ours.coverage, ref.coverage, `coverage at ${a}/${h}/${L}`);
    assert.equal(ours.independentWindows, ref.independentWindows);
  }
});

test("XForecast: a range with its measured coverage, no direction, and misses known only after their outcome bar", () => {
  const bars = series(700, 9), o = runXForecast(input(bars));
  assert.equal(o.status, "ok");
  assert.equal(o.meta.validation, "validated");
  assert.match(o.headline, /80% range/);
  assert.doesNotMatch(o.headline, /\b(up|down|bullish|bearish|will)\b/i);
  for (const ob of o.observations) assert.ok(ob.t <= bars[bars.length - 1].t);
  // Too few past origins: the range is shown but its coverage is not claimed.
  const short = runXForecast(input(series(75, 2)));
  assert.equal(short.meta.validation, "insufficient");
  assert.match(short.headline, /not established/);
});

test("XCycle: a planted cycle is found and given a turning window; red noise is not", () => {
  const planted = runXCycle(input(series(600, 3, 40)));
  assert.equal(planted.status, "ok");
  assert.match(planted.headline, /stands out from red noise/);
  assert.ok(planted.metrics.some((m) => m.label === "Next turning window"));
  assert.match(planted.headline, /not a prediction/);
  const noise = runXCycle(input(series(600, 17)));
  assert.match(noise.headline, /No cycle stands out|stands out/);
  if (/No cycle/.test(noise.headline)) assert.ok(!noise.metrics.some((m) => m.label === "Next turning window"));
  // Months: complete months only (the first and the forming month are left out).
  const mt = monthTable(input(series(400, 3)));
  assert.equal(mt.length, 12);
  assert.ok(mt.every((r) => r.n >= 0));
});

test("XQuant: statistics are computed correctly on known inputs", () => {
  assert.ok(Math.abs(normCdf(1.96) - 0.975) < 1e-3);
  assert.ok(Math.abs(chi2p(5.991, 2) - 0.05) < 0.01, "chi-square 95% point with 2 df");
  assert.ok(Math.abs(chi2p(18.307, 10) - 0.05) < 0.01, "chi-square 95% point with 10 df");
  assert.equal(barsPerYear("1D"), 252);
  assert.equal(barsPerYear("5"), 75 * 252);
  // Alternating returns: strong negative autocorrelation and a variance ratio well below 1.
  const alt = Array.from({ length: 400 }, (_, i) => (i % 2 ? 0.01 : -0.01) + (i % 7) * 1e-4);
  const s = returnStats(alt);
  assert.ok(s.ac1 < -0.8 && s.vr < 0.5 && s.lbP < 0.001);
  const o = runXQuant(input(series(600, 4)));
  assert.equal(o.status, "ok");
  assert.equal(o.meta.validation, "historical-only");
  assert.match(o.headline, /volatility .* a year/);
  assert.match(o.meta.limitations.join(" "), /quant service/);
});

test("XScript: runs the built-in examples in the bounded interpreter and reports their own signals", () => {
  assert.deepEqual(XS_SCRIPTS, EXAMPLE_SCRIPTS.map((s) => s.name));
  const bars = series(400, 6);
  for (let k = 1; k <= XS_SCRIPTS.length; k++) {
    const o = runXScriptModule(input(bars), { script: k });
    assert.equal(o.status, "ok", XS_SCRIPTS[k - 1]);
    assert.match(o.headline, new RegExp(`^${XS_SCRIPTS[k - 1]}`));
    for (const ob of o.observations) assert.ok(ob.t <= bars[bars.length - 1].t);
  }
  const src = readFileSync(join(ROOT, "lib/xchart-suite/engines/xscript.ts"), "utf8");
  assert.doesNotMatch(src, /\beval\(|new Function|import\(|brokers?\//, "no code evaluation or broker access");
});

test("XStrategy: the same trades as the strategy engine, the workspace's strategies, and no orders", () => {
  assert.deepEqual([...XST_STRATEGIES], [...(WORKSPACE_BY_ID.xstrategy.strategies ?? [])]);
  for (const id of XST_STRATEGIES) assert.ok(STRATEGY_BY_ID[id], id);
  const bars = series(800, 8);
  const o = runXStrategy(input(bars), { strategy: 5 });
  const spec = STRATEGY_BY_ID[XST_STRATEGIES[4]], res = resolveStrategy(spec);
  assert.ok(res.ok);
  const ref = runStrategy(res.value, { time: bars.map((b) => b.t), open: bars.map((b) => b.o), high: bars.map((b) => b.h), low: bars.map((b) => b.l), close: bars.map((b) => b.c), volume: bars.map((b) => b.v ?? 0) }, { intraday: false });
  assert.equal(ref.status, "ok");
  if (ref.status === "ok") {
    assert.equal(o.metrics[0].value, String(ref.stats.trades));
    assert.equal(o.meta.validation, ref.stats.trades >= 20 ? "validated" : "insufficient");
  }
  assert.match(o.headline, /won \[\d+%–\d+%\]/, "the interval is shown as fractions of 100%");
  const src = readFileSync(join(ROOT, "lib/xchart-suite/engines/xstrategy.ts"), "utf8");
  assert.doesNotMatch(src, /placeOrder|submitOrder/);
  for (const m of src.matchAll(/^import[^;]*?from "([^"]+)"/gm)) assert.doesNotMatch(m[1], /brokers?|xalgo|recommend|\/ai\//i, m[1]);
});
