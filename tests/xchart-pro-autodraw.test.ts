import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  AUTO_CATEGORIES, AUTO_PATTERN_BY_ID, AUTO_PATTERN_TYPES, CATEGORY_LABELS, CATEGORY_UNAVAILABLE, ENGINE_CANDLES, ENGINE_CHART, HARMONIC_WINDOWS, customType,
} from "../lib/xchart-pro/patterns/autodraw.ts";
import {
  DEFAULT_AUTO_SETTINGS, EMPTY_HISTORY, EMPTY_SELECTION, MAX_RECENT, applySettings, clampSetting, compactLabel, confirmationTime, effectiveSettings, enginesNeeded,
  fromCustom, fromEngine, fromSweeps, harmonicCheck, mergeHistory, chartPlacement, RATIO_DECIMALS, customFingerprint, scopeCustomHistory, mtfConfirmed, oiConfirmed, sanitizeSelection, sanitizeSettings, saveTemplate, setSelected,
  settingAvailability, shapesFor, toggleFavourite, toggleSelected, typesIn, volumeConfirmed, zoomVisibility, type AutoDetection, type AutoSettings,
} from "../lib/xchart-pro/patterns/autodraw-run.ts";
import type { PatternDetection } from "../lib/xchart-pro/pattern-markers.ts";

const DAY = 86_400, T0 = 1_700_000_000;
const bars = (n: number, f: (i: number) => Partial<{ o: number; h: number; l: number; c: number; v: number }> = () => ({})) =>
  Array.from({ length: n }, (_, i) => ({ t: T0 + i * DAY, o: 100, h: 101, l: 99, c: 100, v: 1000, ...f(i) }));
const det = (o: Partial<AutoDetection> = {}): AutoDetection => ({
  key: `chart:double bottom|${o.startTime ?? T0}|${o.time ?? T0 + 10 * DAY}`, typeId: "chart:double bottom", name: "double bottom", engine: "chart", direction: "bullish", status: "confirmed",
  time: T0 + 10 * DAY, startTime: T0, points: [], high: 110, low: 100, values: {}, ...o,
});
const S = (o: Partial<AutoSettings> = {}): AutoSettings => ({ ...DEFAULT_AUTO_SETTINGS, ...o });
const ctx = (b = bars(200)) => ({ bars: b, oi: null, htf: null, tfSec: DAY, htfSec: 7 * DAY });

// ------------------------------------------------------------------ catalogue (A.01)

test("the catalogue matches the Python engine's detectors exactly (72 candlestick, 42 chart/harmonic/structure, harmonic windows)", (t) => {
  let out: string;
  try { out = execFileSync("python3", [join(import.meta.dirname, "../scripts/pattern-catalog-check.py")], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }); }
  catch { t.skip("python3 unavailable"); return; }
  const py = JSON.parse(out) as { candles: [string, string, string, string][]; chart: string[]; harmonics: Record<string, unknown> };
  assert.equal(ENGINE_CANDLES.length, 72);
  assert.equal(ENGINE_CHART.length, 42);
  assert.deepEqual(ENGINE_CANDLES.map((c) => [...c]), py.candles);
  assert.deepEqual([...ENGINE_CHART].sort(), [...py.chart].sort());
  assert.deepEqual(JSON.parse(JSON.stringify(HARMONIC_WINDOWS)), py.harmonics);
});

test("every pattern type has an id, a category, and the info A.04 requires; ids are unique and not inflated", () => {
  const ids = AUTO_PATTERN_TYPES.map((t) => t.id);
  assert.equal(new Set(ids).size, ids.length);
  assert.equal(AUTO_PATTERN_TYPES.length, 72 + 42 + 8, "engine detectors plus eight TypeScript detectors; no aliases or presets");
  for (const t of AUTO_PATTERN_TYPES) {
    assert.ok(t.categories.length > 0, t.id);
    for (const k of ["name", "explanation", "interpretation", "methodology", "formation", "confirmation", "invalidation"] as const) assert.ok(t[k].trim().length > 3, `${t.id} ${k}`);
    assert.ok(t.limitations.length > 0, t.id);
    assert.equal(AUTO_PATTERN_BY_ID[t.id], t);
    const text = JSON.stringify(t);
    assert.doesNotMatch(text, /probability of (profit|success)|win rate of \d|\d+% (accurate|success)/i, t.id);
  }
});

test("all 14 categories are present; order-flow is unavailable with a reason; every other built-in category has detectors", () => {
  assert.equal(AUTO_CATEGORIES.length, 14);
  for (const c of AUTO_CATEGORIES) assert.ok(CATEGORY_LABELS[c]);
  assert.match(CATEGORY_UNAVAILABLE["order-flow"] ?? "", /\w{10}/);
  for (const c of AUTO_CATEGORIES) {
    if (c === "order-flow" || c === "custom") continue;
    assert.ok(typesIn(c, AUTO_PATTERN_TYPES).length > 0, c);
  }
  assert.equal(typesIn("order-flow", AUTO_PATTERN_TYPES).length, 0, "no fabricated order-flow detectors");
  assert.ok(typesIn("harmonic", AUTO_PATTERN_TYPES).length === 10);
  const cu = customType({ id: "p-x", name: "My bar", bias: "bullish" });
  assert.deepEqual(cu.categories, ["custom"]);
  assert.equal(cu.id, "custom:p-x");
});

// ------------------------------------------------------------------ selection

test("selection: individual, category, select all, deselect, favourites, recent, templates; sanitising is safe and idempotent", () => {
  let s = toggleSelected(EMPTY_SELECTION, "chart:double top");
  assert.deepEqual(s.selected, ["chart:double top"]);
  assert.deepEqual(s.recent, ["chart:double top"]);
  s = toggleSelected(s, "chart:double top");
  assert.deepEqual(s.selected, []);
  const harm = typesIn("harmonic", AUTO_PATTERN_TYPES).map((t) => t.id);
  s = setSelected(s, harm, true);
  assert.equal(s.selected.length, 10);
  s = setSelected(s, harm.slice(0, 3), false);
  assert.equal(s.selected.length, 7);
  s = toggleFavourite(s, harm[0]);
  assert.deepEqual(s.favourites, [harm[0]]);
  for (let i = 0; i < 20; i++) s = toggleSelected(s, `candles:${ENGINE_CANDLES[i][0]}`);
  assert.equal(s.recent.length, MAX_RECENT);
  s = saveTemplate(s, "  <b>Mine</b>  ", S({ swingBars: 5 }));
  assert.equal(s.templates[0].name, "bMine/b");
  assert.equal(s.templates[0].settings.swingBars, 5);
  const clean = sanitizeSelection(JSON.parse(JSON.stringify(s)));
  assert.deepEqual(sanitizeSelection(clean), clean);
  const bad = sanitizeSelection({ selected: ["chart:x", "evil:<script>", 5, "chart:x"], templates: [{ name: 3 }, { name: "a", selected: "no", settings: { lookback: 1e9 } }] });
  assert.deepEqual(bad.selected, ["chart:x"]);
  assert.equal(bad.templates.length, 1);
  assert.equal(bad.templates[0].settings.lookback, 5000);
  assert.deepEqual([...enginesNeeded(["chart:a", "candles:b", "volume:spike", "chart:c"])].sort(), ["candles", "chart", "volume"]);
});

test("settings: sanitised and clamped; defaults match the route's former hard-coded values; restore defaults is the default object", () => {
  const d = sanitizeSettings(undefined);
  assert.deepEqual(d, DEFAULT_AUTO_SETTINGS);
  assert.equal(d.swingBars, 3);
  assert.equal(d.tolerancePct, 3);
  assert.equal(d.minDepthPct, 5);
  assert.equal(d.minSwingPct, 2);
  const s = sanitizeSettings({ lookback: -5, swingBars: 999, direction: "up", history: "x", show: { forming: "yes" }, detectTf: "<x>" });
  assert.equal(s.lookback, 50);
  assert.equal(s.swingBars, 10);
  assert.equal(s.direction, "all");
  assert.equal(s.history, "all");
  assert.equal(s.detectTf, "chart");
  assert.deepEqual(sanitizeSettings(s), s);
  assert.equal(clampSetting("swingBars", "abc", 3), 3);
  assert.equal(clampSetting("tolerancePct", 50, 3), 10);
});

test("data-dependent confirmations are disabled with a reason when the data is missing, and switched off in effect", () => {
  const none = settingAvailability({ hasVolume: false, hasOi: false, tf: "1D", servedTfs: ["1D"] });
  assert.match(none.volumeConfirm ?? "", /no volume/i);
  assert.match(none.oiConfirm ?? "", /open-interest/i);
  assert.match(none.mtfConfirm ?? "", /higher timeframe/i);
  const e = effectiveSettings(S({ volumeConfirm: true, oiConfirm: true, mtfConfirm: true }), none);
  assert.equal(e.volumeConfirm || e.oiConfirm || e.mtfConfirm, false);
  const all = settingAvailability({ hasVolume: true, hasOi: true, tf: "1D", servedTfs: ["1D", "1W"] });
  assert.deepEqual(all, { volumeConfirm: null, oiConfirm: null, mtfConfirm: null });
  assert.equal(effectiveSettings(S({ mtfConfirm: true }), all).mtfConfirm, true);
});

// ------------------------------------------------------------------ adapters

test("engine adapter keeps the detector's detection time, levels and ratios; unknown types are dropped", () => {
  const p: PatternDetection = {
    pattern: "double bottom", name: "Double bottom", direction: "bullish", status: "pending", time: T0 + 30 * DAY, startTime: T0 + 5 * DAY, patternHigh: 120, patternLow: 100,
    confirmation: "close above 120", invalidation: "close below 100", target: 140, points: [{ time: T0 + 5 * DAY, price: 100, label: "B1" }, { time: T0 + 15 * DAY, price: 120, label: "N" }],
    levels: { confirmation: 120, invalidation: 100 },
  } as unknown as PatternDetection;
  const a = fromEngine(p, "chart");
  assert.ok(a);
  assert.equal(a.time, T0 + 30 * DAY);
  assert.equal(a.status, "forming");
  assert.equal(a.confirmation, 120);
  assert.equal(a.invalidation, 100);
  assert.equal(a.target, 140);
  assert.equal(fromEngine({ ...p, pattern: "made up" } as PatternDetection, "chart"), null);
  const both = fromEngine({ ...p, direction: "bearish", levels: { confirmation: { bullish: 120, bearish: 100 } } } as unknown as PatternDetection, "chart");
  assert.equal(both?.confirmation, 100);
});

test("liquidity and custom adapters: detection at the confirming bar; sweep invalidation is a later close beyond the swept level", () => {
  const sweep = { kind: "high-sweep", levelIndex: 2, sweepIndex: 10, confirmIndex: 11, level: 105, extreme: 110, penAtr: 0.5, volRatio: 1.2 };
  // A later wick above the extreme (study outcome "re-broken") with every close below the level: still confirmed.
  const wick = bars(30, (i) => (i === 15 ? { h: 111, c: 95 } : { c: 95 }));
  const a = fromSweeps([{ ...sweep, outcome: "re-broken" } as never], wick);
  assert.equal(a.length, 1);
  assert.equal(a[0].time, wick[11].t);
  assert.equal(a[0].status, "confirmed");
  assert.equal(a[0].direction, "bearish");
  assert.equal(a[0].values["Study outcome (wick beyond the extreme)"], "re-broken");
  // A later close above the level (no wick beyond the extreme): invalidated at that bar.
  const close = bars(30, (i) => (i === 14 ? { h: 106, c: 106 } : { c: 95 }));
  const b2 = fromSweeps([{ ...sweep, outcome: "held" } as never], close);
  assert.equal(b2[0].status, "invalidated");
  assert.equal(b2[0].statusTime, close[14].t);
  const b = bars(30);
  const cu = fromCustom(customType({ id: "p-x", name: "X", bias: "bearish" }), [{ index: 20, t: b[20].t }], b, 3);
  assert.equal(cu[0].startTime, b[18].t);
  assert.equal(cu[0].time, b[20].t);
  assert.equal(cu[0].direction, "bearish");
});

// ------------------------------------------------------------------ harmonics

test("harmonic check: classified only when every ratio passes; fit is 0–100 and called a geometric fit, never a probability", () => {
  const good = harmonicCheck("gartley (harmonic)", { AB_XA: 0.618, BC_AB: 0.634, CD_BC: 1.445, AD_XA: 0.786 }, 3);
  assert.equal(good.classified, true);
  assert.equal(good.fit, 100);
  const bad = harmonicCheck("gartley (harmonic)", { AB_XA: 0.618, BC_AB: 0.634, CD_BC: 1.445, AD_XA: 0.95 }, 3);
  assert.equal(bad.classified, false);
  assert.equal(bad.checks.find((c) => c.ratio === "AD/XA")?.pass, false);
  assert.ok(bad.fit !== null && bad.fit < 100);
  assert.equal(harmonicCheck("gartley (harmonic)", undefined, 3).classified, false);
  const shown = applySettings([det({ typeId: "chart:gartley (harmonic)", key: "g1", ratios: { AB_XA: 0.618, BC_AB: 0.634, CD_BC: 1.445, AD_XA: 0.95 } })], S(), ctx());
  assert.equal(shown.shown.length, 0);
  assert.equal(shown.hidden["Unclassified XABCD structure (not shown as a harmonic)"], 1);
  const fitFloor = applySettings([det({ typeId: "chart:gartley (harmonic)", key: "g2", ratios: { AB_XA: 0.6, BC_AB: 0.86, CD_BC: 1.6, AD_XA: 0.79 } })], S({ minFit: 99 }), ctx());
  assert.equal(fitFloor.hidden["Below the minimum geometric fit"], 1);
  const src = readFileSync(join(import.meta.dirname, "../components/chart/pro/auto-patterns-panel.tsx"), "utf8");
  assert.match(src, /not a probability/);
  assert.doesNotMatch(src, /win rate: \{|probability of profit: \{/i);
});

// ------------------------------------------------------------------ filters

test("applySettings: lookback, direction, status, size, duration, latest-only and max displayed, each with a reason", () => {
  const b = bars(200);
  const at = (i: number) => b[i].t;
  const list = [
    det({ key: "old", time: at(5), startTime: at(1) }),
    det({ key: "bear", direction: "bearish", time: at(150), startTime: at(140) }),
    det({ key: "form", status: "forming", time: at(160), startTime: at(150) }),
    det({ key: "inv", status: "invalidated", time: at(161), startTime: at(150) }),
    det({ key: "tiny", high: 100.5, low: 100, time: at(170), startTime: at(160) }),
    det({ key: "short", time: at(171), startTime: at(171) }),
    det({ key: "a", time: at(180), startTime: at(170) }),
    det({ key: "b", time: at(190), startTime: at(180) }),
  ];
  const r = applySettings(list, S({ lookback: 100, direction: "bullish", minSizePct: 1, minDurationBars: 3, show: { forming: true, confirmed: true, invalidated: false } }), ctx(b));
  assert.deepEqual(r.shown.map((d) => d.key), ["form", "a", "b"]);
  assert.equal(r.hidden["Outside the lookback"], 1);
  assert.equal(r.hidden["Other direction"], 1);
  assert.equal(r.hidden["Status invalidated hidden"], 1);
  assert.equal(r.hidden["Smaller than the minimum size"], 1);
  assert.equal(r.hidden["Shorter than the minimum duration"], 1);
  const latest = applySettings(list.slice(6), S({ history: "latest" }), ctx(b));
  assert.deepEqual(latest.shown.map((d) => d.key), ["b"]);
  const max = applySettings(list.slice(6), S({ maxDisplayed: 1 }), ctx(b));
  assert.deepEqual(max.shown.map((d) => d.key), ["b"]);
  assert.equal(max.hidden["Beyond the maximum displayed"], 1);
});

test("volume, OI and higher-timeframe confirmations are causal (no data after the detection bar is read)", () => {
  const b = bars(60, (i) => ({ v: i === 40 ? 5000 : i === 41 ? 1 : 1000 }));
  assert.equal(volumeConfirmed(det({ time: b[40].t }), b, 2), true);
  assert.equal(volumeConfirmed(det({ time: b[39].t }), b, 2), false);
  assert.equal(volumeConfirmed(det({ time: b[5].t }), b, 2), null, "not enough history");
  const b2 = b.map((x, i) => (i > 40 ? { ...x, v: 10 ** 9 } : x));
  assert.equal(volumeConfirmed(det({ time: b2[40].t }), b2, 2), true, "later bars do not change the answer");
  const times = b.map((x) => x.t), oi = b.map((_, i) => (i === 30 ? 200 : 100));
  assert.equal(oiConfirmed(det({ time: times[30] }), times, oi), true);
  assert.equal(oiConfirmed(det({ time: times[31] }), times, oi), false);
  assert.equal(oiConfirmed(det({ time: times[30] }), times, null), null);
  const d = det({ time: T0 + 30 * DAY });
  const weekly = (t: number, direction: AutoDetection["direction"] = "bullish") => det({ key: `w${t}`, time: t, direction });
  assert.equal(mtfConfirmed(d, [weekly(T0 + 21 * DAY)], DAY, 7 * DAY), true, "weekly bar closed before the daily detection was known");
  assert.equal(mtfConfirmed(d, [weekly(T0 + 28 * DAY)], DAY, 7 * DAY), false, "weekly bar still open: not yet known");
  assert.equal(mtfConfirmed(d, [weekly(T0 + 21 * DAY, "bearish")], DAY, 7 * DAY), false);
  const r = applySettings([det({ key: "v", time: b[39].t, startTime: b[30].t })], S({ volumeConfirm: true }), ctx(b));
  assert.equal(r.hidden["No volume confirmation"], 1);
});

test("history keeps confirmed detections with their original timestamps when a later run drops them", () => {
  const a = det({ key: "A", status: "confirmed" }), f = det({ key: "F", status: "forming" });
  const one = mergeHistory(EMPTY_HISTORY, [a, f], 1000);
  assert.equal(one.history.firstSeen.A, 1000);
  const two = mergeHistory(one.history, [], 2000);
  assert.deepEqual(two.detections.map((d) => d.key), ["A"]);
  assert.equal(two.detections[0].retained, true);
  assert.equal(two.detections[0].time, a.time);
  assert.equal(two.history.firstSeen.A, 1000, "first-seen time is preserved");
  const three = mergeHistory(two.history, [a], 3000);
  assert.equal(three.detections.length, 1, "not duplicated when it reappears");
});

test("confirmation time is the engine's own status bar, never a later recovery after invalidation", () => {
  assert.equal(confirmationTime(det({ status: "confirmed", statusTime: T0 + 25 * DAY, confirmation: 120 })), T0 + 25 * DAY);
  assert.equal(confirmationTime(det({ status: "invalidated", statusTime: T0 + 20 * DAY, confirmation: 120 })), null, "an invalidated pattern has no confirmation time, whatever price did later");
  assert.equal(confirmationTime(det({ status: "forming", confirmation: 120 })), null);
  assert.equal(confirmationTime(det({ status: "confirmed" })), null, "engine pattern without a reported status bar: unknown, not guessed");
  assert.equal(confirmationTime(det({ engine: "volume", status: "confirmed", time: T0 + 3 * DAY })), T0 + 3 * DAY, "browser detectors are confirmed on their detection bar");
});

test("minimum duration counts bars of the detection's own series", () => {
  const b = bars(200, () => ({}));
  const hourlyOn5m = det({ key: "h3", time: b[100].t, startTime: b[75].t, durationBars: 3 }); // 25 chart bars, 3 engine bars
  assert.equal(applySettings([hourlyOn5m], S({ minDurationBars: 20 }), ctx(b)).hidden["Shorter than the minimum duration"], 1);
  assert.equal(applySettings([hourlyOn5m], S({ minDurationBars: 3 }), ctx(b)).shown.length, 1);
});

// ------------------------------------------------------------------ overlay

test("overlay shapes: paths and points only for multi-point patterns, levels by settings, dashed when not confirmed", () => {
  const pts = [{ time: T0, price: 100, label: "X" }, { time: T0 + DAY, price: 110, label: "A" }, { time: T0 + 2 * DAY, price: 104, label: "B" }];
  const d = det({ points: pts, status: "forming", confirmation: 111, invalidation: 99, target: 120, ratios: { AB_XA: 0.6 } });
  const sh = shapesFor(d, S({ fill: true }));
  const path = sh.find((x) => x.kind === "path");
  assert.ok(path && path.kind === "path" && path.dashed && path.fill);
  assert.equal(sh.filter((x) => x.kind === "point").length, 3);
  assert.ok(sh.some((x) => x.kind === "ratio"));
  assert.deepEqual(sh.filter((x) => x.kind === "level").map((x) => x.kind === "level" && x.role), ["confirmation", "invalidation", "target"]);
  const noLv = shapesFor(d, S({ levels: false, ratioLabels: false }));
  assert.deepEqual(noLv.filter((x) => x.kind === "level").map((x) => x.kind === "level" && x.role), ["confirmation"]);
  assert.ok(!noLv.some((x) => x.kind === "ratio"));
  assert.equal(shapesFor(det({ points: [] }), S()).filter((x) => x.kind === "path").length, 0, "candlestick-style detections are markers only");
  assert.deepEqual(zoomVisibility(1), { points: false, ratios: false, labels: false });
  assert.deepEqual(zoomVisibility(8), { points: true, ratios: true, labels: true });
  assert.equal(compactLabel(det({ name: "head and shoulders" })), "HAS");
  assert.equal(compactLabel(det({ name: "double bottom", status: "forming" })), "DB?");
  assert.equal(compactLabel(det({ name: "gartley (harmonic)", status: "invalidated" })), "G✕");
});

// ------------------------------------------------------------------ route and menu

test("the patterns route clamps the detection settings and includes them in the cache key", () => {
  const src = readFileSync(join(import.meta.dirname, "../app/api/charts/patterns/route.ts"), "utf8");
  assert.match(src, /clampSetting\(k,/);
  for (const k of ["swingBars", "tolerancePct", "minDepthPct", "minSwingPct"]) assert.match(src, new RegExp(`q\\("${k}"\\)`), k);
  assert.match(src, /params: chartParams/);
});

test("Auto Patterns is its own toolbar menu, separate from manual drawing; overlays never place manual anchors", async () => {
  const { TOP_MENUS } = await import("../lib/xchart-pro/workspace.ts");
  const m = TOP_MENUS.find((x) => x.id === "auto-patterns");
  assert.ok(m);
  assert.equal(m.module, "XPattern");
  const hook = readFileSync(join(import.meta.dirname, "../components/chart/pro/use-auto-patterns.ts"), "utf8");
  assert.doesNotMatch(hook, /addAll|setDrawings|drAdd/, "detections become drawings only when the user copies one");
});

// ------------------------------------------------------------------ review regressions (PR 122)

test("kept detections after the last visible bar are never shown (replay rewind)", () => {
  const b = bars(100);
  const kept = mergeHistory(EMPTY_HISTORY, [det({ key: "late", time: b[90].t, startTime: b[80].t })], 1).history;
  const rewound = b.slice(0, 50);
  const r = applySettings(mergeHistory(kept, [], 2).detections, S(), ctx(rewound));
  assert.equal(r.shown.length, 0);
  assert.equal(r.hidden["After the last visible bar"], 1);
});

test("enabled higher-timeframe confirmation never passes without higher-timeframe evidence", () => {
  const r = applySettings([det({ key: "x", time: T0 + 50 * DAY, startTime: T0 + 40 * DAY })], S({ mtfConfirm: true }), ctx());
  assert.equal(r.shown.length, 0);
  assert.equal(r.hidden["No higher-timeframe evidence loaded"], 1);
});

test("the hook clears earlier detections on a new request and shows history only for selected patterns", () => {
  const hook = readFileSync(join(import.meta.dirname, "../components/chart/pro/use-auto-patterns.ts"), "utf8");
  assert.match(hook, /setRemote\(\{ key: fetchKey, candles: \[\], chart: \[\], htf: \[\]/);
  assert.match(hook, /merged\.detections\.filter\(\(d\) => sel\.has\(d\.typeId\)\)/);
  assert.match(hook, /applySettings\(visible,/);
});

test("replay cut-off for a higher detection timeframe excludes its still-open bar", async () => {
  const { replayCutoff } = await import("../lib/xchart-pro/patterns/autodraw-run.ts");
  const dayOpen = T0, cursor = T0 + 3 * 3600; // a 5m cursor bar three hours into the day
  const cut = replayCutoff(cursor, 300, DAY);
  assert.ok(cut !== null && cut < dayOpen, "today's daily bar (opened before the cursor) is not yet closed, so it is excluded");
  assert.ok(cut !== null && cut >= dayOpen - DAY, "yesterday's daily bar had closed and is included");
  assert.equal(replayCutoff(cursor, 300, null), null);
  const hook = readFileSync(join(import.meta.dirname, "../components/chart/pro/use-auto-patterns.ts"), "utf8");
  assert.match(hook, /asOfFor\(detectTf\) === null/, "no fetch without a cut-off during replay");
});

test("saved custom patterns propagate to every consumer; templates are saved atomically", () => {
  const pb = readFileSync(join(import.meta.dirname, "../components/chart/pro/pattern-builder.tsx"), "utf8");
  assert.match(pb, /dispatchEvent\(new Event\(USER_PATTERNS_EVENT\)\)/);
  assert.match(pb, /addEventListener\(USER_PATTERNS_EVENT, load\)/);
  const term = readFileSync(join(import.meta.dirname, "../components/chart/chart-terminal.tsx"), "utf8");
  assert.match(term, /persistAuto\(a, b\)/);
  assert.match(term, /onTemplate=\{applyAutoTemplate\}/);
});

test("higher-timeframe evidence: two-sided patterns count only after their breakout bar closed; each detection uses its own bar length", () => {
  const H = 3600;
  const d = det({ time: T0 + 10 * H, direction: "bullish", tfSec: 300 }); // a 5m browser detection, known at +10h05m
  const hourly = (time: number, extra: Partial<AutoDetection> = {}) => det({ key: `h${time}`, time, direction: "bullish", ...extra });
  assert.equal(mtfConfirmed(d, [hourly(T0 + 9 * H)], 900, H), true, "the 09:00 hourly bar closed at 10:00");
  assert.equal(mtfConfirmed(d, [hourly(T0 + 10 * H)], 900, H), false, "the 10:00 hourly bar closes at 11:00, after the 5m detection was known (10:05), even with a 15m detection timeframe");
  assert.equal(mtfConfirmed(d, [hourly(T0 + 5 * H, { directionKnownAt: T0 + 12 * H })], 900, H), false, "breakout after the detection");
  assert.equal(mtfConfirmed(d, [hourly(T0 + 5 * H, { directionKnownAt: T0 + 8 * H })], 900, H), true, "breakout bar closed before the detection");
  assert.equal(mtfConfirmed(d, [hourly(T0 + 5 * H, { directionKnownAt: null })], 900, H), false, "unknown breakout time never confirms");
  const p = fromEngine({ pattern: "rectangle", name: "Rectangle", direction: "bullish", status: "confirmed", time: T0, startTime: T0, patternHigh: 2, patternLow: 1, confirmation: "", invalidation: "", directionKnownAt: T0 + 5 * DAY } as unknown as PatternDetection, "chart");
  assert.equal(p?.directionKnownAt, T0 + 5 * DAY);
});

test("the normaliser keeps when a two-sided pattern's direction was set, and 1m is an accepted detection timeframe", async () => {
  const { normalizeChartDetection } = await import("../lib/xchart-pro/pattern-markers.ts");
  const times = Array.from({ length: 20 }, (_, i) => T0 + i * DAY);
  const base = { pattern: "rectangle", direction: "bullish", detectedAt: 5, formation: { startBar: 1 }, points: [], status: "confirmed", bidirectional: true, confirmationLevel: 10, invalidationLevel: 9 };
  assert.equal(normalizeChartDetection({ ...base, statusBar: 12 }, times)?.directionKnownAt, times[12]);
  assert.equal(normalizeChartDetection({ ...base, statusBar: null }, times)?.directionKnownAt, null);
  assert.equal(normalizeChartDetection({ ...base, bidirectional: false, statusBar: 12 }, times)?.directionKnownAt, undefined);
  assert.equal(sanitizeSettings({ detectTf: "1m" }).detectTf, "1m");
});

test("volume and OI confirmation are unavailable when patterns are detected on another timeframe", () => {
  const a = settingAvailability({ hasVolume: true, hasOi: true, tf: "1h", servedTfs: ["5m", "1h", "1D"], chartTf: "5m" });
  assert.match(a.volumeConfirm ?? "", /chart's 5m bars/);
  assert.match(a.oiConfirm ?? "", /chart's 5m bars/);
  assert.equal(effectiveSettings(S({ volumeConfirm: true, oiConfirm: true }), a).volumeConfirm, false);
  const same = settingAvailability({ hasVolume: true, hasOi: true, tf: "5m", servedTfs: ["5m"], chartTf: "5m" });
  assert.equal(same.volumeConfirm, null);
});

test("history keeps updating after it reaches its size limit", () => {
  let h = EMPTY_HISTORY;
  for (let i = 0; i < 2100; i++) h = mergeHistory(h, [det({ key: `k${i}` })], i).history;
  assert.equal(Object.keys(h.firstSeen).length, 2000);
  const next = mergeHistory(h, [det({ key: "new" })], 9999);
  assert.equal(next.changed, true, "a new detection at the limit is a change");
  assert.equal(next.history.firstSeen.new, 9999);
  assert.equal(Object.keys(next.history.firstSeen).length, 2000);
  assert.equal(mergeHistory(next.history, [det({ key: "new" })], 10_000).changed, false);
});

test("history updates converge for runs larger than the history limit", () => {
  const run = Array.from({ length: 2600 }, (_, i) => det({ key: `r${i}`, time: T0 + i * 60, status: "confirmed" }));
  let m = mergeHistory(EMPTY_HISTORY, run, 1);
  assert.equal(m.changed, true);
  for (let k = 0; k < 3; k++) { m = mergeHistory(m.history, run, 2 + k); assert.equal(m.changed, false, `merge ${k + 2} adds nothing`); }
  assert.equal(Object.keys(m.history.firstSeen).length, 2000);
  assert.ok(m.history.firstSeen.r2599 !== undefined && m.history.firstSeen.r0 === undefined, "the latest detections are recorded");
  const mixed = mergeHistory(m.history, run.slice(-10).concat([det({ key: "fresh", time: T0 + 999_999 })]), 9);
  assert.equal(mixed.changed, true);
  assert.equal(mergeHistory(mixed.history, run.slice(-10).concat([det({ key: "fresh", time: T0 + 999_999 })]), 10).changed, false);
});

test("a completed detection on a shorter timeframe is visible within the last completed chart bar", () => {
  const H = 3600;
  const hourly = Array.from({ length: 30 }, (_, i) => ({ t: T0 + i * H, o: 100, h: 101, l: 99, c: 100, v: 1000 }));
  const last = hourly[29].t; // closes at last + 1h
  const c = { bars: hourly, oi: null, htf: null, tfSec: 60, htfSec: 300, chartSec: H, sourceFrom: T0 };
  assert.equal(applySettings([det({ key: "in", time: last + 30 * 60, startTime: last, tfSec: 60 })], S(), c).shown.length, 1);
  assert.equal(applySettings([det({ key: "out", time: last + H, startTime: last, tfSec: 60 })], S(), c).hidden["After the last visible bar"], 1);
  assert.equal(applySettings([det({ key: "day", time: last - 5 * H, startTime: last - 20 * H, tfSec: DAY })], S(), c).hidden["After the last visible bar"], 1, "a daily bar still open is not shown");
  const hook = readFileSync(join(import.meta.dirname, "../components/chart/pro/use-auto-patterns.ts"), "utf8");
  assert.match(hook, /const stored = history\[hk\] \?\? EMPTY_HISTORY;\s*if \(asOf !== null\) return \{ history: stored, detections: raw\.dets, changed: false \};/, "replay uses no kept history");
});

test("the normaliser and route carry the engine's bar count and status time", async () => {
  const { normalizeChartDetection } = await import("../lib/xchart-pro/pattern-markers.ts");
  const times = Array.from({ length: 30 }, (_, i) => T0 + i * DAY);
  const n = normalizeChartDetection({ pattern: "double bottom", direction: "bullish", detectedAt: 12, formation: { startBar: 4 }, points: [], status: "invalidated", statusBar: 20, confirmationLevel: 10, invalidationLevel: 9 }, times);
  assert.equal(n?.durationBars, 9);
  assert.equal(n?.statusTime, times[20]);
  const a = fromEngine(n as PatternDetection, "chart");
  assert.equal(a?.durationBars, 9);
  assert.equal(confirmationTime(a as AutoDetection), null);
  const route = readFileSync(join(import.meta.dirname, "../app/api/charts/patterns/route.ts"), "utf8");
  assert.match(route, /durationBars: Number\(d\.bar\) - Number\(d\.startBar\) \+ 1/);
  assert.match(route, /statusTime: bars\[Number\(d\.statusBar\)\]\.t/);
});

test("a pattern path is culled only when all its anchors lie beyond the same edge", () => {
  const hook = readFileSync(join(import.meta.dirname, "../components/chart/pro/use-auto-patterns.ts"), "utf8");
  assert.match(hook, /pts\.every\(\(\[x\]\) => x < 0\) \|\| pts\.every\(\(\[x\]\) => x > api\.pane\.width\)/);
  assert.doesNotMatch(hook, /pts\.every\(\(\[x\]\) => x < 0 \|\| x > api\.pane\.width\)/);
});

test("kept detections follow their latest status: a later invalidation is never undone by retention", () => {
  const c = det({ key: "S", status: "confirmed" }), inv = det({ key: "S", status: "invalidated" });
  const one = mergeHistory(EMPTY_HISTORY, [c], 1);
  const two = mergeHistory(one.history, [inv], 2);
  assert.equal(two.changed, true);
  const three = mergeHistory(two.history, [], 3);
  assert.equal(three.detections[0].status, "invalidated");
  assert.equal(mergeHistory(two.history, [inv], 4).changed, false, "stable once recorded");
});

test("detection timeframe: an unserved saved choice falls back to the chart; lookback counts each series' own bars", async () => {
  const { servedDetectTf } = await import("../lib/xchart-pro/patterns/autodraw-run.ts");
  assert.equal(servedDetectTf("1h", "1D", ["1D", "1W", "1M"]), "chart");
  assert.equal(servedDetectTf("1W", "1D", ["1D", "1W", "1M"]), "1W");
  assert.equal(servedDetectTf("1D", "1D", ["1D"]), "chart");
  const H = 3600, five = Array.from({ length: 200 }, (_, i) => ({ t: T0 + i * 300, o: 100, h: 101, l: 99, c: 100, v: 1000 }));
  const c = { bars: five, oi: null, htf: null, tfSec: H, htfSec: DAY, chartSec: 300, sourceFrom: T0 };
  const old = T0 + 10 * 300; // well before the last 50 five-minute bars
  assert.equal(applySettings([det({ key: "eng", time: old, startTime: old - H, tfSec: H })], S({ lookback: 50 }), c).shown.length, 1, "engine detection: lookback already applied in hourly bars");
  assert.equal(applySettings([det({ key: "brw", time: old, startTime: old, tfSec: 300 })], S({ lookback: 50 }), c).hidden["Outside the lookback"], 1, "browser detection on chart bars");
  const term = readFileSync(join(import.meta.dirname, "../components/chart/chart-terminal.tsx"), "utf8");
  assert.match(term, /servedDetectTf\(autoSet\.detectTf, tf, tfs\)/);
});

test("kept engine detections on another timeframe obey the engine's lookback boundary; history is per detector configuration", () => {
  const H = 3600, five = Array.from({ length: 200 }, (_, i) => ({ t: T0 + 100 * H + i * 300, o: 100, h: 101, l: 99, c: 100, v: 1000 }));
  const old = det({ key: "old", time: T0 + 10 * H, startTime: T0 + 5 * H, tfSec: H });
  const base = { bars: five, oi: null, htf: null, tfSec: H, htfSec: DAY, chartSec: 300 };
  assert.equal(applySettings([old], S(), { ...base, sourceFrom: T0 + 50 * H }).hidden["Outside the lookback"], 1);
  assert.equal(applySettings([old], S(), { ...base, sourceFrom: T0 }).shown.length, 1);
  assert.equal(applySettings([old], S(), base).hidden["Lookback not known yet"], 1);
  const hook = readFileSync(join(import.meta.dirname, "../components/chart/pro/use-auto-patterns.ts"), "utf8");
  assert.match(hook, /const hk = `\$\{symbol\}\|\$\{tf\}\|\$\{detectTf\}\|\$\{settings\.swingBars\}/);
  const route = readFileSync(join(import.meta.dirname, "../app/api/charts/patterns/route.ts"), "utf8");
  assert.match(route, /from: bars\[0\]\.t/);
});

test("kept custom-pattern detections are dropped when the pattern is edited or deleted", () => {
  const bars = Array.from({ length: 5 }, (_, i) => ({ t: 1_700_000_000 + i * 60, o: 10, h: 11, l: 9, c: 10, v: 1 }));
  const spec = { id: "p1", name: "Mine", version: 1 as const, bars: 1, bias: "bullish" as const, conditions: [] };
  const t = customType(spec);
  const dets = fromCustom(t, [{ index: 2, t: bars[2].t }], bars, 1);
  const v1 = { [t.id]: customFingerprint(spec) };
  const one = mergeHistory(scopeCustomHistory(EMPTY_HISTORY, v1), dets, 1000);
  assert.equal(Object.keys(one.history.confirmed).length, 1);
  // Unchanged definition: same history object, the match is kept when the run no longer produces it.
  const same = scopeCustomHistory(one.history, v1);
  assert.equal(same, one.history);
  assert.equal(mergeHistory(same, [], 2000).detections.length, 1);
  // Edited conditions: the old match is not restored.
  const edited = { ...spec, conditions: [{ kind: "x" }] as unknown as typeof spec.conditions };
  const afterEdit = scopeCustomHistory(one.history, { [t.id]: customFingerprint(edited) });
  assert.notEqual(afterEdit, one.history);
  assert.deepEqual(afterEdit.confirmed, {});
  assert.deepEqual(afterEdit.firstSeen, {});
  assert.equal(mergeHistory(afterEdit, [], 2000).detections.length, 0);
  // Deleted pattern: nothing is left even while its id stays selected.
  const afterDelete = scopeCustomHistory(one.history, {});
  assert.equal(mergeHistory(afterDelete, [], 2000).detections.length, 0);
  // Non-custom history is untouched.
  const eng = { ...dets[0], key: "engine:x|1|2", typeId: "chart:x", engine: "chart" as const };
  const mixed = mergeHistory(one.history, [eng], 3000).history;
  assert.ok(scopeCustomHistory(mixed, {}).confirmed["engine:x|1|2"]);
});

test("detections before the loaded chart history are not drawn and never moved onto the first bar", () => {
  const times = [1000, 1300, 1600, 1900];
  assert.deepEqual(chartPlacement({ time: 900, startTime: 100 }, times), { marker: null, overlay: false }, "entirely before the chart");
  assert.deepEqual(chartPlacement({ time: 1400, startTime: 500 }, times), { marker: 1, overlay: false }, "formation starts before the chart");
  assert.deepEqual(chartPlacement({ time: 1600, startTime: 1000 }, times), { marker: 2, overlay: true });
  assert.deepEqual(chartPlacement({ time: 1600, startTime: 1000 }, []), { marker: null, overlay: false });
  const hook = readFileSync(join(import.meta.dirname, "../components/chart/pro/use-auto-patterns.ts"), "utf8");
  assert.doesNotMatch(hook, /Math\.max\(0, indexAtOrBefore/, "markers are never clamped to bar 0");
});

test("harmonic re-check accepts engine ratios at a tolerance boundary after the engine's rounding", () => {
  const py = readFileSync(join(import.meta.dirname, "../services/quant-engine/app/patterns/harmonic.py"), "utf8");
  const rounds = [...py.matchAll(/round\([^()]*(?:\([^()]*\))?[^()]*,\s*(\d+)\)/g)];
  assert.ok(rounds.length >= 8, "the engine's ratio rounding is found");
  for (const m of rounds) assert.equal(Number(m[1]), RATIO_DECIMALS, "engine ratio rounding matches");
  const w = HARMONIC_WINDOWS["gartley"];
  assert.ok(w, "Gartley windows");
  const [lo, hi] = Array.isArray(w.BC_AB) ? w.BC_AB : [w.BC_AB, w.BC_AB];
  const upper = hi * 1.03, lower = lo * 0.97;
  const reported = (x: number) => Math.round(x * 1000) / 1000;
  const base = Object.fromEntries(Object.entries(w).map(([k, v]) => [k, Array.isArray(v) ? (v[0] + v[1]) / 2 : v]));
  // A full-precision ratio just inside the window, reported rounded outside it, still passes.
  const inside = upper - 1e-6;
  assert.ok(reported(inside) > upper);
  assert.equal(harmonicCheck("gartley", { ...base, BC_AB: reported(inside) }, 3).classified, true);
  assert.equal(harmonicCheck("gartley", { ...base, BC_AB: reported(lower + 1e-6) }, 3).classified, true);
  // A ratio clearly beyond the tolerance is still rejected.
  assert.equal(harmonicCheck("gartley", { ...base, BC_AB: reported(upper + 0.002) }, 3).classified, false);
  assert.equal(harmonicCheck("gartley", { ...base, BC_AB: reported(lower - 0.002) }, 3).classified, false);
});
