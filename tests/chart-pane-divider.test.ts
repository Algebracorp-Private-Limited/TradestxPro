import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const chart = readFileSync(new URL("../components/chart/price-chart.tsx", import.meta.url), "utf8");
const engine = readFileSync(new URL("../components/chart/engine.ts", import.meta.url), "utf8");
const xv = readFileSync(new URL("../components/chart/pro/xvolume-panel.tsx", import.meta.url), "utf8");

test("pane legends start below the divider's grab band, so they never cover the divider", () => {
  const band = Number(/export const SEP_BAND_PX = (\d+);/.exec(engine)?.[1]);
  assert.ok(band >= 6, "mouse grab band at least 6 px either side");
  assert.match(engine, /pointerType === "touch" \|\| pointerType === "pen" \? 16 : SEP_BAND_PX/, "the engine's hit band is the shared constant");
  const top = /style=\{\{ top: p\.top \+ SEP_BAND_PX \+ (\d+) \}\}/.exec(chart);
  assert.ok(top, "pane legend offset is derived from the band");
  assert.doesNotMatch(chart, /style=\{\{ top: p\.top \+ 2 \}\}/, "the old offset (2 px under the line) is gone");
  assert.match(chart, /select-none font-mono/, "legend text is not selectable by a drag that starts on it");
});

test("a session (daily) volume profile on a daily chart explains it needs intraday bars and a broker login", () => {
  assert.match(xv, /settings\.period === "session" && !intraday \? SESSION_NEEDS_INTRADAY/);
  assert.match(xv, /reconnect Dhan or ICICI Direct on the Brokers page/);
});

test("lower panes fill their height: a 3% margin, not 10%", () => {
  assert.match(engine, /export const SUBPANE_PAD = 0\.03;/);
  assert.match(engine, /\{ pad: SUBPANE_PAD, levels: spec\.levels, range: spec\.range \}/);
  assert.doesNotMatch(engine, /\{ pad: 0\.1, levels: spec\.levels/);
});

test("an indicator's own range (RSI 0–100) bounds the pane instead of fixing it; a user's scale range stays fixed", () => {
  assert.match(engine, /const manual = spec\?\.range;\n/, "only a user's scale range is applied as-is");
  assert.match(engine, /if \(opts\.range\) \{[\s\S]{0,200}min = Math\.max\(min, Math\.min\(lo, hi\)\);[\s\S]{0,80}max = Math\.min\(max, Math\.max\(lo, hi\)\);/, "fit, then clamp to the indicator's range");
  assert.match(engine, /if \(ps\.auto \|\| baseSpec\?\.range\) \{ ps\.min = L\.min; ps\.max = L\.max; \}/, "a bounded pane can still be scaled by hand");
});
