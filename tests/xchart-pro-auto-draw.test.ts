import { test } from "node:test";
import assert from "node:assert/strict";
import { AUTO_DRAW_BY_ID, AUTO_DRAW_IDS, AUTO_DRAW_ITEMS, equalExtremes, moduleDiff, autoBreakoutLevels, autoLiquidityZones, autoParallelChannel, autoRegressionChannel, autoVolumeProfileLevels, itemAvailability } from "../lib/xchart-pro/autodraw/catalog.ts";
import {
  AUTO_DRAW_KEY, DEFAULT_AUTO_DRAW, EMPTY_STORE, MAX_OVERRIDES, applyToAll, followShared, keepForSymbol, labelPlan, restoreDefaults, sanitizeAutoDraw, sanitizeStore, saveEdit, settingsFor,
} from "../lib/xchart-pro/autodraw/settings.ts";
import { AUTO_TOOL_BY_ID } from "../lib/xchart-pro/auto-tools.ts";
import { lineAt, type OBar } from "../lib/xchart-pro/analytics/core.ts";
import { volumeProfile } from "../lib/xchart-pro/analytics/volume-profile.ts";
import { DrawingManager } from "../lib/xchart-sdk/drawings/manager.ts";
import { EXTENSION_TOOL_IDS, PRO_TOOLS } from "../lib/xchart-pro/registry.ts";
import { createDrawingHost } from "../lib/xchart-pro/drawing-host.ts";
import { TOP_MENUS, WORKSPACE_ACTIONS } from "../lib/xchart-pro/workspace.ts";
import { autoDrawManager, editableCopies } from "../lib/xchart-pro/autodraw/host.ts";
import { readFileSync } from "node:fs";

/** Deterministic trending, oscillating series with volume (daily spacing). */
function series(n = 420, seed = 7, volume = true): OBar[] {
  let s = seed;
  const rnd = () => ((s = (s * 1103515245 + 12345) % 2147483648) / 2147483648);
  const out: OBar[] = [];
  let c = 1000;
  for (let i = 0; i < n; i++) {
    const o = c;
    c = o + Math.sin(i / 9) * 6 + (rnd() - 0.48) * 14;
    const h = Math.max(o, c) + rnd() * 6, l = Math.min(o, c) - rnd() * 6;
    out.push({ t: 1_700_000_000 + i * 86400, o, h, l, c, ...(volume ? { v: Math.round(100000 + rnd() * 50000) } : {}) });
  }
  return out;
}
const BARS = series();
const ASOF = BARS.length - 1;

function manager(bars: readonly OBar[]) {
  const m = new DrawingManager({ ...createDrawingHost({ engine: () => null, bars: () => bars, fmt: (p) => p.toFixed(2), timeLabel: String, emit: () => {} }), redraw: () => {} });
  for (const id of EXTENSION_TOOL_IDS) m.registerTool(id, PRO_TOOLS[id]);
  return m;
}

test("catalogue: exactly the seventeen Addendum D entries, each documented and mapped to one mechanism", () => {
  assert.equal(AUTO_DRAW_ITEMS.length, 17);
  assert.deepEqual(AUTO_DRAW_ITEMS.map((i) => i.id).sort(), [...AUTO_DRAW_IDS].sort());
  assert.deepEqual(AUTO_DRAW_ITEMS.map((i) => i.name).sort(), [
    "Anchored VWAP", "Automatic Fibonacci extension", "Automatic Fibonacci retracement", "Automatic Pitchfork", "Automatic trendlines", "Breakout levels",
    "Fibonacci confluence", "Gamma Exposure levels", "Liquidity zones", "OI concentration zones", "Parallel channels", "Regression channels",
    "Supply and demand zones", "Support and resistance", "Volume profile levels", "XFrame levels", "XSmart Zones",
  ]);
  for (const it of AUTO_DRAW_ITEMS) {
    for (const k of ["engine", "data", "methodology", "limits"] as const) assert.ok(it[k].length > 10, `${it.id}.${k}`);
    assert.ok(it.requires.includes("ohlcv"), it.id);
    assert.equal(it.kind === "drawing", typeof it.run === "function", it.id);
    assert.equal(it.kind === "module", typeof it.module === "string", it.id);
  }
  // Each module is switched by exactly one entry.
  const mods = AUTO_DRAW_ITEMS.filter((i) => i.kind === "module").map((i) => i.module);
  assert.equal(new Set(mods).size, mods.length);
});

test("honest wording: derivative and liquidity entries state what they are not", () => {
  assert.match(AUTO_DRAW_BY_ID["gamma-levels"].limits, /not actual dealer positioning/);
  assert.match(AUTO_DRAW_BY_ID["oi-concentration"].limits, /does not show who holds them or dealer positioning/);
  assert.match(AUTO_DRAW_BY_ID["liquidity-zones"].limits, /not observed liquidity/);
  for (const it of AUTO_DRAW_ITEMS) assert.doesNotMatch(`${it.methodology} ${it.limits}`, /probability of profit|win rate|guarantee/i, it.id);
});

test("every drawing entry produces specs the shared drawing engine accepts, anchored no later than the evaluation bar", () => {
  const m = manager(BARS);
  let total = 0;
  for (const it of AUTO_DRAW_ITEMS.filter((i) => i.run)) {
    const r = it.run!(BARS, ASOF);
    assert.ok(r.drawings.length + r.unavailable.length > 0, it.id);
    for (const d of r.drawings) {
      assert.doesNotThrow(() => m.add({ ...d, locked: true }, false), `${it.id}: ${d.type}`);
      for (const p of d.points) assert.ok(p.time <= BARS[ASOF].t && Number.isFinite(p.price), `${it.id} anchor after the evaluation bar`);
      total++;
    }
  }
  assert.ok(total >= 15, `expected drawings on the synthetic series, got ${total}`);
});

test("no future-bar leakage: output at bar i is identical with and without the bars after i (no repaint)", () => {
  for (const asOf of [180, 260, 340]) {
    const cut = BARS.slice(0, asOf + 1);
    for (const it of AUTO_DRAW_ITEMS.filter((i) => i.run)) {
      assert.deepEqual(JSON.parse(JSON.stringify(it.run!(BARS, asOf))), JSON.parse(JSON.stringify(it.run!(cut, asOf))), `${it.id} at ${asOf}`);
    }
  }
});

test("reuse, not duplication: catalogue entries return exactly what the existing automatic tools return", () => {
  const same = (id: string, tools: string[]) => {
    const got = AUTO_DRAW_BY_ID[id as keyof typeof AUTO_DRAW_BY_ID].run!(BARS, ASOF);
    assert.deepEqual(got.drawings, tools.flatMap((t) => AUTO_TOOL_BY_ID[t].run(BARS, ASOF).drawings), id);
  };
  same("trendlines", ["auto-swing-trendline"]);
  same("support-resistance", ["auto-support-zone", "auto-resistance-zone"]);
  same("supply-demand", ["auto-supply-zone", "auto-demand-zone"]);
  same("fib-retracement", ["auto-fib-retracement"]);
  same("fib-extension", ["auto-fib-extension"]);
  same("fib-confluence", ["auto-fib-cluster"]);
  same("pitchfork", ["auto-pitchfork"]);
  // Volume profile levels are the B.23 profile's POC / VAH / VAL.
  const r = autoVolumeProfileLevels(BARS, ASOF);
  assert.equal(r.status, "ok");
  const vp = volumeProfile(BARS.slice(ASOF - 249, ASOF + 1), 50, 0.7)!;
  assert.deepEqual(r.status === "ok" && r.value.drawings.map((d) => d.points[0].price), [vp.pocPrice, vp.vah, vp.val]);
});

test("parallel channel: the parallel line passes through the most extreme opposite price, which bounds every bar since the first anchor", () => {
  const r = autoParallelChannel(BARS, ASOF);
  assert.equal(r.status, "ok");
  if (r.status !== "ok") return;
  const d = r.value.drawings[0];
  assert.equal(d.type, "parallel-channel");
  const idx = (t: number) => BARS.findIndex((b) => b.t === t);
  const [a, b, c] = d.points;
  const L = { i1: idx(a.time), p1: a.price, i2: idx(b.time), p2: b.price };
  const support = r.value.stats.base === "support", off = c.price - lineAt(L, idx(c.time));
  for (let i = L.i1; i <= ASOF; i++) {
    if (support) assert.ok(BARS[i].h <= lineAt(L, i) + off + 1e-9, `bar ${i} above the parallel line`);
    else assert.ok(BARS[i].l >= lineAt(L, i) + off - 1e-9, `bar ${i} below the parallel line`);
  }
});

test("regression channel needs 20 bars and reports in-sample statistics only", () => {
  assert.equal(autoRegressionChannel(BARS.slice(0, 10), 9).status, "unavailable");
  const r = autoRegressionChannel(BARS, ASOF);
  assert.equal(r.status, "ok");
  assert.ok(r.status === "ok" && r.value.drawings[0].type === "regression-channel" && r.value.stats.bars === 100);
});

test("breakout levels: latest confirmed swing high/low, crossed by the first completed close beyond it", () => {
  // Flat bars with one swing high at 10 (130) and one swing low at 20 (70); a close above 130 at bar 30.
  const bars: OBar[] = Array.from({ length: 40 }, (_, i) => ({ t: 1_700_000_000 + i * 60, o: 100, h: 101, l: 99, c: 100 }));
  bars[10] = { ...bars[10], h: 130 };
  bars[20] = { ...bars[20], l: 70 };
  bars[30] = { ...bars[30], h: 140, c: 135 };
  const before = autoBreakoutLevels(bars, 29);
  assert.equal(before.status, "ok");
  assert.ok(before.status === "ok" && before.value.stats.breakoutLevel === 130 && before.value.stats.breakoutCrossedAt === null && before.value.stats.breakdownLevel === 70);
  const after = autoBreakoutLevels(bars, 33);
  // Bar 30 is itself a swing high once confirmed (bar 33); before that the level at 130 is crossed at bar 30.
  assert.ok(after.status === "ok" && after.value.stats.breakoutLevel === 140);
  const mid = autoBreakoutLevels(bars, 31);
  assert.ok(mid.status === "ok" && mid.value.stats.breakoutCrossedAt === bars[30].t);
  assert.equal(autoBreakoutLevels(bars.slice(0, 5), 4).status, "unavailable");
});

test("data requirements: volume entries refuse a series without volume instead of estimating", () => {
  const nov = series(420, 7, false);
  assert.equal(AUTO_DRAW_BY_ID["volume-profile-levels"].run!(nov, nov.length - 1).drawings.length, 0);
  assert.match(AUTO_DRAW_BY_ID["volume-profile-levels"].run!(nov, nov.length - 1).unavailable[0].reason, /Volume is missing/);
  assert.match(AUTO_DRAW_BY_ID["anchored-vwap"].run!(nov, nov.length - 1).unavailable[0].reason, /Volume is missing/);
  const caps = new Set(["ohlcv"]);
  assert.match(itemAvailability(AUTO_DRAW_BY_ID["anchored-vwap"], caps, 400)!, /Needs volume/);
  assert.match(itemAvailability(AUTO_DRAW_BY_ID["gamma-levels"], caps, 400)!, /option-chain, greeks/);
  assert.equal(itemAvailability(AUTO_DRAW_BY_ID["trendlines"], caps, 400), null);
  assert.match(itemAvailability(AUTO_DRAW_BY_ID["trendlines"], caps, 5)!, /at least 20 completed bars/);
});

test("liquidity zones are clusters not closed through, plus confirmed sweeps only", () => {
  const r = autoLiquidityZones(BARS, ASOF);
  assert.equal(r.status, "ok");
  if (r.status !== "ok") return;
  for (const d of r.value.drawings) assert.match(d.text ?? "", /liquidity|swept/);
  assert.equal(autoLiquidityZones(BARS.slice(0, 20), 19).status, "unavailable");
});

test("settings: sanitised, hidden entries are a subset of selected, unknown ids dropped", () => {
  assert.deepEqual(sanitizeAutoDraw(null), DEFAULT_AUTO_DRAW);
  const s = sanitizeAutoDraw({ selected: ["trendlines", "nope", "trendlines", 5, "pitchfork"], hiddenItems: ["pitchfork", "fib-extension"], hidden: "yes", labels: false });
  assert.deepEqual(s, { selected: ["trendlines", "pitchfork"], hiddenItems: ["pitchfork"], hidden: false, labels: false });
  const st = sanitizeStore({ global: { selected: ["xframe-levels"] }, bySymbol: { "NSE:RELIANCE": { selected: ["pitchfork"] }, "<script>": { selected: ["pitchfork"] } } });
  assert.deepEqual(Object.keys(st.bySymbol), ["NSE:RELIANCE"]);
  const many = sanitizeStore({ bySymbol: Object.fromEntries(Array.from({ length: 300 }, (_, i) => [`S${i}`, {}])) });
  assert.equal(Object.keys(many.bySymbol).length, MAX_OVERRIDES);
  // Own key, so saved layouts and charts are never overwritten.
  assert.ok(!AUTO_DRAW_KEY.startsWith("txp.layout"));
});

test("scope: shared configuration, per-instrument override, apply to all instruments, restore defaults", () => {
  const a = sanitizeAutoDraw({ selected: ["trendlines"] }), b = sanitizeAutoDraw({ selected: ["pitchfork"] });
  let st = saveEdit(EMPTY_STORE, "NSE:INFY", a);
  assert.deepEqual(settingsFor(st, "NSE:TCS"), { settings: a, scope: "all" });
  st = keepForSymbol(st, "NSE:INFY");
  st = saveEdit(st, "NSE:INFY", b);
  assert.deepEqual(settingsFor(st, "NSE:INFY"), { settings: b, scope: "symbol" });
  assert.deepEqual(settingsFor(st, "NSE:TCS").settings, a, "an override never changes other instruments");
  st = applyToAll(st, "NSE:INFY");
  assert.deepEqual(st.bySymbol, {});
  assert.deepEqual(settingsFor(st, "NSE:TCS").settings, b);
  st = keepForSymbol(st, "NSE:INFY");
  st = restoreDefaults(st, "NSE:INFY");
  assert.deepEqual(settingsFor(st, "NSE:INFY"), { settings: DEFAULT_AUTO_DRAW, scope: "symbol" });
  assert.deepEqual(settingsFor(st, "NSE:TCS").settings, b, "restoring an override leaves the shared configuration");
  st = followShared(st, "NSE:INFY");
  assert.deepEqual(settingsFor(st, "NSE:INFY"), { settings: b, scope: "all" });
  assert.equal(keepForSymbol(st, "bad<symbol>"), st);
});

test("label plan: overlapping labels are suppressed, higher priority wins, separate columns both stay", () => {
  const keep = labelPlan([
    { id: "a", y: 100, x0: 0, x1: 80, priority: 3 },
    { id: "b", y: 106, x0: 0, x1: 80, priority: 2 },
    { id: "c", y: 106, x0: 200, x1: 260, priority: 1 },
    { id: "d", y: 130, x0: 0, x1: 80, priority: 0 },
    { id: "e", y: NaN, x0: 0, x1: 80, priority: 5 },
  ]);
  assert.deepEqual([...keep].sort(), ["a", "c", "d"]);
});

test("workspace: Auto Draw is an active top-level menu action", () => {
  const m = TOP_MENUS.find((x) => x.id === "auto-draw");
  assert.ok(m && m.status === "active" && m.action === "auto-draw");
  assert.ok((WORKSPACE_ACTIONS as readonly string[]).includes("auto-draw"));
});

test("rendering host holds completed bars only, so render-time primitives (anchored VWAP) never read the forming bar", () => {
  const asOf = BARS.length - 3; // the last two loaded bars stand for a forming bar and a later tick
  const r = AUTO_DRAW_BY_ID["anchored-vwap"].run!(BARS, asOf);
  const specs = r.drawings.map((d, k) => ({ ...d, id: `autodraw-anchored-vwap-${k}`, locked: true }));
  const { manager: m, ids, bars } = autoDrawManager(BARS, asOf, specs, String, String);
  assert.equal(bars.length, asOf + 1);
  assert.equal(bars.at(-1)!.t, BARS[asOf].t);
  assert.deepEqual(ids, specs.map((x) => x.id));
  assert.equal(m.list().length, specs.length);
  // Identical whatever arrives after asOf.
  const tick = [...BARS.slice(0, asOf + 1), { ...BARS[asOf + 1], c: BARS[asOf + 1].c * 1.2, v: 9e9 }];
  assert.deepEqual(autoDrawManager(tick, asOf, specs, String, String).bars, bars);
});

test("module reconciliation: modules owned only by the previous configuration switch off, new ones on, others untouched", () => {
  assert.deepEqual(moduleDiff(["xframe-levels", "trendlines"], ["xsmart-zones"]), { on: ["xsmartzones"], off: ["xframe"] });
  assert.deepEqual(moduleDiff([], ["oi-concentration", "gamma-levels"]), { on: ["xinterest", "gex"], off: [] });
  assert.deepEqual(moduleDiff(["gamma-levels"], ["gamma-levels", "pitchfork"]), { on: [], off: [] });
  assert.deepEqual(moduleDiff(["xframe-levels"], []), { on: [], off: ["xframe"] });
});

test("OI concentration always switches XInterest to the OI strike profile (not OI change)", () => {
  const src = readFileSync(new URL("../components/chart/chart-terminal.tsx", import.meta.url), "utf8");
  assert.match(src, /if \(on\) setXi\(\(x\) => \(\{ \.\.\.x, profile: "oi" \}\)\)/);
});

test("copies stay fixed: an anchored VWAP is copied as the same VWAP channel bounded at the evaluation bar", () => {
  const asOf = BARS.length - 3;
  const av = AUTO_DRAW_BY_ID["anchored-vwap"].run!(BARS, asOf).drawings;
  const tl = AUTO_DRAW_BY_ID["trendlines"].run!(BARS, asOf).drawings;
  const out = editableCopies([...av, ...tl], BARS[asOf].t);
  assert.equal(out.length, av.length + tl.length);
  const v = out[0];
  assert.equal(v.type, "vwap-channel");
  assert.deepEqual(v.points, [av[0].points[0], { time: BARS[asOf].t, price: av[0].points[0].price }]);
  assert.deepEqual(out.slice(1).map((d) => d.type), tl.map((d) => d.type));
  for (const d of out) assert.equal((d as { id?: string }).id, undefined);
  const m = manager(BARS);
  for (const d of out) assert.doesNotThrow(() => m.add(d, false), d.type);
  assert.deepEqual(editableCopies(av, null), []);
});

test("hidden module entries hide their markers as well as their layers", () => {
  const src = readFileSync(new URL("../components/chart/chart-terminal.tsx", import.meta.url), "utf8");
  for (const m of ["xsmartzones", "xframe", "xinterest"]) assert.match(src, new RegExp(`adHidden\\("${m}"\\)( \\|\\| adNoLabels\\("${m}"\\))? \\? \\[\\] :`), m);
});

test("liquidity clusters never mix swing highs and swing lows", () => {
  // Flat 100 ± 1 bars; a swing low at 90 (bar 10), a swing high at 90 (bar 20, price dipped there), closes below 90 after.
  const flat = (n: number) => Array.from({ length: n }, (_, i) => ({ t: 1_700_000_000 + i * 60, o: 100, h: 101, l: 99, c: 100 })) as OBar[];
  const a = flat(60);
  a[10] = { ...a[10], l: 90 };
  for (let i = 15; i < 60; i++) a[i] = { t: a[i].t, o: 85, h: 86, l: 84, c: 85 };
  a[20] = { ...a[20], h: 90 };
  assert.deepEqual(equalExtremes(a, 59, "high"), [], "one swing high is not a cluster of equal highs");
  const r = autoLiquidityZones(a, 59);
  if (r.status === "ok") for (const d of r.value.drawings) assert.doesNotMatch(d.text ?? "", /equal highs/);
  // Two swing highs at 120 with no later close above: one buy-side cluster of 2 highs.
  const b = flat(60);
  b[15] = { ...b[15], h: 120 };
  b[30] = { ...b[30], h: 120.1 };
  const z = equalExtremes(b, 59, "high");
  assert.equal(z.length, 1);
  assert.equal(z[0].count, 2);
  assert.equal(z[0].first, 15);
  // A later close above the cluster takes it.
  b[50] = { ...b[50], c: 125, h: 126 };
  assert.deepEqual(equalExtremes(b, 59, "high"), []);
});

test("Auto Draw Labels off removes module annotations (GEX label layers, max-pain label, module markers), keeping lines", () => {
  const src = readFileSync(new URL("../components/chart/chart-terminal.tsx", import.meta.url), "utf8");
  assert.match(src, /adNoLabels\("gex"\) \? gex\.layers\.filter\(\(l\) => !isGexLabelLayer\(l\)\)/);
  assert.match(src, /labels: !adNoLabels\("xinterest"\)/);
  for (const m of ["xsmartzones", "xframe", "xinterest"]) assert.match(src, new RegExp(`adNoLabels\\("${m}"\\) \\? \\[\\]`), m);
  const gex = readFileSync(new URL("../components/chart/pro/use-chart-gex.tsx", import.meta.url), "utf8");
  assert.equal((gex.match(/GEX_LABEL_LAYERS\.add\(/g) ?? []).length, 4, "every text-label layer is registered");
  const xi = readFileSync(new URL("../components/chart/pro/use-chart-xinterest.ts", import.meta.url), "utf8");
  assert.match(xi, /if \(labels\) api\.axisLabel\(y, "Max pain"/);
});
