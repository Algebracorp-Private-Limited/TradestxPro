import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { DRAWING_TYPES } from "../lib/xchart-sdk/drawings/types.ts";
import { DrawingManager, validateStyle } from "../lib/xchart-sdk/drawings/manager.ts";
import { PRO_TOOLS, TOOL_REGISTRY, EXTENSION_TOOL_IDS } from "../lib/xchart-pro/registry.ts";
import { CHANNEL_TOOLS, ANALYTICAL_CHANNELS } from "../lib/xchart-pro/tools/channels.ts";
import { fitChannel, fitOn, channelLifecycle, containment, windowAtr, QUANTILE_MAX_BARS, type CBar, type ChannelMethod } from "../lib/xchart-pro/analytics/channel.ts";
import * as C from "../lib/xchart-pro/analytics/channel-auto.ts";
import { wls, type OBar } from "../lib/xchart-pro/analytics/core.ts";
import { quantileLine } from "../lib/xchart-pro/analytics/trend.ts";
import { validateOverlay } from "../lib/xchart-pro/contracts/overlay.ts";
import { AUTO_CHANNEL_TOOLS } from "../lib/xchart-pro/auto-tools.ts";
import { DRAWING_GROUPS } from "../lib/xchart-pro/workspace.ts";
import { VERIFIED_CAPABILITIES } from "../lib/xchart-pro/contracts/market-data.ts";
import { channelBoundsAt, evaluateAlert, ALERTABLE_TOOLS } from "../lib/xchart-pro/alerts.ts";
import { createDrawingHost } from "../lib/xchart-pro/drawing-host.ts";
import type { DrawingData } from "../lib/xchart-sdk/drawings/types.ts";
import type { Provenance } from "../lib/xchart-pro/contracts/provenance.ts";

const DAY = 86400, T0 = 1_600_000_000 - (1_600_000_000 % DAY);
function rng(seed: number) {
  return () => {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function walk(n: number, seed = 1, drift = 0.05): OBar[] {
  const r = rng(seed), out: OBar[] = [];
  let c = 100, oi = 1e5;
  for (let i = 0; i < n; i++) {
    const o = c;
    c = Math.max(1, o + drift + (r() - 0.5) * 3);
    oi += (r() - 0.45) * 500;
    out.push({ t: T0 + i * DAY, o, h: Math.max(o, c) + r() * 1.5, l: Math.min(o, c) - r() * 1.5, c, v: 1000 + Math.round(r() * 5000), oi });
  }
  return out;
}
const ok = <V>(r: { status: string; value?: V }) => {
  assert.equal(r.status, "ok", JSON.stringify(r));
  return r.value as V;
};
const close = (a: number, b: number, eps = 1e-9, msg = "") => assert.ok(Math.abs(a - b) <= eps * Math.max(1, Math.abs(b)), `${msg} ${a} vs ${b}`);
const METHODS = Object.values(ANALYTICAL_CHANNELS) as ChannelMethod[];

// ------------------------------------------------------------ catalogue
test("channel capabilities 1–18: standard and anchored tools are engine tools; automatic ones are catalogued", () => {
  assert.equal(DRAWING_TYPES.length, 27, "SDK built-in set unchanged; new tools use registerTool");
  for (const id of ["parallel-channel", "regression-channel", ...Object.keys(CHANNEL_TOOLS)]) {
    assert.ok(PRO_TOOLS[id] && TOOL_REGISTRY[id], id);
    assert.equal(TOOL_REGISTRY[id].category, "channels");
    assert.ok(TOOL_REGISTRY[id].alerts.includes("breakout") && ALERTABLE_TOOLS.has(id), id);
  }
  assert.equal(Object.keys(CHANNEL_TOOLS).length, 11);
  for (const id of Object.keys(CHANNEL_TOOLS)) assert.ok(EXTENSION_TOOL_IDS.includes(id));
  assert.deepEqual(new Set(METHODS).size, 9, "nine distinct anchored calculations");
  assert.deepEqual(AUTO_CHANNEL_TOOLS.map((t) => t.number), [10, 15, 16, 17, 18]);
  const slots = new Set(DRAWING_GROUPS.find((g) => g.id === "channels")!.tools.map((s) => s.tool));
  for (const id of [...Object.keys(CHANNEL_TOOLS), ...AUTO_CHANNEL_TOOLS.map((t) => t.id)]) assert.ok(slots.has(id), id);
  assert.deepEqual(AUTO_CHANNEL_TOOLS.filter((t) => !t.requires.every((c) => VERIFIED_CAPABILITIES.has(c))).map((t) => t.number), [16, 17, 18]);
});

test("channel settings are validated style keys", () => {
  validateStyle({ multiplier: 2.5, quantile: 0.05, period: 20, levels: [0.25, 0.75] });
  assert.throws(() => validateStyle({ multiplier: -1 }));
  assert.throws(() => validateStyle({ multiplier: 11 }));
  assert.throws(() => validateStyle({ quantile: 0.5 }));
  assert.throws(() => validateStyle({ period: 1 }));
  assert.throws(() => validateStyle({ period: 14.5 }));
});

// ------------------------------------------------------------ formulas
test("regression channel: OLS centre, population σ of residuals, k multiplier", () => {
  const w: CBar[] = Array.from({ length: 40 }, (_, j) => { const c = 50 + 0.5 * j + (j % 2 ? 1 : -1); return { o: c, h: c + 1, l: c - 1, c }; });
  const ch = ok(fitChannel("regression", w, 100, { multiplier: 3 }));
  // Alternating ±1 residuals around a line: the OLS slope differs slightly from 0.5 because the pattern is not centred; compare with WLS.
  const f = wls(w.map((_, j) => 100 + j), w.map((b) => b.c))!;
  close(ch.mid(120), f.intercept + f.slope * 120);
  const sd = Math.sqrt(w.reduce((s, b, j) => s + (b.c - f.intercept - f.slope * (100 + j)) ** 2, 0) / 40);
  close(ch.upper(120) - ch.mid(120), 3 * sd);
  close(ch.mid(120) - ch.lower(120), 3 * sd);
  assert.ok(Math.abs(sd - 1) < 0.01);
});

test("standard deviation channel: mean ± k sample σ (horizontal)", () => {
  const w: CBar[] = [1, 2, 3, 4, 5].map((c) => ({ o: c, h: c, l: c, c }));
  const ch = ok(fitChannel("stdev", w, 0));
  close(ch.mid(0), 3);
  close(ch.mid(99), 3);
  close(ch.upper(2) - 3, 2 * Math.sqrt(2.5));
});

test("ATR channel: Wilder ATR over the anchored window", () => {
  const w: CBar[] = Array.from({ length: 30 }, (_, j) => ({ o: 100 + j, h: 101 + j, l: 99 + j, c: 100 + j }));
  // TR = max(2, |h − c₋₁| = 2, |l − c₋₁| = 0) = 2 every bar.
  assert.equal(windowAtr(w, 14)[29], 2);
  assert.ok(Number.isNaN(windowAtr(w, 14)[13]) && windowAtr(w, 14)[14] === 2);
  const ch = ok(fitChannel("atr", w, 0, { multiplier: 1.5 }));
  close(ch.upper(10) - ch.mid(10), 3);
  close(ch.mid(10), 110);
  assert.equal(fitChannel("atr", w.slice(0, 10), 0).status, "unavailable");
});

test("quantile channel: τ / median / 1−τ exact lines; ordered; share outside ≈ τ; length cap", () => {
  const bars = walk(400, 5);
  const ch = ok(fitOn("quantile", bars, 50, 399, { quantile: 0.1 }));
  const xs = Array.from({ length: 350 }, (_, j) => 50 + j), ys = xs.map((i) => bars[i].c);
  const lo = quantileLine(xs, ys, 0.1)!;
  close(ch.lower(399), lo.intercept + lo.slope * 399);
  assert.ok(ch.lower(399) <= ch.mid(399) && ch.mid(399) <= ch.upper(399));
  assert.ok(Math.abs((ch.stats.shareBelow as number) - 0.1) <= 0.01 && Math.abs((ch.stats.shareAbove as number) - 0.1) <= 0.01);
  assert.equal(fitOn("quantile", walk(QUANTILE_MAX_BARS + 5), 0, QUANTILE_MAX_BARS + 1).status, "unavailable");
});

test("adaptive channel: straight path → ER 1, half-life 5, zero width", () => {
  const w: CBar[] = Array.from({ length: 60 }, (_, j) => ({ o: 10 + j, h: 10 + j, l: 10 + j, c: 10 + j }));
  const ch = ok(fitChannel("adaptive", w, 0));
  assert.equal(ch.stats.efficiencyRatio, 1);
  assert.equal(ch.stats.halfLife, 5);
  close(ch.mid(59), 69);
  close(ch.upper(59), 69, 1e-6);
});

test("volume-weighted channel: WLS of typical price by volume; unavailable without volume", () => {
  const bars = walk(120, 3);
  const ch = ok(fitOn("volume", bars, 20, 119));
  const xs = Array.from({ length: 100 }, (_, j) => 20 + j), f = wls(xs, xs.map((i) => (bars[i].h + bars[i].l + bars[i].c) / 3), xs.map((i) => bars[i].v!))!;
  close(ch.mid(119), f.intercept + f.slope * 119, 1e-9);
  const u = fitOn("volume", bars.map((b) => ({ ...b, v: undefined })), 20, 119);
  assert.equal(u.status, "unavailable");
});

test("VWAP deviation channel: cumulative anchored VWAP and volume-weighted σ at every bar (independent recomputation)", () => {
  const bars = walk(80, 8);
  const ch = ok(fitOn("vwap", bars, 10, 79, { multiplier: 1 }));
  for (const i of [10, 25, 79]) {
    let sv = 0, spv = 0;
    for (let j = 10; j <= i; j++) { const tp = (bars[j].h + bars[j].l + bars[j].c) / 3; sv += bars[j].v!; spv += tp * bars[j].v!; }
    const vwap = spv / sv;
    let s2 = 0;
    for (let j = 10; j <= i; j++) { const tp = (bars[j].h + bars[j].l + bars[j].c) / 3; s2 += bars[j].v! * (tp - vwap) ** 2; }
    close(ch.mid(i), vwap, 1e-9, `vwap@${i}`);
    close(ch.upper(i) - ch.mid(i), Math.sqrt(s2 / sv), 1e-6, `σ@${i}`);
  }
  assert.ok(Number.isNaN(ch.mid(80)), "a curve channel does not exist after its window");
});

test("Keltner drawing: EMA seeded with SMA, ± k·Wilder ATR(10), computed from the anchored window only", () => {
  const bars = walk(90, 12);
  const n = 20, from = 30, to = 89;
  const ch = ok(fitOn("keltner", bars, from, to, { period: n, multiplier: 1.5 }));
  let ema = 0;
  for (let j = from; j < from + n; j++) ema += bars[j].c / n;
  for (let j = from + n; j <= to; j++) ema = (2 / (n + 1)) * bars[j].c + (1 - 2 / (n + 1)) * ema;
  let atr = 0;
  for (let j = from + 1; j <= from + 10; j++) atr += Math.max(bars[j].h - bars[j].l, Math.abs(bars[j].h - bars[j - 1].c), Math.abs(bars[j].l - bars[j - 1].c)) / 10;
  for (let j = from + 11; j <= to; j++) atr = (atr * 9 + Math.max(bars[j].h - bars[j].l, Math.abs(bars[j].h - bars[j - 1].c), Math.abs(bars[j].l - bars[j - 1].c))) / 10;
  close(ch.mid(to), ema, 1e-9);
  close(ch.upper(to) - ch.mid(to), 1.5 * atr, 1e-9);
  assert.equal(ch.definedFrom, from + n - 1);
});

test("Donchian range: highest high / lowest low of the anchored range", () => {
  const bars = walk(60, 2);
  const ch = ok(fitOn("donchian", bars, 10, 40));
  assert.equal(ch.upper(25), Math.max(...bars.slice(10, 41).map((b) => b.h)));
  assert.equal(ch.lower(25), Math.min(...bars.slice(10, 41).map((b) => b.l)));
  close(ch.mid(25), (ch.upper(25) + ch.lower(25)) / 2);
});

test("volatility-adjusted channel: EWMA(0.94) σ recursion, width varies bar by bar", () => {
  const bars = walk(120, 4);
  const from = 0, to = 119, per = 20, k = 2;
  const ch = ok(fitOn("volatility", bars, from, to, { period: per, multiplier: k }));
  let v = 0;
  for (let j = 1; j <= 20; j++) v += Math.log(bars[j].c / bars[j - 1].c) ** 2;
  v /= 20;
  for (let j = 21; j <= to; j++) v = 0.94 * v + 0.06 * Math.log(bars[j].c / bars[j - 1].c) ** 2;
  close(ch.upper(to) - ch.mid(to), k * Math.sqrt(v) * Math.sqrt(per) * ch.mid(to), 1e-9);
  const widths = [40, 80, 119].map((i) => (ch.upper(i) - ch.lower(i)) / ch.mid(i));
  assert.ok(new Set(widths.map((x) => x.toFixed(6))).size === 3, "time-varying width");
});

test("every anchored method reads only the anchored window (identical result with later bars changed)", () => {
  const bars = walk(300, 21);
  const altered = bars.map((b, i) => (i > 200 ? { ...b, o: b.o * 2, h: b.h * 2, l: b.l * 2, c: b.c * 2, v: 1 } : b));
  for (const m of [...METHODS, "regression" as const]) {
    const a = fitOn(m, bars, 50, 200), b = fitOn(m, altered, 50, 200), c = fitOn(m, bars.slice(0, 201), 50, 200);
    const sig = (r: typeof a) => (r.status === "ok" ? JSON.stringify([r.value.stats, [60, 120, 200].map((i) => [r.value.upper(i), r.value.lower(i), r.value.mid(i)])]) : JSON.stringify(r));
    assert.equal(sig(a), sig(b), m);
    assert.equal(sig(a), sig(c), m);
  }
});

// ------------------------------------------------------------ cross-validation against the Python quant service
const PY = resolve("services/quant-engine/.venv/bin/python");
test("cross-validation: OLS / WLS match the quant-engine regression service; quantile loss ≤ statsmodels QuantReg", { skip: !existsSync(PY) && "quant-engine venv not installed" }, () => {
  const bars = walk(200, 31);
  const from = 20, to = 199, xs = Array.from({ length: to - from + 1 }, (_, j) => from + j);
  const reg = ok(fitOn("regression", bars, from, to)), vol = ok(fitOn("volume", bars, from, to));
  const input = JSON.stringify({ x: xs, c: xs.map((i) => bars[i].c), tp: xs.map((i) => (bars[i].h + bars[i].l + bars[i].c) / 3), v: xs.map((i) => bars[i].v), taus: [0.1, 0.5, 0.9] });
  const script = `
import sys, json
sys.path.insert(0, ".")
import numpy as np
from app.stats.regression import regression
from statsmodels.regression.quantile_regression import QuantReg
import statsmodels.api as sm
d = json.load(sys.stdin)
o = regression(d["c"], {"t": d["x"]})
w = regression(d["tp"], {"t": d["x"]}, method="wls", weights=d["v"])
X = sm.add_constant(np.array(d["x"], float)); y = np.array(d["c"], float)
q = []
for tau in d["taus"]:
    p = QuantReg(y, X).fit(q=tau, max_iter=5000).params
    r = y - X @ p
    q.append(float(np.sum(np.where(r >= 0, tau * r, (tau - 1) * r))))
print(json.dumps({"ols": o, "wls": w, "qloss": q}, default=float))
`;
  const out = spawnSync(PY, ["-c", script], { cwd: "services/quant-engine", input, encoding: "utf8", timeout: 120_000 });
  assert.equal(out.status, 0, out.stderr);
  const res = JSON.parse(out.stdout);
  const coef = (r: { coefficients?: { name: string; estimate: number }[]; params?: Record<string, number> }, name: string) => {
    if (r.coefficients) return r.coefficients.find((c) => c.name === name)!.estimate;
    return (r.params as Record<string, number>)[name];
  };
  const slope = coef(res.ols, "t"), icpt = coef(res.ols, "const");
  close(reg.stats.slopePerBar as number, slope, 1e-6, "OLS slope");
  close(reg.mid(to), icpt + slope * to, 1e-6, "OLS fitted value");
  close(reg.stats.r2 as number, res.ols.rSquared, 1e-6, "R²");
  const n = xs.length;
  close((reg.stats.sigma as number) * Math.sqrt(n / (n - 2)), res.ols.residualStd, 1e-5, "population σ ↔ df-corrected residual std");
  close(vol.mid(to), coef(res.wls, "const") + coef(res.wls, "t") * to, 1e-6, "WLS fitted value");
  [0.1, 0.5, 0.9].forEach((tau, k) => {
    const ql = quantileLine(xs, xs.map((i) => bars[i].c), tau)!;
    assert.ok(ql.loss <= res.qloss[k] + 1e-6 * Math.max(1, res.qloss[k]), `τ ${tau}: exact ${ql.loss} vs statsmodels ${res.qloss[k]}`);
    assert.ok(ql.loss >= res.qloss[k] - 1e-3 * Math.max(1, res.qloss[k]), `τ ${tau}: statsmodels should be near-optimal`);
  });
});

// ------------------------------------------------------------ lifecycle and historical test
function rangeThenBreak(): OBar[] {
  const cs: number[] = [];
  for (let i = 0; i < 60; i++) cs.push(100 + 4 * Math.sin(i / 3));
  for (let i = 0; i < 6; i++) cs.push(108 + i);           // breakout
  cs.push(104.6, 112, 113);                                  // retest of the upper boundary, then continue
  return cs.map((c, i) => ({ t: T0 + i * DAY, o: i ? cs[i - 1] : c, h: Math.max(c, i ? cs[i - 1] : c) + 0.3, l: Math.min(c, i ? cs[i - 1] : c) - 0.3, c, v: 1000 }));
}

test("channel lifecycle: touches, confirmed breakout, retest; failure; containment in and out of sample", () => {
  const bars = rangeThenBreak();
  const ch = ok(fitOn("donchian", bars, 0, 59));
  const life = channelLifecycle(bars, ch, 59, bars.length - 1, 0.2, 2);
  assert.equal(life.breakoutAt, 61, "two closes above the upper boundary + tol: bars 60 and 61");
  assert.equal(life.breakdownAt, null);
  assert.equal(life.retestAt, 66);
  assert.equal(life.failAt, null);
  const fail = [...bars.slice(0, 62), { ...bars[62], c: 100, l: 99, h: 101 }];
  assert.equal(channelLifecycle(fail, ch, 59, fail.length - 1, 0.2, 2).failAt, 62);
  const ins = containment(bars, ch, 0, 59), oos = containment(bars, ch, 60, bars.length - 1);
  assert.equal(ins.share, 1);
  assert.ok((oos.share as number) < 0.5);
});

// ------------------------------------------------------------ automatic channels
test("OI-confirmed channel: unavailable without OI; conventional reading only", () => {
  const bars = walk(150, 6, 0.2);
  assert.equal(C.oiConfirmedChannel(bars.map((b) => ({ ...b, oi: undefined })), 149).status, "unavailable");
  const up = ok(C.oiConfirmedChannel(bars.map((b, i) => ({ ...b, oi: 1e5 + i * 1e3 })), 149));
  assert.equal(up.stats.reading, "long build-up");
  assert.equal(up.stats.oiConfirmed, true);
  assert.equal(up.drawings[0].type, "regression-channel");
  assert.ok(!/dealer position|market maker/i.test(JSON.stringify(up.drawings)));
  assert.deepEqual(validateOverlay(up.overlay), []);
});

test("multi-timeframe channel: completed groups only, confirmed at the last group's close, causal", () => {
  const bars = walk(403, 9, 0.1);
  const full = C.mtfChannel(bars, 402);
  const r = ok(full);
  assert.equal(r.stats.groups, 30);
  const ct = (r.overlay.confirmationTime! - T0) / DAY;
  assert.equal(ct, 399, "bars 400–402 form an incomplete 5× group and are excluded");
  assert.deepEqual(validateOverlay(r.overlay), []);
  const altered = [...bars.slice(0, 403), ...walk(40, 77, -3).map((b, i) => ({ ...b, t: bars[402].t + (i + 1) * DAY }))];
  assert.equal(JSON.stringify(C.mtfChannel(altered, 402)), JSON.stringify(full));
  assert.equal(C.mtfChannel(bars, 40).status, "unavailable");
});

test("liquidity / order-flow channels unavailable; gamma channel needs a valid chain and stays unsigned", () => {
  assert.equal(C.liquidityChannel().status, "unavailable");
  const of = C.orderFlowChannel();
  assert.equal(of.status, "unavailable");
  const bars = walk(150, 13);
  assert.equal(C.gammaChannel(bars, 149).status, "unavailable");
  const reg = ok(fitOn("regression", bars, 50, 149));
  const prov: Provenance = { provider: "test", instrument: "X", exchange: "NSE", exchangeTime: bars[149].t, receiptTime: bars[149].t, quality: "verified", freshness: "eod", entitlement: "public-eod", nature: "observed", missing: [] };
  const chain = { provenance: prov, spot: bars[149].c, multiplier: 50, strikes: [{ strike: Math.round(reg.upper(149)), callGamma: 0.02, putGamma: 0.01, callOI: 1e5, putOI: 5e4 }, { strike: 1, callGamma: 1e-4, putGamma: 1e-4, callOI: 1, putOI: 1 }] };
  const g = ok(C.gammaChannel(bars, 149, chain, { nearAtr: 2 }));
  assert.equal(g.stats.confluence, true);
  assert.deepEqual(validateOverlay(g.overlay), []);
  assert.ok(!/bullish|bearish|dealer position/i.test(JSON.stringify(g.drawings)));
});

test("automatic channel catalogue runs causally on every tool", () => {
  const bars = walk(420, 17);
  const asOf = 380, trunc = bars.slice(0, asOf + 1);
  for (const t of AUTO_CHANNEL_TOOLS) {
    assert.equal(JSON.stringify(t.run(bars, asOf)), JSON.stringify(t.run(trunc, asOf)), t.id);
    for (const o of t.run(bars, asOf).overlays) assert.deepEqual(validateOverlay(o), [], t.id);
  }
});

// ------------------------------------------------------------ alerts
test("alerts: breakout / breakdown on geometric and fitted channels; fitted alerts never use later bars", () => {
  const idx = (t: number) => t;
  const d = (type: string, pts: [number, number][], style = {}): DrawingData => ({ id: "c", type, points: pts.map(([time, price]) => ({ time, price })), style, locked: false, visible: true });
  const b = (t: number, c: number) => ({ t, h: c + 1, l: c - 1, c });
  const par = d("parallel-channel", [[0, 100], [10, 110], [0, 90]], { extendRight: true });
  assert.deepEqual(channelBoundsAt(par, 20, idx), { upper: 120, lower: 110 });
  assert.deepEqual(evaluateAlert(par, b(19, 118), b(20, 121), idx).map((e) => e.kind), ["breakout"]);
  assert.deepEqual(evaluateAlert(par, b(19, 112), b(20, 109), idx).map((e) => e.kind), ["breakdown"]);
  assert.deepEqual(evaluateAlert(d("parallel-channel", [[0, 100], [10, 110], [0, 90]]), b(19, 118), b(20, 121), idx), [], "not extended");
  const flat = d("flat-channel", [[0, 100], [10, 110], [5, 95]]);
  assert.deepEqual(channelBoundsAt(flat, 5, idx), { upper: 105, lower: 95 });
  const dis = d("disjoint-channel", [[0, 100], [10, 120], [0, 90], [10, 95]]);
  assert.deepEqual(channelBoundsAt(dis, 10, idx), { upper: 120, lower: 95 });
  // Fitted Donchian with the right anchor in the future: the upper boundary at bar i uses highs up to i only.
  const bars = rangeThenBreak().map((x, i) => ({ ...x, t: i }));
  const don = d("donchian-channel", [[0, 0], [500, 0]]);
  const at59 = channelBoundsAt(don, 59, idx, bars)!;
  assert.equal(at59.upper, Math.max(...bars.slice(0, 60).map((x) => x.h)));
  const ev = evaluateAlert(don, bars[59], bars[60], idx, bars);
  assert.deepEqual(ev, [], "an anchored range that keeps growing contains its newest bar, so no breakout");
  const fixed = d("donchian-channel", [[0, 0], [59, 0]], { extendRight: true });
  assert.deepEqual(evaluateAlert(fixed, bars[59], bars[60], idx, bars).map((e) => e.kind), ["breakout"]);
});

// ------------------------------------------------------------ rendering on the single engine
test("every channel tool renders and hit-tests on the engine; non-linear scale uses exact price mapping; unavailable is drawn as such", () => {
  const bars = walk(120, 25);
  const yOf = (p: number) => 400 - 120 * Math.log(p / 50); // log scale
  const geo = { xOfIndex: (i: number) => i * 5, getPlotWidth: () => 600, getPanes: () => [{ id: "main", top: 0, height: 400 }], priceToY: yOf, yToPrice: (y: number) => 50 * Math.exp((400 - y) / 120), requestRedraw() {} };
  const host = (bs: OBar[]) => new DrawingManager(createDrawingHost({ engine: () => geo, bars: () => bs, fmt: (p) => p.toFixed(2), timeLabel: String, emit() {} }));
  const m = host(bars);
  for (const id of EXTENSION_TOOL_IDS) m.registerTool(id, PRO_TOOLS[id]);
  const pt = (i: number, p = 100) => ({ time: bars[i].t, price: p });
  const ids: Record<string, string> = {};
  for (const id of Object.keys(ANALYTICAL_CHANNELS)) ids[id] = m.add({ type: id, points: [pt(20), pt(100)], style: { priceLabels: true, levels: [0.25] } }).id;
  ids.flat = m.add({ type: "flat-channel", points: [pt(10, 100), pt(40, 110), pt(10, 95)] }).id;
  ids.dis = m.add({ type: "disjoint-channel", points: [pt(10, 100), pt(40, 110), pt(10, 95), pt(40, 97)] }).id;
  const calls: string[] = [];
  const ctx = new Proxy({}, { get: (_t, k) => (k === "measureText" ? () => ({ width: 10 }) : ["fillText", "lineTo", "moveTo"].includes(String(k)) ? (...a: unknown[]) => calls.push(`${String(k)}:${a.join(",")}`) : () => {}), set: () => true }) as unknown as CanvasRenderingContext2D;
  m.layer().draw({ ctx, theme: { draw: "#fff", text: "#fff", bg: "#000", select: "#f00" } as never, pane: { id: "main", top: 0, height: 400, width: 600 }, from: 0, to: 119, spacing: 5, barCount: 120, xOfIndex: geo.xOfIndex, indexOfX: (x) => x / 5, yOfPrice: yOf, priceOfY: geo.yToPrice, bar: (i) => bars[i] as never, axisLabel() {} });
  const texts = calls.filter((c) => c.startsWith("fillText")).join("|");
  for (const s of ["×ATR(14)", "mean ±2σ", "q10/q50/q90", "adaptive", "volume-weighted", "anchored VWAP", "EMA(20)", "range 81 bars", "EWMA σ"]) assert.ok(texts.includes(s), s);
  assert.ok(!texts.includes("Unavailable"));
  // The Donchian upper boundary is drawn at yOf(max high) under the log mapping (exact inverse, not linear interpolation).
  const hi = Math.max(...bars.slice(20, 101).map((b) => b.h));
  assert.ok(calls.some((c) => c.startsWith("lineTo:500,") && Math.abs(Number(c.split(",")[1]) - yOf(hi)) < 1e-6));
  assert.ok(texts.includes(hi.toFixed(2)), "price label uses priceOf(yOf(p)) = p");
  // Hit inside the Donchian body at bar 60.
  const mid = (hi + Math.min(...bars.slice(20, 101).map((b) => b.l))) / 2;
  assert.ok(m.hitTest(300, yOf(mid)), "body hit");
  // Without volume the volume/VWAP channels show an explicit unavailable state.
  const m2 = host(bars.map((b) => ({ ...b, v: undefined })));
  for (const id of EXTENSION_TOOL_IDS) m2.registerTool(id, PRO_TOOLS[id]);
  m2.add({ type: "vwap-channel", points: [pt(20), pt(100)] });
  calls.length = 0;
  m2.layer().draw({ ctx, theme: { draw: "#fff", text: "#fff", bg: "#000", select: "#f00" } as never, pane: { id: "main", top: 0, height: 400, width: 600 }, from: 0, to: 119, spacing: 5, barCount: 120, xOfIndex: geo.xOfIndex, indexOfX: (x) => x / 5, yOfPrice: yOf, priceOfY: geo.yToPrice, bar: (i) => bars[i] as never, axisLabel() {} });
  assert.match(calls.filter((c) => c.startsWith("fillText")).join("|"), /Unavailable: Volume is missing/);
  // Serialisation keeps the channel settings.
  m.patch(ids["atr-channel"], { style: { multiplier: 3, period: 10 } });
  const saved = m.serialize().find((x) => x.id === ids["atr-channel"])!;
  assert.equal(saved.style.multiplier, 3);
  assert.equal(saved.style.period, 10);
});
