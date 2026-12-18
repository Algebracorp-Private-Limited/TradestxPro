import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  DISPLAY_MODES, LABEL_KINDS, baselineAlerts, LABEL_MEANING, MAX_SIGNAL_CONFIGS, addSignal, alertKey, applyModes, applyToLayout, defaultConfig, effectiveParams, labelFor, labelWord,
  modeShows, newAlerts, portableConfigs, restoreDefaults, sanitizeConfig, sanitizeConfigs, syncParams, visibleSignals, type IndicatorRef, type SignalConfig,
} from "../lib/xchart-pro/signals/settings.ts";
import { SIGNAL_RULE_BY_ID } from "../lib/xchart-pro/signals/registry.ts";
import { evaluateSignals, type Signal } from "../lib/xchart-pro/signals/evaluate.ts";

const sig = (index: number, direction: Signal["direction"], status: Signal["status"] = "confirmed", time = 1_700_000_000 + index * 86_400): Signal => ({
  ruleId: "macd.signal_cross", indicator: "macd", direction, index, time, availableAt: status === "confirmed" ? time + 86_400 : null, referencePrice: 100 + index, status, values: {}, filters: [],
});
const make = (id: string, uid: string, params: Record<string, number> = {}): IndicatorRef => ({ uid, id, params });

test("display modes: what each shows; signals are evaluated whenever markers or alerts are on", () => {
  assert.deepEqual(DISPLAY_MODES.map((m) => [m, modeShows(m)]), [
    ["indicator", { indicator: true, markers: false, alerts: false }],
    ["signals", { indicator: false, markers: true, alerts: false }],
    ["both", { indicator: true, markers: true, alerts: false }],
    ["alerts", { indicator: false, markers: false, alerts: true }],
    ["all", { indicator: true, markers: true, alerts: true }],
  ]);
});

test("a hidden oscillator keeps signalling: Signals only hides the pane, the signal uses the same parameters", () => {
  const add = addSignal([make("ema", "e1")], [], "rsi.level_exit", "u1", "s1", (id, uid) => make(id, uid, { length: 9 }));
  assert.equal(add.indicators.length, 2);
  const cfg = { ...add.configs[0], mode: "signals" as const };
  const inds = applyModes(add.indicators, [cfg]);
  const rsi = inds.find((i) => i.id === "rsi")!;
  assert.equal(rsi.hidden, true, "pane hidden");
  assert.deepEqual(effectiveParams(cfg, inds), { length: 9 }, "signal still reads the hidden indicator's settings");
  const bars = Array.from({ length: 300 }, (_, i) => { const c = 100 + 12 * Math.sin(i / 6); return { t: 1_700_000_000 + i * 86_400, o: c, h: c + 1, l: c - 1, c, v: 1000 }; });
  const shown = evaluateSignals(SIGNAL_RULE_BY_ID["rsi.level_exit"], bars, { params: effectiveParams({ ...cfg, mode: "both" }, applyModes(add.indicators, [{ ...cfg, mode: "both" }])) });
  const hidden = evaluateSignals(SIGNAL_RULE_BY_ID["rsi.level_exit"], bars, { params: effectiveParams(cfg, inds) });
  assert.equal(hidden.status, "ok");
  assert.ok(hidden.status === "ok" && hidden.value.signals.length > 0);
  assert.deepEqual(hidden, shown);
  // Back to a mode that draws the indicator shows it again; a disabled config leaves visibility alone.
  assert.equal(applyModes(inds, [{ ...cfg, mode: "all" }]).find((i) => i.id === "rsi")!.hidden, false);
  assert.equal(applyModes(inds, [{ ...cfg, enabled: false }]).find((i) => i.id === "rsi")!.hidden, true);
  // Two signals on one indicator: drawn when any enabled one shows it.
  const two = [cfg, { ...defaultConfig("rsi.midline", "s2", rsi.uid), mode: "both" as const }];
  assert.equal(applyModes(inds, two).find((i) => i.id === "rsi")!.hidden, false);
});

test("adding a signal links the first instance of its indicator, or adds one; the limit holds", () => {
  const a = addSignal([make("macd", "m1", { fast: 8 })], [], "macd.zero_cross", "new", "s1", (id, uid) => make(id, uid));
  assert.equal(a.indicators.length, 1);
  assert.equal(a.configs[0].indicatorUid, "m1");
  assert.deepEqual(effectiveParams(a.configs[0], a.indicators), { fast: 8 });
  const full = Array.from({ length: MAX_SIGNAL_CONFIGS }, (_, i) => defaultConfig("macd.zero_cross", `x${i}`));
  assert.equal(addSignal([], full, "rsi.level_exit", "u", "s", (id, uid) => make(id, uid)).configs.length, MAX_SIGNAL_CONFIGS);
  assert.equal(addSignal([], [], "no.such.rule", "u", "s", (id, uid) => make(id, uid)).configs.length, 0);
});

test("saved configs are sanitised: unknown rules and ids dropped, values clamped, text cleaned; old layouts load", () => {
  assert.deepEqual(sanitizeConfigs(undefined), [], "layouts saved before S.02 have no signals field");
  assert.deepEqual(sanitizeConfigs("x"), []);
  assert.equal(sanitizeConfig({ id: "a", ruleId: "nope" }), null);
  assert.equal(sanitizeConfig({ id: "bad id!", ruleId: "rsi.level_exit" }), null);
  const c = sanitizeConfig({
    id: "a", ruleId: "rsi.level_exit", mode: "weird", labelKind: "x", cooldownBars: 1e9, spacingBars: -4, params: { length: 99_999, evil: 1 },
    marker: { shape: "skull", size: "xl", colors: { bullish: "red", bearish: "#123456" }, texts: { bullish: "<b>GO</b>\u0007 this label is far too long to keep" } },
  })!;
  assert.equal(c.mode, "both");
  assert.equal(c.labelKind, "buy-sell");
  assert.equal(c.cooldownBars, 500);
  assert.equal(c.spacingBars, 0);
  assert.deepEqual(c.params, { length: 500 });
  assert.equal(c.marker.shape, "arrow");
  assert.equal(c.marker.size, "m");
  assert.equal(c.marker.colors.bullish, "#22c55e");
  assert.equal(c.marker.colors.bearish, "#123456");
  assert.ok(!/[<>\u0007]/.test(c.marker.texts.bullish) && c.marker.texts.bullish.length <= 24, c.marker.texts.bullish);
  const many = sanitizeConfigs([...Array.from({ length: 40 }, (_, i) => ({ id: `s${i}`, ruleId: "rsi.level_exit" })), { id: "s1", ruleId: "rsi.level_exit" }]);
  assert.equal(many.length, MAX_SIGNAL_CONFIGS);
  assert.equal(new Set(many.map((x) => x.id)).size, many.length);
  // A sanitised config survives a JSON round trip unchanged.
  assert.deepEqual(sanitizeConfig(JSON.parse(JSON.stringify(c))), c);
});

test("label vocabulary: SELL and exits never imply opening a short; labels are never orders", () => {
  const c = defaultConfig("macd.signal_cross", "a");
  const word = (k: SignalConfig["labelKind"], d: Signal["direction"]) => labelWord({ ...c, labelKind: k }, d);
  assert.deepEqual(LABEL_KINDS.map((k) => [word(k, "bullish"), word(k, "bearish")]), [["BUY", "SELL"], ["Bullish", "Bearish"], ["Long entry", "Long exit"], ["Short exit", "Short entry"]]);
  assert.match(LABEL_MEANING["buy-sell"].bearish, /does not mean opening a short/);
  assert.match(LABEL_MEANING.long.bearish, /not opening a short/);
  assert.match(LABEL_MEANING.short.bullish, /not opening a long/);
  for (const k of LABEL_KINDS) for (const d of ["bullish", "bearish"] as const) assert.doesNotMatch(LABEL_MEANING[k][d], /(?<!no )order (is|will be) (placed|sent)/i);
  // Custom text replaces the word only.
  assert.equal(labelWord({ ...c, marker: { ...c.marker, texts: { bullish: "Up", bearish: "" } } }, "bullish"), "Up");
});

test("marker label: name, reference price, time, developing flag and info icon", () => {
  const c = defaultConfig("macd.signal_cross", "a");
  const rule = SIGNAL_RULE_BY_ID["macd.signal_cross"];
  assert.equal(labelFor(c, rule, sig(5, "bullish"), () => "T"), "BUY · MACD ⓘ");
  const all = { ...c, marker: { ...c.marker, showPrice: true, showTime: true, showInfo: false } };
  assert.equal(labelFor(all, rule, sig(5, "bearish"), () => "T"), "SELL · MACD · 105.00 · T");
  assert.equal(labelFor(all, rule, sig(5, "bearish", "developing"), () => "T"), "SELL · MACD · 105.00 · T (developing)");
});

test("which signals are drawn: direction toggles, latest only, spacing (display only)", () => {
  const list = [sig(10, "bullish"), sig(12, "bearish"), sig(13, "bullish"), sig(30, "bearish")];
  const c = defaultConfig("macd.signal_cross", "a");
  assert.equal(visibleSignals(c, list).length, 4);
  assert.deepEqual(visibleSignals({ ...c, show: { bullish: true, bearish: false } }, list).map((s) => s.index), [10, 13]);
  assert.deepEqual(visibleSignals({ ...c, history: "latest" }, list).map((s) => s.index), [30]);
  assert.deepEqual(visibleSignals({ ...c, history: "latest", show: { bullish: true, bearish: false } }, list).map((s) => s.index), [13]);
  assert.deepEqual(visibleSignals({ ...c, spacingBars: 3 }, list).map((s) => s.index), [10, 13, 30]);
  assert.equal(list.length, 4, "input untouched");
});

test("alerts: only a new confirmed signal on the latest completed bar, recently closed, once, in an alert mode", () => {
  const all = { ...defaultConfig("macd.signal_cross", "a"), mode: "all" as const };
  const last = sig(20, "bullish");
  const now = last.availableAt! + 60;
  const list = [sig(5, "bearish"), last, sig(21, "bearish", "developing")];
  assert.deepEqual(newAlerts("X|1D", all, list, 20, new Set(), now, 86_400), [last]);
  assert.deepEqual(newAlerts("X|1D", all, list, 20, new Set([alertKey("X|1D", all, last)]), now, 86_400), [], "never twice");
  assert.deepEqual(newAlerts("X|1D", all, list, 21, new Set(), now, 86_400), [], "developing signals never alert");
  assert.deepEqual(newAlerts("X|1D", all, list, 20, new Set(), last.availableAt! + 3 * 86_400, 86_400), [], "an old signal on the last bar does not alert when the chart opens later");
  assert.deepEqual(newAlerts("X|1D", { ...all, mode: "both" }, list, 20, new Set(), now, 86_400), [], "mode without alerts");
  assert.deepEqual(newAlerts("X|1D", { ...all, mode: "alerts" }, list, 20, new Set(), now, 86_400), [last]);
  assert.deepEqual(newAlerts("X|1D", { ...all, enabled: false }, list, 20, new Set(), now, 86_400), []);
  assert.deepEqual(newAlerts("X|1D", { ...all, show: { bullish: false, bearish: true } }, list, 20, new Set(), now, 86_400), []);
  assert.notEqual(alertKey("X|1D", all, last), alertKey("X|1h", all, last), "scoped by instrument and timeframe");
});

test("alert baseline: signals present when a chart opens or alerts are switched on never alert; later bars do", () => {
  const open = sig(20, "bullish");
  const first = baselineAlerts(undefined, open.time, [open]);
  assert.deepEqual(first.alerts, [], "already loaded at the first evaluation");
  assert.equal(first.baseline, open.time);
  assert.deepEqual(baselineAlerts(first.baseline, open.time, [open]).alerts, [], "same bar again");
  const next = sig(21, "bearish");
  const second = baselineAlerts(first.baseline, next.time, [next]);
  assert.deepEqual(second.alerts, [next]);
  assert.equal(second.baseline, next.time);
});

test("alerts are gated on bars and layout of the current symbol and timeframe", () => {
  const src = readFileSync(new URL("../components/chart/chart-terminal.tsx", import.meta.url), "utf8");
  assert.match(src, /barsKey !== scope \|\| loadedFor !== symbol/);
  assert.match(readFileSync(new URL("../components/chart/use-bars.ts", import.meta.url), "utf8"), /key: `\$\{symbol\}\|\$\{tf\}`/);
});

test("live confirmation follows the bar snapshot's arrival, not a running clock", () => {
  const src = readFileSync(new URL("../components/chart/pro/use-chart-signals.ts", import.meta.url), "utf8");
  assert.doesNotMatch(src, /setInterval/);
  assert.match(src, /\}, \[bars\]\);/);
});

test("apply to other instruments: re-linked to the target's indicator or one is added; same rule replaced", () => {
  const srcInds = [make("rsi", "r1", { length: 7 })];
  const src = [{ ...defaultConfig("rsi.level_exit", "s1", "r1"), mode: "signals" as const }];
  const target = { indicators: [make("ema", "e1")], signals: [defaultConfig("rsi.level_exit", "old"), defaultConfig("macd.zero_cross", "keep")] };
  const r = applyToLayout(target, src, srcInds, make, "T");
  const added = r.indicators.find((i) => i.id === "rsi")!;
  assert.deepEqual(added.params, { length: 7 });
  assert.equal(added.hidden, true, "display mode applied on the target");
  assert.deepEqual(r.signals.map((s) => s.id).sort(), ["keep", "s1"]);
  assert.equal(r.signals.find((s) => s.id === "s1")!.indicatorUid, added.uid);
  const existing = applyToLayout({ indicators: [make("rsi", "rX", { length: 21 })] }, src, srcInds, make, "T");
  assert.equal(existing.indicators.length, 1);
  assert.equal(existing.signals[0].indicatorUid, "rX", "linked to the target's own RSI and its settings");
});

test("parameters are snapshotted so a signal keeps its settings when its indicator is removed; portable configs drop links", () => {
  const cfg = defaultConfig("rsi.level_exit", "s1", "r1");
  const synced = syncParams([cfg], [make("rsi", "r1", { length: 5 })]);
  assert.deepEqual(synced[0].params, { length: 5 });
  assert.deepEqual(effectiveParams(synced[0], []), { length: 5 }, "indicator removed");
  assert.equal(syncParams(synced, [make("rsi", "r1", { length: 5 })])[0], synced[0], "unchanged object when nothing changed");
  const p = portableConfigs(synced, [make("rsi", "r1", { length: 6 })]);
  assert.equal(p[0].indicatorUid, undefined);
  assert.deepEqual(p[0].params, { length: 6 });
  const r = restoreDefaults({ ...synced[0], enabled: false, mode: "alerts", cooldownBars: 9, marker: { ...synced[0].marker, shape: "circle" } });
  assert.equal(r.enabled, false);
  assert.equal(r.mode, "both");
  assert.equal(r.cooldownBars, 0);
  assert.equal(r.marker.shape, "arrow");
  assert.deepEqual(r.params, { length: 5 });
});

test("info panel wording: reference price is not an execution price; no win rate or probability", () => {
  const src = readFileSync(new URL("../components/chart/pro/signals-panel.tsx", import.meta.url), "utf8");
  assert.match(src, /not an execution price/);
  assert.match(src, /No historical win rate is shown/);
  assert.match(src, /SELL never means opening a short/);
  assert.doesNotMatch(src, /probability of (success|winning)|win rate: \d/i);
});
