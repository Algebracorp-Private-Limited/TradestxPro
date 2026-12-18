import test from "node:test";
import assert from "node:assert/strict";
import { CHART_INDICATORS, CHART_INDICATOR_BY_ID } from "../lib/ta/chart-catalog.ts";
import * as ta from "../lib/ta/indicators.ts";
import {
  MACD_RULES, NON_DIRECTIONAL, isFilteredVariant, NON_DIRECTIONAL_REASONS, SIGNAL_RULES, SIGNAL_RULE_BY_ID, distinctMethodCount, rulesForIndicator, signalInventory,
} from "../lib/xchart-pro/signals/registry.ts";
import { PRESENTATION_ONLY, evaluateSignals, templateInputs, type Signal } from "../lib/xchart-pro/signals/evaluate.ts";
import type { Bar } from "../lib/ta/catalog.ts";

function walk(n: number, seed = 7, withVolume = true): Bar[] {
  let s = seed;
  const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  const out: Bar[] = [];
  let p = 100;
  for (let i = 0; i < n; i++) {
    const o = p;
    p *= 1 + (rnd() - 0.5) * 0.04;
    out.push({ t: 1.7e9 + i * 86400, o, h: Math.max(o, p) * (1 + rnd() * 0.01), l: Math.min(o, p) * (1 - rnd() * 0.01), c: p, v: withVolume ? 1000 + rnd() * 5000 : 0 });
  }
  return out;
}
const BARS = walk(700);
const run = (id: string, bars: Bar[] = BARS, o: Parameters<typeof evaluateSignals>[2] = {}) => {
  const r = evaluateSignals(SIGNAL_RULE_BY_ID[id], bars, { barSeconds: 86400, ...o });
  assert.equal(r.status, "ok", `${id}: ${r.status === "unavailable" ? r.reason : ""}`);
  return r.status === "ok" ? r.value : (null as never);
};
const key = (s: Signal) => `${s.index}:${s.direction}`;

test("every chart indicator is covered by a rule or classified as non-directional with a reason", () => {
  const inv = signalInventory();
  assert.equal(inv.length, CHART_INDICATORS.length);
  for (const r of inv) assert.ok(r.rules.length > 0 || r.nonDirectional, `${r.id} is neither covered nor classified`);
  for (const [id, reason] of Object.entries(NON_DIRECTIONAL)) {
    assert.ok(CHART_INDICATOR_BY_ID[id], `classified indicator ${id} exists`);
    assert.ok(reason in NON_DIRECTIONAL_REASONS);
    assert.equal(rulesForIndicator(id).length, 0, `non-directional ${id} must not have a directional rule`);
  }
  // Pure volatility measures never get a buy/sell rule.
  for (const id of ["atr", "natr", "hv", "stddev", "bbw"]) assert.equal(rulesForIndicator(id).length, 0);
});

test("rules are well formed: unique ids, existing indicators and outputs, documented methodology", () => {
  const ids = SIGNAL_RULES.map((r) => r.id);
  assert.equal(new Set(ids).size, ids.length);
  for (const r of SIGNAL_RULES) {
    const def = CHART_INDICATOR_BY_ID[r.indicator];
    assert.ok(def, r.id);
    const p = Object.fromEntries(def.params.map((x) => [x.key, x.default]));
    const outs = new Set(def.compute(BARS, p, { intraday: false }).map((o) => o.key));
    for (const k of templateInputs(r.template)) if (!k.startsWith("__")) assert.ok(outs.has(k), `${r.id} reads ${k}, not an output of ${r.indicator}`);
    if (r.template.kind === "fast-slow") assert.ok(r.template.lengthKey in p, `${r.id} length key`);
    for (const f of ["name", "bullish", "bearish", "confirmation", "methodology"] as const) assert.ok(r[f].length > 8, `${r.id} ${f}`);
    assert.equal(r.timing, "bar-close");
    assert.equal(r.version, 1);
    assert.ok(r.tests.length);
    if (r.equivalentTo) assert.ok(SIGNAL_RULE_BY_ID[r.equivalentTo], `${r.id} equivalent`);
  }
  // Equivalents and filtered variants are not counted as separate methods.
  assert.equal(distinctMethodCount(), SIGNAL_RULES.filter((r) => !r.equivalentTo && !isFilteredVariant(r)).length);
  assert.ok(isFilteredVariant(SIGNAL_RULE_BY_ID["macd.signal_cross_mtf"]) && !isFilteredVariant(SIGNAL_RULE_BY_ID["adx.dmi_cross"]));
  assert.ok(distinctMethodCount() < SIGNAL_RULES.length);
});

test("the addendum's indicator list (B.04) and MACD modes (B.03) are covered", () => {
  const required = ["sma", "ema", "wma", "hma", "dema", "tema", "kama", "vwma", "rsi", "stoch", "stochrsi", "macd", "supertrend", "bb", "keltner", "donchian", "vwap", "avwap", "psar",
    "ichimoku", "adx", "cci", "willr", "roc", "mom", "ao", "mfi", "obv", "cmf", "aroon", "vortex", "fisher", "chandelier", "volstop"];
  for (const id of required) assert.ok(rulesForIndicator(id).length > 0, `no rule for ${id}`);
  const modes = ["macd.signal_cross", "macd.zero_cross", "macd.hist_sign", "macd.hist_turn", "macd.divergence", "macd.signal_cross_trend", "macd.signal_cross_volume", "macd.signal_cross_mtf"];
  assert.deepEqual(MACD_RULES.map((r) => r.id), modes);
  const macd = CHART_INDICATOR_BY_ID.macd.params;
  assert.deepEqual(macd.map((p) => [p.key, p.default]), [["fast", 12], ["slow", 26], ["signal", 9]]);
  // Several independent methods per indicator are allowed (RSI: level exit, midline, divergence).
  assert.ok(rulesForIndicator("rsi").length >= 3);
});

test("MACD signal-line crossover matches the TA engine; histogram sign reversal is the same signal", () => {
  const close = BARS.map((b) => b.c);
  const m = ta.macd(close, 12, 26, 9);
  const expected: string[] = [];
  let last = 0;
  for (let i = 1; i < close.length; i++) {
    const a = m.macd[i] - m.signal[i], b = m.macd[i - 1] - m.signal[i - 1];
    if (![a, b].every(Number.isFinite)) continue;
    const d = a > 0 && b <= 0 ? 1 : a < 0 && b >= 0 ? -1 : 0;
    if (d && d !== last) { expected.push(`${i}:${d > 0 ? "bullish" : "bearish"}`); last = d; }
  }
  const got = run("macd.signal_cross").signals.map(key);
  assert.ok(got.length > 10);
  assert.deepEqual(got, expected);
  assert.deepEqual(run("macd.hist_sign").signals.map(key), got);
  // Changing the settings changes the signals (parameters are honoured).
  assert.notDeepEqual(run("macd.signal_cross", BARS, { params: { fast: 5, slow: 35, signal: 5 } }).signals.map(key), got);
  // Filtered variants only remove signals.
  for (const id of ["macd.signal_cross_trend", "macd.signal_cross_volume", "macd.signal_cross_mtf"]) {
    const f = run(id).signals;
    assert.ok(f.length < got.length + 1);
    for (const s of f) { assert.ok(s.filters.length > 0, id); }
  }
});

test("no future-bar leakage: every rule's confirmed signals on a prefix equal the full run's signals up to that bar", () => {
  for (const r of SIGNAL_RULES) {
    const full = run(r.id).signals;
    for (const cut of [150, 333, 520]) {
      const pre = run(r.id, BARS.slice(0, cut)).signals.map(key);
      const want = full.filter((s) => s.index < cut).map(key);
      assert.deepEqual(pre, want, `${r.id} at ${cut}`);
    }
    // Values recorded on each signal are the series values at that bar, and every signal is after warm-up.
    const res = run(r.id);
    for (const s of res.signals) {
      assert.ok(res.firstValidIndex !== null && s.index >= res.firstValidIndex, r.id);
      assert.equal(s.status, "confirmed");
      assert.equal(s.referencePrice, BARS[s.index].c);
      assert.equal(s.availableAt, BARS[s.index].t + 86400);
      // Split-line templates (Supertrend) have one side blank by design; every other input is finite.
      const vals = Object.values(s.values).map((v) => v.current);
      if (r.template.kind === "side-flip") assert.ok(vals.some(Number.isFinite), r.id);
      else for (const v of vals) assert.ok(Number.isFinite(v), `${r.id} non-finite input`);
    }
  }
});

test("confirmed by default; developing signals only on request, marked, and withheld on stale data", () => {
  const all = run("ema.price_cross").signals;
  const last = all[all.length - 1];
  const completed = last.index; // the bar of the last signal is still forming
  const conf = run("ema.price_cross", BARS, { completed });
  assert.ok(conf.signals.every((s) => s.index < completed && s.status === "confirmed"));
  const dev = run("ema.price_cross", BARS.slice(0, completed + 1), { completed, includeDeveloping: true }).signals;
  assert.equal(dev[dev.length - 1].status, "developing");
  assert.equal(dev[dev.length - 1].index, completed);
  const now = BARS[completed].t + 86400 * 20;
  const stale = run("ema.price_cross", BARS.slice(0, completed + 1), { completed, includeDeveloping: true, now });
  assert.equal(stale.stale, true);
  assert.ok(stale.signals.every((s) => s.status === "confirmed"));
});

test("missing data: no volume → volume rules unavailable; gaps and warm-up give no signals", () => {
  const noVol = walk(300, 11, false);
  for (const id of ["obv.ma_cross", "cmf.zero_cross", "vwma.price_cross", "macd.signal_cross_volume", "mfi.level_exit"]) {
    const r = evaluateSignals(SIGNAL_RULE_BY_ID[id], noVol, {});
    assert.equal(r.status, "unavailable", id);
  }
  assert.equal(evaluateSignals(SIGNAL_RULE_BY_ID["rsi.level_exit"], noVol, {}).status, "ok");
  // A gap (NaN close) never produces a signal on the bars that read it.
  const gap = BARS.map((b, i) => (i >= 300 && i < 303 ? { ...b, c: NaN } : b));
  for (const id of ["ema.price_cross", "rsi.level_exit", "macd.signal_cross", "bb.band_reentry"]) {
    for (const s of run(id, gap).signals) assert.ok(!(s.index >= 300 && s.index <= 303), `${id} at ${s.index}`);
  }
  assert.deepEqual(evaluateSignals(SIGNAL_RULE_BY_ID["ema.price_cross"], BARS.slice(0, 2), {}).status, "ok");
});

test("duplicate suppression and cooldown", () => {
  const raw = run("macd.hist_turn", BARS, { suppressDuplicates: false }).signals;
  const dedup = run("macd.hist_turn").signals;
  assert.ok(raw.length > dedup.length);
  for (let i = 1; i < dedup.length; i++) assert.notEqual(dedup[i].direction, dedup[i - 1].direction);
  const cool = run("ema.price_cross", BARS, { cooldownBars: 10 }).signals;
  for (let i = 1; i < cool.length; i++) assert.ok(cool[i].index - cool[i - 1].index > 10);
});

test("divergence: built case is found and dated at the confirming bar, not at the swing", () => {
  // Down-leg to a low, bounce, then a lower low on weaker momentum (a slower fall).
  const closes: number[] = [];
  for (let i = 0; i < 60; i++) closes.push(150 - i * 0.2);
  for (let i = 0; i < 25; i++) closes.push(138 - i * 1.2); // sharp fall → low A
  for (let i = 0; i < 15; i++) closes.push(108 + i * 1.0); // bounce
  for (let i = 0; i < 30; i++) closes.push(123 - i * 0.6); // slow fall to a lower low B
  for (let i = 0; i < 15; i++) closes.push(105.6 + i * 0.8);
  const bars: Bar[] = closes.map((c, i) => ({ t: 1.7e9 + i * 86400, o: c, h: c + 0.3, l: c - 0.3, c, v: 1000 }));
  const sig = run("macd.divergence", bars).signals.filter((s) => s.direction === "bullish");
  assert.ok(sig.length >= 1, "bullish divergence found");
  const lowB = 60 + 25 + 15 + 29; // index of the second low
  assert.ok(sig.some((s) => s.index === lowB + 3), `dated at ${lowB + 3}: ${sig.map((s) => s.index)}`);
});

test("generated documents are current and the addendum register is consistent", async () => {
  const { readFileSync } = await import("node:fs");
  const { renderAddendumStatusMarkdown, renderSignalInventoryMarkdown } = await import("../lib/xchart-pro/signals/docs.ts");
  const { ADDENDUM_ITEMS, CORRECTIVE_PACKAGES, ADDENDUM_STATUSES } = await import("../lib/xchart-pro/signals/addendum.ts");
  assert.equal(readFileSync("docs/project/XCHART_INDICATOR_SIGNAL_INVENTORY.md", "utf8"), renderSignalInventoryMarkdown() + "\n");
  assert.equal(readFileSync("docs/project/XCHART_SIGNALS_ADDENDUM_STATUS.md", "utf8"), renderAddendumStatusMarkdown() + "\n");
  const pkgs = new Set(CORRECTIVE_PACKAGES.map((p) => p.id));
  for (const i of ADDENDUM_ITEMS) {
    assert.ok(pkgs.has(i.pkg), i.id);
    assert.ok((ADDENDUM_STATUSES as readonly string[]).includes(i.status));
    // Nothing is claimed as implemented without evidence.
    if (i.status === "Implemented" || i.status === "In progress") assert.notEqual(i.evidence, "—", i.id);
    if (i.status === "Blocked") assert.ok(i.note && i.note.length > 20, `${i.id} blocked without a reason`);
  }
  // Corrective packages never renumber B.01–B.70: every corrected id is an existing B package.
  for (const p of CORRECTIVE_PACKAGES) for (const b of p.corrects) assert.match(b, /^B\.(0[1-9]|[1-6]\d|70)$/);
});

test("no leakage at any setting: every rule stays causal with each indicator parameter at its minimum and maximum", () => {
  const bars = BARS.slice(0, 420);
  for (const r of SIGNAL_RULES) {
    const def = CHART_INDICATOR_BY_ID[r.indicator];
    for (const p of def.params) {
      if (p.kind === "bool" || p.kind === "select") continue;
      // Lengths are capped so the warm-up fits in the series; the point is the extremes of shifts and multipliers.
      for (const v of [p.min, Math.min(p.max, 120)]) {
        const params = { [p.key]: v };
        const full = run(r.id, bars, { params }).signals;
        const pre = run(r.id, bars.slice(0, 300), { params }).signals.map(key);
        assert.deepEqual(pre, full.filter((s) => s.index < 300).map(key), `${r.id} ${p.key}=${v}`);
      }
    }
  }
  // The VWAP display offset is ignored by signals (it only moves the drawn line).
  assert.deepEqual(run("vwap.price_cross", BARS, { params: { offset: -3 } }).signals.map(key), run("vwap.price_cross").signals.map(key));
});

test("developing signals follow the same duplicate and cooldown rules as confirmed ones", () => {
  const all = run("ema.price_cross").signals;
  const b = all[all.length - 1];
  const bars = BARS.slice(0, b.index + 1);
  // As a confirmed bar and as a forming bar, the last bar gives the same answer under a long cooldown.
  const asConfirmed = run("ema.price_cross", bars, { cooldownBars: 300 }).signals.filter((s) => s.index === b.index);
  const asDeveloping = run("ema.price_cross", bars, { cooldownBars: 300, completed: b.index, includeDeveloping: true }).signals.filter((s) => s.index === b.index);
  assert.equal(asDeveloping.length, asConfirmed.length);
  const plain = run("ema.price_cross", bars, { completed: b.index, includeDeveloping: true }).signals.filter((s) => s.index === b.index);
  assert.equal(plain.length, 1);
  assert.equal(plain[0].status, "developing");
});

test("missing candles never carry a signal, for every rule", () => {
  // Gaps of each price field at scattered bars; indicators may carry values across them, signals must not.
  const holes = new Set([61, 62, 140, 233, 234, 235, 400, 555]);
  const fields = ["c", "o", "h", "l"] as const;
  const gappy = BARS.map((b, i) => (holes.has(i) ? { ...b, [fields[i % 4]]: NaN } : b));
  for (const r of SIGNAL_RULES) {
    for (const s of run(r.id, gappy).signals) {
      assert.ok(Number.isFinite(s.referencePrice), `${r.id} at ${s.index}`);
      assert.ok(!holes.has(s.index) && !holes.has(s.index - 1), `${r.id} signal next to a missing candle at ${s.index}`);
    }
  }
});

test("volume rules never signal on a candle with missing volume", () => {
  const holes = new Set([34, 35, 120, 260, 261, 444]);
  const gappy = BARS.map((b, i) => (holes.has(i) ? { ...b, v: NaN } : b));
  let volumeRules = 0;
  for (const r of SIGNAL_RULES) {
    if (!r.needs.includes("volume")) continue;
    volumeRules++;
    for (const s of run(r.id, gappy).signals) assert.ok(!holes.has(s.index) && !holes.has(s.index - 1), `${r.id} signal next to a missing volume at ${s.index}`);
  }
  assert.ok(volumeRules >= 15);
  // A price indicator set to read volume as its source is a volume rule too.
  const volIdx = CHART_INDICATOR_BY_ID.stochrsi.params.find((p) => p.key === "source")!.options!.indexOf("Volume");
  assert.ok(volIdx >= 0);
  for (const s of run("stochrsi.level_exit", gappy, { params: { source: volIdx } }).signals) assert.ok(!holes.has(s.index) && !holes.has(s.index - 1), `stochrsi(volume) at ${s.index}`);
  assert.equal(evaluateSignals(SIGNAL_RULE_BY_ID["stochrsi.level_exit"], walk(200, 5, false), { params: { source: volIdx } }).status, "unavailable");
});

test("display-only settings never change signals; every switch of a signalling indicator is classified", () => {
  for (const id of new Set(SIGNAL_RULES.map((r) => r.indicator))) {
    for (const p of CHART_INDICATOR_BY_ID[id].params) {
      if (p.kind === "bool") assert.ok(PRESENTATION_ONLY[id] && p.key in PRESENTATION_ONLY[id], `${id}.${p.key} is a switch not classified as display-only`);
    }
  }
  const base = run("vwap.price_cross").signals.map(key);
  assert.ok(base.length > 0);
  assert.deepEqual(run("vwap.price_cross", BARS, { params: { hideDaily: 1, band1: 0, offset: 5 } }).signals.map(key), base);
  assert.deepEqual(run("rsi.level_exit", BARS, { params: { zones: 0, bg: 1 } }).signals.map(key), run("rsi.level_exit").signals.map(key));
});

test("direction semantics: trend-following rules end a clean rise bullish and a clean fall bearish", () => {
  // Noisy flat base, then an exact linear rise and fall. Lines that reproduce an exact linear trend (linear regression,
  // TEMA) tie with price by construction and are excluded, as are filtered variants (their filters may rightly drop the
  // turn) and turn/divergence rules (not trend-following).
  let s = 3;
  const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  const closes: number[] = [];
  for (let i = 0; i < 250; i++) closes.push(100 + (rnd() - 0.5) * 2);
  for (let i = 0; i < 120; i++) closes.push(100 + i * 0.8);
  for (let i = 0; i < 120; i++) closes.push(196 - i * 0.8);
  const bars: Bar[] = closes.map((c, i) => ({ t: 1.7e9 + i * 86400, o: c - 0.1, h: c + 0.5, l: c - 0.5, c, v: 1000 + rnd() * 100 }));
  const families = new Set(["moving-average", "trailing-stop", "ichimoku", "adx", "vortex", "aroon", "macd", "tsi", "fisher", "itrend"]); // RVGI reads close − open, which these bars hold constant
  const momentum = new Set(["roc.zero_cross", "mom.zero_cross", "ao.zero_cross", "trix.zero_cross", "coppock.zero_cross", "dti.zero_cross", "lrslope.zero_cross", "pfe.zero_cross", "tdi.zero_cross"]);
  // PPO is MACD divided by the slow EMA, so on a steady linear rise it fades as price grows (a real property, not a sign error).
  const skip = new Set(["linreg.price_cross", "tema.price_cross", "tema.fast_slow_cross", "macd.divergence", "macd.hist_turn", "ppo.line_cross"]);
  let checked = 0, bullishTop = 0;
  for (const r of SIGNAL_RULES) {
    if (skip.has(r.id) || r.filters || !(families.has(r.family) || momentum.has(r.id))) continue;
    const sig = run(r.id, bars, { suppressDuplicates: false }).signals;
    const lastUp = sig.filter((x) => x.index < 370).at(-1), lastDn = sig.filter((x) => x.index < 490).at(-1);
    // A rule that never turned in the flat base may have no signal before the top; it must never end the rise bearish.
    assert.notEqual(lastUp?.direction, "bearish", `${r.id} at the top of the rise`);
    if (lastUp) bullishTop++;
    assert.equal(lastDn?.direction, "bearish", `${r.id} at the end of the fall`);
    checked++;
  }
  assert.ok(checked >= 40 && bullishTop >= 30, `${checked} rules checked, ${bullishTop} bullish at the top`);
});

test("TDI signals follow its direction output, not its strength line", () => {
  // Flat closes, then a steady decline: the trend strengthens while pointing down, so no bullish signal may appear.
  const closes = [...Array.from({ length: 71 }, () => 100), ...Array.from({ length: 60 }, (_, i) => 99 - i * 0.5)];
  const bars: Bar[] = closes.map((c, i) => ({ t: 1.7e9 + i * 86400, o: c, h: c + 0.2, l: c - 0.2, c, v: 1000 }));
  const sig = run("tdi.zero_cross", bars).signals;
  assert.ok(sig.every((s) => s.direction === "bearish"), JSON.stringify(sig.map((s) => [s.index, s.direction])));
  assert.equal(SIGNAL_RULE_BY_ID["tdi.zero_cross"].template.kind === "zero-cross" && (SIGNAL_RULE_BY_ID["tdi.zero_cross"].template as { a: string }).a, "dir");
});
