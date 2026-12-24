import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { breakdown, CATEGORIES, directionalHit, forwardOutcome, metrics, MIN_SAMPLE, proposals, type Outcome, type Session } from "../lib/intelligence/xi/journal.ts";

const day = (i: number) => new Date(Date.UTC(2026, 10, 2 + i)).toISOString().slice(0, 10);
const bar = (i: number, o: number, h: number, l: number, c: number): Session => ({ d: day(i), o, h, l, c });

test("forward replay: entry, stop-before-target, gaps, horizon close and costs", () => {
  const rec = { side: "long" as const, entry: 100, stop: 95, target: 110, recordedD: day(0), horizon: "swing" };
  // The bar on the recorded date must never be used (no look-ahead): it touches the entry but is ignored.
  const hitTarget = forwardOutcome(rec, [bar(0, 99, 101, 98, 100), bar(1, 102, 103, 99.5, 101), bar(2, 104, 111, 103, 110)]);
  assert.equal(hitTarget.status, "closed");
  if (hitTarget.status === "closed") { assert.equal(hitTarget.entryD, day(1)); assert.equal(hitTarget.exit, "target"); assert.equal(hitTarget.grossPct, 10); assert.equal(hitTarget.netPct, 9.9); assert.equal(hitTarget.mfePct, 11); }
  const both = forwardOutcome(rec, [bar(1, 101, 101, 99, 100), bar(2, 100, 112, 94, 105)]);
  assert.ok(both.status === "closed" && both.exit === "stop" && both.exitPrice === 95, "a bar reaching stop and target counts as the stop");
  const gap = forwardOutcome(rec, [bar(1, 101, 101, 99, 100), bar(2, 90, 92, 89, 91)]);
  assert.ok(gap.status === "closed" && gap.exitPrice === 90, "a gap through the stop exits at the open");
  const never = forwardOutcome(rec, [1, 2, 3, 4, 5, 6].map((i) => bar(i, 103, 105, 102, 104)));
  assert.deepEqual(never, { status: "not_triggered", sessionsSeen: 5 });
  const horizon = forwardOutcome({ ...rec, horizon: "intraday" }, [bar(1, 100, 101, 99, 100.5)]);
  assert.ok(horizon.status === "closed" && horizon.exit === "horizon" && horizon.exitPrice === 100.5);
  const short = forwardOutcome({ ...rec, side: "short", entry: 100, stop: 105, target: 90 }, [bar(1, 99, 100.5, 98, 99), bar(2, 95, 96, 89, 90)]);
  assert.ok(short.status === "closed" && short.exit === "target" && short.grossPct === 10);
  assert.equal(forwardOutcome(rec, [{ d: day(1), o: null, h: null, l: null, c: 100 }]).status, "unavailable", "closing prices only: not replayed");
  assert.equal(forwardOutcome(rec, []).status, "unavailable");
});

test("directional accuracy needs the whole horizon", () => {
  const s = [bar(0, 100, 100, 100, 100), ...[1, 2, 3].map((i) => bar(i, 100 + i, 101 + i, 99 + i, 100 + i))];
  assert.equal(directionalHit("long", s, day(0), "intraday"), true);
  assert.equal(directionalHit("short", s, day(0), "intraday"), false);
  assert.equal(directionalHit("long", s, day(0), "swing"), null);
});

const out = (o: Partial<Outcome>): Outcome => ({ category: "forward", recId: 1, code: "R1", instrument: "NSE:X", strategy: "trend", asset: "equity", regime: "Trend", value: 1, unit: "%", costs: 0.06, slippage: 0.04, holding: 3, mae: -1, mfe: 2, direction: true, exit: "target", reason: "", exitD: "2026-12-01", ...o });

test("metrics are per category: combining categories or units is refused", () => {
  const m = metrics([out({ value: 4, exitD: "2026-12-01" }), out({ value: -2, exitD: "2026-12-02" }), out({ value: -3, exitD: "2026-12-03" }), out({ value: 5, exitD: "2026-12-04", direction: false })]);
  assert.deepEqual([m.trades, m.wins, m.losses, m.winRatePct, m.expectancy, m.total, m.profitFactor, m.maxDrawdown, m.directionalAccuracyPct, m.economicallyProfitable], [4, 2, 2, 50, 1, 4, 1.8, 5, 75, true]);
  assert.throws(() => metrics([out({}), out({ category: "paper", unit: "₹" })]), /never combined/);
  assert.throws(() => metrics([out({}), out({ unit: "₹" })]), /never combined/);
  assert.deepEqual(CATEGORIES.map((c) => c[0]), ["backtest", "forward", "paper", "owner", "verified"]);
  assert.deepEqual(breakdown([out({ strategy: "a" }), out({ strategy: "b" }), out({ strategy: "a" })], "strategy").map((b) => [b.key, b.m.trades]), [["a", 2], ["b", 1]]);
});

test("adaptive improvement proposes nothing on small samples and never changes a rule", () => {
  const few = Array.from({ length: 10 }, (_, i) => out({ value: -1, exitD: `2026-12-${String(i + 1).padStart(2, "0")}` }));
  assert.ok(proposals(few).every((p) => p.status === "insufficient sample"));
  const many = Array.from({ length: MIN_SAMPLE }, (_, i) => out({ value: -1, exitD: `2026-11-${String((i % 28) + 1).padStart(2, "0")}` }));
  const p = proposals(many).find((x) => x.id === "strategy:trend")!;
  assert.equal(p.status, "proposed");
  assert.deepEqual(p.gates, ["Versioned rule change", "Historical test on data the change was not derived from", "Independent validation", "Owner review and approval"]);
  const src = readFileSync("lib/intelligence/xi/journal-server.ts", "utf8") + readFileSync("app/api/agent/xintelligence/journal/route.ts", "utf8");
  assert.doesNotMatch(src, /STRATEGIES\[|registry\.ts|saveRiskConfig|agent_settings[^\n]*xrisk/, "reviews do not touch strategies or live settings");
  assert.match(readFileSync("app/api/agent/xintelligence/journal/route.ts", "utf8"), /adminHandler/);
});
