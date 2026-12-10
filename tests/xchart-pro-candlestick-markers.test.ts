import { test } from "node:test";
import assert from "node:assert/strict";
import { abbreviate, completedCount, filterDetections, MAX_MARKERS, summarize, tfSeconds, toMarkers, type CandleDetection } from "../lib/xchart-pro/pattern-markers.ts";
import { PATTERN_CATEGORIES, WORKSPACE_ACTIONS } from "../lib/xchart-pro/workspace.ts";

const C = { bullish: "g", bearish: "r", neutral: "n" };
const det = (o: Partial<CandleDetection>): CandleDetection => ({
  pattern: "CDLENGULFING", name: "Engulfing", type: "reversal", source: "talib", direction: "bullish", breakout: null,
  time: 100, startTime: 99, patternHigh: 10, patternLow: 9, confirmation: "", invalidation: "", status: "pending", ...o,
});

test("completed bars: a bar is used only after its whole period has elapsed", () => {
  const day = 86400;
  const times = [0, day, 2 * day];
  assert.equal(completedCount(times, "1D", 3 * day), 3, "the last bar's period ended exactly now");
  assert.equal(completedCount(times, "1D", 3 * day - 1), 2, "one second before: the last bar is still forming");
  assert.equal(completedCount([0, 300, 600], "5m", 650), 2);
  assert.equal(completedCount([0, 300], "7x", 1), 2, "unknown timeframe: no trimming possible");
  assert.equal(tfSeconds("1h"), 3600);
});

test("filters by direction and by pattern type", () => {
  const d = [det({}), det({ direction: "bearish", time: 101 }), det({ direction: "neutral", type: "indecision", time: 102 }), det({ type: "continuation", time: 103 })];
  assert.equal(filterDetections(d, "all").length, 4);
  assert.equal(filterDetections(d, "bullish").length, 2);
  assert.equal(filterDetections(d, "bearish").length, 1);
  assert.equal(filterDetections(d, "indecision").length, 1);
  assert.equal(filterDetections(d, "continuation").length, 1);
  assert.equal(filterDetections(d, "reversal").length, 2);
  const s = summarize(d);
  assert.deepEqual([s.total, s.bullish, s.bearish, s.neutral, s.patterns], [4, 2, 1, 1, 1]);
});

test("markers: bullish below, others above, same bar and side grouped, unknown times skipped", () => {
  const times = [100, 101, 102];
  const m = toMarkers([
    det({ time: 100 }),
    det({ time: 100, name: "Hammer", pattern: "CDLHAMMER" }),
    det({ time: 101, direction: "bearish", name: "Three Black Crows" }),
    det({ time: 102, direction: "neutral", name: "Doji" }),
    det({ time: 102, direction: "bearish", name: "Shooting Star" }),
    det({ time: 999 }),
  ], times, C);
  assert.equal(m.length, 3);
  assert.deepEqual(m[0], { index: 0, position: "below", color: "g", text: "E+1", title: "Engulfing (bullish, pending); Hammer (bullish, pending)" });
  assert.equal(m[1].position, "above");
  assert.equal(m[1].text, "TBC");
  assert.equal(m[1].color, "r");
  assert.equal(m[2].color, "n", "mixed directions on one marker use the neutral colour");
});

test("markers are capped to the most recent bars", () => {
  const times = Array.from({ length: MAX_MARKERS + 50 }, (_, i) => i);
  const m = toMarkers(times.map((t) => det({ time: t })), times, C);
  assert.equal(m.length, MAX_MARKERS);
  assert.equal(m[0].index, 50);
});

test("abbreviations", () => {
  assert.equal(abbreviate("Three White Soldiers"), "TWS");
  assert.equal(abbreviate("Narrow Range (NR7)"), "NR");
  assert.equal(abbreviate("Takuri (Dragonfly Doji with very long lower shadow)"), "T");
  assert.equal(abbreviate("Up/Down-gap Side-by-side White Lines").length, 3);
});

test("pattern menu entries for candlesticks are active actions", () => {
  assert.ok((WORKSPACE_ACTIONS as readonly string[]).includes("pattern-markers"));
  for (const id of ["candle-all", "candle-bull", "candle-bear", "continuation", "indecision"]) {
    const it = PATTERN_CATEGORIES.find((x) => x.id === id)!;
    assert.equal(it.status, "active", id);
  }
});
