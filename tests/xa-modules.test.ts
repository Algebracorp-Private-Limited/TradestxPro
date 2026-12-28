// XA.06 module engines: output envelope, causality (no future bars, no repainting), method rules and SDK separation.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { validateOutput, type Bar, type ModuleInput } from "../lib/xchart-suite/engines/envelope.ts";
import { MODULE_ENGINES, cleanParams } from "../lib/xchart-suite/engines/index.ts";
import { chance, xpredictorSetups, xpredictorStats, zonesFor, XP_DEFAULTS } from "../lib/xchart-suite/engines/xpredictor.ts";
import { impulseRules, xwaveCounts, XW_DEFAULTS } from "../lib/xchart-suite/engines/xwave.ts";
import { aggregate, ladder, runXTrend, trendAt } from "../lib/xchart-suite/engines/xtrend.ts";
import { MODULES_DELIVERED, SUITE_PRODUCTS, readinessLabel } from "../lib/xchart-suite/products.ts";

const ROOT = join(import.meta.dirname, "..");
const read = (p: string) => readFileSync(join(ROOT, p), "utf8");
const DAY = 86400;

function series(n: number, seed = 1, step = DAY, start = 1_700_006_400): Bar[] {
  let x = seed, c = 100;
  const rnd = () => ((x = (x * 16807) % 2147483647) / 2147483647);
  return Array.from({ length: n }, (_, i) => {
    const o = c;
    c = Math.max(1, c * (1 + (rnd() - 0.5) * 0.05 + 0.04 * Math.sin(i / 7) / 7));
    return { t: start + i * step, o, h: Math.max(o, c) * (1 + rnd() * 0.01), l: Math.min(o, c) * (1 - rnd() * 0.01), c, v: 1000 + Math.round(rnd() * 500) };
  });
}
/** Bars along straight legs through the given prices, `len` bars per leg (clean, known swings). */
function path(points: number[], len = 8): Bar[] {
  const out: Bar[] = [];
  for (let k = 0; k + 1 < points.length; k++) for (let j = 0; j < len; j++) {
    const c = points[k] + ((points[k + 1] - points[k]) * j) / len;
    out.push({ t: 1_700_006_400 + out.length * DAY, o: c, h: c + 0.2, l: c - 0.2, c, v: 1000 });
  }
  const c = points[points.length - 1];
  out.push({ t: 1_700_006_400 + out.length * DAY, o: c, h: c + 0.2, l: c - 0.2, c, v: 1000 });
  return out;
}
const input = (bars: readonly Bar[], timeframe = "1D"): ModuleInput => ({ instrument: "NSE:TEST", exchange: "NSE", timeframe, source: "synthetic", bars });
/** The same bars with every bar after `k` replaced by unrelated values. */
const scramble = (bars: readonly Bar[], k: number) => bars.map((b, i) => (i <= k ? b : { ...b, o: b.o * 1.7, h: b.h * 1.9, l: b.l * 0.4, c: b.c * 0.6, v: 9 }));

test("every module output carries the full envelope and passes its checks", () => {
  for (const bars of [series(300, 3), series(300, 11), series(80, 5)]) {
    for (const e of Object.values(MODULE_ENGINES)) {
      const inp = input(bars), o = e.run(inp);
      assert.deepEqual(validateOutput(o, inp), [], e.id);
      assert.equal(o.meta.version, e.version);
      assert.equal(o.meta.timestamp, bars[bars.length - 1].t, `${e.id}: timestamp is the last completed bar`);
      for (const k of Object.keys(e.defaults)) assert.ok(k in o.meta.parameters, `${e.id}: parameter ${k} recorded`);
      assert.doesNotMatch(o.headline, /probabilit(y|ies) of|will (rise|fall|reach)|guarantee/i, e.id);
    }
  }
});

test("too little history gives an insufficient state, not numbers", () => {
  for (const e of Object.values(MODULE_ENGINES)) {
    const inp = input(series(30)), o = e.run(inp);
    assert.equal(o.status, "insufficient", e.id);
    assert.equal(o.metrics.length + o.drawings.length, 0, e.id);
    assert.deepEqual(validateOutput(o, inp), [], e.id);
  }
});

test("no future-bar leakage: output at bar k is identical whatever the bars after k are", () => {
  const bars = series(320, 7);
  for (const k of [120, 200, 260]) {
    const a = xpredictorSetups(bars, k), b = xpredictorSetups(scramble(bars, k), k);
    assert.deepEqual(a, b, `xpredictor at ${k}`);
    assert.deepEqual(xwaveCounts(bars, k), xwaveCounts(scramble(bars, k), k), `xwave at ${k}`);
    for (const e of Object.values(MODULE_ENGINES)) {
      const x = e.run(input(bars.slice(0, k + 1))), y = e.run(input(scramble(bars, k).slice(0, k + 1)));
      assert.deepEqual(x, y, `${e.id} at ${k}`);
    }
  }
});

test("no repainting: what was recorded by bar k is unchanged when later bars arrive", () => {
  const bars = series(360, 13);
  const full = xpredictorSetups(bars, bars.length - 1);
  for (const k of [150, 240, 300]) {
    const early = xpredictorSetups(bars, k).filter((s) => s.closedAt !== null);
    for (const s of early) {
      const same = full.find((f) => f.knownAt === s.knownAt && f.b.i === s.b.i && f.b.kind === s.b.kind && f.a.i === s.a.i);
      assert.ok(same, "closed setup still present");
      assert.deepEqual({ ...same, result: { ...same.result!, target: null } }, { ...s, result: { ...s.result!, target: null } }, "closed setup not rewritten");
    }
    const wEarly = xwaveCounts(bars, k), wFull = xwaveCounts(bars, bars.length - 1);
    for (const c of wEarly) {
      const same = wFull.find((f) => f.id === c.id && f.knownAt === c.knownAt);
      assert.ok(same, `count ${c.id} still in history`);
      if (c.state !== "forming") assert.deepEqual(same, c, `ended count ${c.id} not rewritten`);
      else assert.ok(same.endedAt === null || same.endedAt > k, "a count forming at k can only end after k");
    }
  }
});

test("XPredictor: three independent methods, zones need at least two, and the window starts after the swing is known", () => {
  const a0 = { i: 10, price: 120, kind: "high" as const, confirmedAt: 13 }, a = { i: 20, price: 100, kind: "low" as const, confirmedAt: 23 }, b = { i: 30, price: 120, kind: "high" as const, confirmedAt: 33 };
  const prior = [{ i: 5, price: 110, kind: "low" as const, confirmedAt: 8 }];
  const z = zonesFor(a0, a, b, prior, 1, XP_DEFAULTS);
  // 50% retracement (110) and the prior swing low (110) coincide; leg equality gives 120 − 20 = 100 (= A, a prior swing too).
  assert.ok(z.levels.some((l) => l.method === "retracement" && Math.abs(l.price - 110) < 1e-9));
  assert.ok(z.levels.some((l) => l.method === "leg-equality" && Math.abs(l.price - 100) < 1e-9));
  for (const zone of z.zones) assert.ok(zone.methods.length >= XP_DEFAULTS.minMethods);
  assert.ok(z.zones.some((x) => x.lo <= 110 && x.hi >= 110 && x.methods.includes("prior-swing") && x.methods.includes("retracement")));
  assert.ok(z.window && z.window[0] > b.confirmedAt, "window opens after B is confirmed");
  // Statistics and the chance comparison are well formed on real-looking data.
  const st = xpredictorStats(xpredictorSetups(series(400, 21), 399));
  assert.ok(st.zone.n >= 1 && st.zone.share !== null && st.zone.ci && st.zone.ci[0] <= st.zone.share && st.zone.share <= st.zone.ci[1]);
  assert.match(chance(st), /chance|too few/);
});

test("XWave: the hard rules match the Python engine and a clean impulse is confirmed", () => {
  // Same rules as services/quant-engine/app/patterns/chart_ext.py (Elliott impulse candidate).
  assert.deepEqual(impulseRules([100, 110, 104, 125, 118, 132], true), { wave2WithinWave1: true, wave3NotShortest: true, wave4NoOverlap: true, newExtremes: true });
  assert.equal(impulseRules([100, 110, 99, 125, 118, 132], true).wave2WithinWave1, false);
  assert.equal(impulseRules([100, 110, 104, 125, 108, 132], true).wave4NoOverlap, false);
  assert.equal(impulseRules([100, 120, 110, 115, 112, 140], true).wave3NotShortest, false);
  const bars = path([106, 100, 110, 104, 125, 118, 132, 124, 128]);
  const counts = xwaveCounts(bars, bars.length - 1, XW_DEFAULTS);
  const imp = counts.find((c) => c.kind === "impulse");
  assert.ok(imp && imp.state === "confirmed" && imp.bull, "rising impulse confirmed");
  assert.deepEqual(imp.swings.map((s) => s.price), [99.8, 110.2, 103.8, 125.2, 117.8, 132.2]);
  assert.ok(counts.some((c) => c.kind === "waves-1-4" && c.state === "confirmed"), "the forming 1–4 count is recorded as completed");
});

test("XWave: entering wave 1's territory invalidates a forming count, which stays in the history", () => {
  const bars = path([106, 100, 110, 104, 125, 105, 112], 10);
  const counts = xwaveCounts(bars, bars.length - 1, XW_DEFAULTS);
  const c = counts.find((x) => x.kind === "waves-1-3");
  assert.ok(c, "waves 1–3 recorded");
  assert.equal(c.state, "invalidated");
  assert.ok(c.endedAt! > c.knownAt && bars[c.endedAt!].l < 110.2, "ended on the bar that entered wave 1's territory");
  const out = MODULE_ENGINES.xwave.run(input(bars));
  assert.ok(out.observations.some((o) => o.state === "invalidated"));
});

test("XTrend: higher frames use completed periods only, and a neutral outcome is possible", () => {
  const bars = series(300, 9);
  const w = aggregate(bars, (t) => String(Math.floor(t / (7 * DAY))));
  const lastKey = Math.floor(bars[bars.length - 1].t / (7 * DAY));
  assert.ok(w.every((b) => Math.floor(b.t / (7 * DAY)) !== lastKey), "the bucket in progress is dropped");
  assert.equal(w[0].h, Math.max(...bars.filter((b) => Math.floor(b.t / (7 * DAY)) === Math.floor(bars[0].t / (7 * DAY))).map((b) => b.h)));
  assert.deepEqual(ladder("1D")?.frames.map((f) => f.tf), ["1W", "1M"]);
  assert.deepEqual(ladder("5m")?.frames.map((f) => f.tf), ["15m", "1h"]);
  assert.equal(ladder("3M"), null);
  // A flat, directionless market is reported neutral or insufficient, never as a direction.
  const flat = Array.from({ length: 300 }, (_, i) => { const c = 100 + Math.sin(i) * 0.5; return { t: 1_700_006_400 + i * DAY, o: c, h: c + 0.3, l: c - 0.3, c, v: 1000 }; });
  const q = trendAt(flat, "1D").qualification;
  assert.notEqual(q.status, "qualified");
  const o = runXTrend(input(flat));
  assert.match(o.headline, /^(Neutral|Insufficient)/);
  assert.equal(o.meta.validation, "historical-only");
});

test("the registry, the product list and the parameter clamps agree", () => {
  assert.deepEqual([...MODULES_DELIVERED].sort(), Object.keys(MODULE_ENGINES).sort());
  for (const p of SUITE_PRODUCTS) {
    assert.equal(p.delivered.module, MODULES_DELIVERED.includes(p.id), p.id);
    if (p.delivered.module) { assert.equal(p.readiness.code, "S2", `${p.id}: implemented, not yet production verified`); assert.equal(readinessLabel(p), "Available"); }
  }
  const e = MODULE_ENGINES.xpredictor;
  assert.deepEqual(cleanParams(e, { pivot: 99, cluster: -1, minMethods: 2.4, other: 5 }), { ...e.defaults, pivot: 10, cluster: 0.1, minMethods: 2 });
  assert.deepEqual(cleanParams(e, "nope"), e.defaults);
});

test("module engines are SDK-clean and the workspace shows them", () => {
  const files = ["envelope", "index", "xpredictor", "xwave", "xtrend", "xforecast", "xcycle", "xquant", "xscript", "xstrategy", "xmatrix", "xrotation", "xflow", "align"].map((f) => `lib/xchart-suite/engines/${f}.ts`);
  files.push("lib/ta/rotation.ts");
  for (const f of [...files, "lib/intelligence/xi/mtf.ts"]) {
    const src = read(f);
    const imports = [...src.matchAll(/^import[^;]*?from "([^"]+)"/gm)].map((m) => m[1]);
    for (const i of imports) assert.doesNotMatch(i, /^(next|react)|^@\/|brokers?|\/db|postgres|\/ai\/|anthropic|openai|recommend|agent|xalgo/i, `${f} imports ${i}`);
    assert.doesNotMatch(src, /fetch\(|process\.env|localStorage|(?<![\w.])(window|document)\.[a-zA-Z]/, f);
  }
  const ws = read("components/chart/suite/workspace.tsx");
  assert.match(ws, /MODULE_ENGINES\[productId\]/);
  assert.match(ws, /<ModulePanel /);
  assert.match(ws, /data\.bars\.slice\(0, completed\)/, "module engines get completed bars only");
  const panel = read("components/chart/suite/module-panel.tsx");
  for (const k of ["instrument", "exchange", "timeframe", "timestamp", "source", "version", "parameters", "method", "validation", "limitations"]) assert.match(panel, new RegExp(`m\\.${k}`), `panel shows ${k}`);
});
