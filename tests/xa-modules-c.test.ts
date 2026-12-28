import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { validateOutput, type Bar, type ModuleInput } from "../lib/xchart-suite/engines/envelope.ts";
import { runXMatrix, pearson, corrInterval } from "../lib/xchart-suite/engines/xmatrix.ts";
import { runXRotation } from "../lib/xchart-suite/engines/xrotation.ts";
import { runXFlow, flowByBar } from "../lib/xchart-suite/engines/xflow.ts";
import { excessReturn, rotationPoint, rotationState, relativeTo } from "../lib/ta/rotation.ts";
import { sectorRotation } from "../lib/intelligence/xi/market.ts";
import { rotationWithVolume } from "../lib/intelligence/xi/cross-asset.ts";
import { APPLIED_KEY, EDITOR_UID, MAX_APPLIED, dropSaved, sanitizeApplied, savedUid, syncSaved, toStored } from "../lib/xscript/applied.ts";
import type { FlowMinute } from "../lib/xchart-pro/microstructure/tick-flow.ts";

const DAY = 86_400, T0 = 1_700_006_400;
/** Deterministic daily closes from a return function. */
function bars(n: number, ret: (i: number) => number, start = 100, t0 = T0): Bar[] {
  const out: Bar[] = []; let c = start;
  for (let i = 0; i < n; i++) { if (i) c *= 1 + ret(i); out.push({ t: t0 + i * DAY, o: c, h: c * 1.01, l: c * 0.99, c, v: 1000 + (i % 7) * 100 }); }
  return out;
}
const wave = (k: number) => (i: number) => 0.01 * Math.sin(i * 0.7 + k) + 0.002 * Math.cos(i * 1.3 * (k + 1));
const inp = (main: Bar[], compare: { symbol: string; bars: Bar[] }[] = [], tf = "1D"): ModuleInput => ({ instrument: "NSEIDX:NIFTY 50", exchange: "NSE", timeframe: tf, source: "test", bars: main, compare: compare.map((c) => ({ ...c, source: "test" })) });

test("rotation core: original formulas, states named without third-party rotation terms", () => {
  assert.equal(excessReturn(100, 110, 100, 105)!.toFixed(6), (5).toFixed(6));
  assert.equal(excessReturn(0, 110, 100, 105), null);
  assert.equal(rotationState(2, 1), "Strong, gaining");
  assert.equal(rotationState(2, -1), "Strong, fading");
  assert.equal(rotationState(-2, 1), "Weak, gaining");
  assert.equal(rotationState(-2, -1), "Weak, fading");
  assert.equal(rotationState(null, 1), null);
  assert.equal(relativeTo(3.456, 1), 2.46);
  // Momentum = short excess minus long excess scaled to the short window.
  const a = [100, 101, 102, 103, 104, 110], b = [100, 100, 100, 100, 100, 100];
  const p = rotationPoint(a, b, 5, 5, 1)!;
  assert.ok(Math.abs(p.strength - 10) < 1e-9);
  assert.ok(Math.abs(p.momentum - ((110 / 104 - 1) * 100 - 10 / 5)) < 1e-9);
  assert.equal(rotationPoint(a, b, 3, 5, 1), null, "the long window must fit");
  const src = readFileSync("lib/ta/rotation.ts", "utf8") + readFileSync("lib/xchart-suite/engines/xrotation.ts", "utf8");
  assert.doesNotMatch(src, /RRG|JdK|RS-Ratio|RS-Momentum|"Leading"|"Lagging"|"Weakening"|"Improving"/);
});

test("the two sectorRotation functions are consolidated onto the shared core", () => {
  const m = readFileSync("lib/intelligence/xi/market.ts", "utf8"), c = readFileSync("lib/intelligence/xi/cross-asset.ts", "utf8");
  assert.match(m, /from "\.\.\/\.\.\/ta\/rotation\.ts"/);
  assert.match(c, /from "\.\.\/\.\.\/ta\/rotation\.ts"/);
  assert.doesNotMatch(c, /export function sectorRotation/, "only one function carries the name");
  const p = (w: number, mo: number) => ({ "1d": 0, "1w": w, "1m": mo, "3m": null, "6m": null, "1y": null, ytd: null });
  const r = sectorRotation([{ key: "B", perf: p(1, 1) }, { key: "X", perf: p(3, 4) }], "B");
  assert.equal(r.rows[0].quadrant, "Strong, gaining");
  assert.equal(rotationWithVolume(null, []).status, "unavailable");
});

test("XMatrix: correlations on aligned fresh data only, with intervals and beta", () => {
  const main = bars(200, wave(0));
  const twin = bars(200, (i) => 2 * wave(0)(i)), other = bars(200, wave(3));
  const o = runXMatrix(inp(main, [{ symbol: "NSE:TWIN", bars: twin }, { symbol: "NSE:OTHER", bars: other }]));
  assert.equal(o.status, "ok");
  assert.deepEqual(validateOutput(o, inp(main)), []);
  const pairs = o.tables.find((t) => t.title === "Pairs")!;
  const tw = pairs.rows.find((r) => r[0].includes("TWIN") && r[0].includes("NIFTY 50"))!;
  assert.ok(Number(tw[1]) > 0.99, "a scaled copy is (almost) perfectly correlated");
  const beta = o.tables.find((t) => t.title.startsWith("Beta"))!.rows.find((r) => r[0] === "TWIN")!;
  assert.ok(Math.abs(Number(beta[1]) - 2) < 0.05, "twice the moves → beta ≈ 2");
  // Stale: one series stops 3 bars early → nothing is computed.
  const stale = runXMatrix(inp(main, [{ symbol: "NSE:TWIN", bars: twin.slice(0, 197) }]));
  assert.equal(stale.status, "insufficient");
  assert.equal(stale.tables.length, 0);
  assert.match(stale.headline, /No correlation is shown: .*behind/);
  // Unmatched dates (shifted calendar) → nothing.
  assert.equal(runXMatrix(inp(main, [{ symbol: "NSE:SHIFT", bars: bars(200, wave(1), 100, T0 + 150 * DAY) }])).status, "insufficient");
  assert.equal(runXMatrix(inp(main)).status, "unavailable", "needs a compared instrument");
  assert.equal(runXMatrix(inp(main, [{ symbol: "NSE:TWIN", bars: twin }], "1h")).status, "unavailable", "daily only");
  assert.ok(Math.abs(pearson([1, 2, 3, 4], [2, 4, 6, 8])! - 1) < 1e-12);
  const ci = corrInterval(0.5, 100)!;
  assert.ok(ci[0] < 0.5 && ci[1] > 0.5 && ci[0] > 0.3 && ci[1] < 0.65);
});

test("XRotation: states, trails and state changes, all from completed data with no look-ahead", () => {
  const bench = bars(220, wave(0));
  const leader = bars(220, (i) => wave(0)(i) + 0.003), laggard = bars(220, (i) => wave(0)(i) - 0.003);
  const run = (n: number) => runXRotation(inp(bench.slice(0, n), [{ symbol: "NSEIDX:LEAD", bars: leader.slice(0, n) }, { symbol: "NSEIDX:LAG", bars: laggard.slice(0, n) }]));
  const o = run(220);
  assert.equal(o.status, "ok");
  assert.deepEqual(validateOutput(o, inp(bench)), []);
  const rows = o.tables[0].rows;
  assert.equal(rows.find((r) => r[0] === "LEAD")![1].startsWith("Strong"), true);
  assert.equal(rows.find((r) => r[0] === "LAG")![1].startsWith("Weak"), true);
  assert.ok(o.chart && o.chart.series.length === 2 && o.chart.series[0].points.length === 10);
  // Look-ahead: the reading at bar 180 is identical whether or not later bars exist.
  const a = run(180), b = runXRotation(inp(bench.slice(0, 180), [{ symbol: "NSEIDX:LEAD", bars: leader.slice(0, 180) }, { symbol: "NSEIDX:LAG", bars: laggard.slice(0, 180) }]));
  assert.deepEqual(a, b);
  for (const s of o.chart!.series) for (const p of s.points) assert.ok(p.t <= bench[219].t);
  const stale = runXRotation(inp(bench, [{ symbol: "NSEIDX:LEAD", bars: leader.slice(0, 215) }]));
  assert.equal(stale.status, "insufficient");
  assert.equal(stale.chart, undefined);
});

const minute = (t0: number, cells: [number, number, number, number][]): FlowMinute => ({ series: "NSE:TEST", t0, o: 100, h: 101, l: 99, c: 100, cells, minDelta: 0, maxDelta: 0, events: 1, matched: 0, total: 0 });

test("XFlow: never simulates order flow; recorded minutes give delta, CVD and coverage with unknown kept apart", () => {
  const b = bars(80, wave(2)).map((x, i) => ({ ...x, t: 1_700_000_000 + i * 300 }));
  const input = (flow?: ModuleInput["flow"]): ModuleInput => ({ ...inp(b, [], "5m"), instrument: "NSE:TEST", flow });
  const none = runXFlow(input(null));
  assert.equal(none.status, "ok");
  assert.match(none.headline, /No order flow is shown/);
  assert.ok(none.tables.every((t) => /not order flow/.test(t.title)), "only bar-volume facts, labelled");
  assert.ok(!none.metrics.some((m) => /delta/i.test(m.label)));
  assert.deepEqual(validateOutput(none, input(null)), []);
  assert.match(runXFlow(inp(bars(80, wave(2)))).headline, /shown on intraday timeframes .*this chart is 1D/, "a daily chart says why, not that the feed is missing");
  const empty = runXFlow(input({ minutes: [], provider: "Dhan", source: "dhan-feed", note: "the recorder has no minutes for this instrument today" }));
  assert.match(empty.headline, /recorder has no minutes/);
  const t = b[78].t, t2 = b[79].t;
  const mins = [minute(t, [[100, 300, 500, 200]]), minute(t + 60, [[100.5, 100, 50, 0]]), minute(t2, [[101, 50, 400, 50]])];
  const fb = flowByBar(b, mins, 300);
  assert.equal(fb.length, 2);
  assert.deepEqual([fb[0].buy, fb[0].sell, fb[0].unknown, fb[0].delta], [550, 400, 200, 150]);
  assert.equal(fb[0].coverage, 950 / 1150);
  const o = runXFlow(input({ minutes: mins, provider: "Dhan", source: "dhan-feed" }));
  assert.equal(o.status, "ok");
  assert.match(o.headline, /cumulative delta \+500/);
  assert.equal(o.metrics.find((m) => m.label === "Cumulative delta")!.value, "+500");
  assert.deepEqual(validateOutput(o, input()), []);
  assert.equal(flowByBar(b, [minute(b[79].t + 900, [[1, 1, 1, 1]])], 300).length, 0, "minutes after the last completed bar are ignored");
  const src = readFileSync("lib/xchart-suite/engines/xflow.ts", "utf8");
  assert.doesNotMatch(src, /Math\.random|simulat(e|ed)\(/);
});

test("saved XScript indicators: what is on the chart survives a reload; library edits and deletes follow", () => {
  assert.equal(APPLIED_KEY, "txp.xscript.applied.v1");
  const raw = [
    { uid: EDITOR_UID, name: "scratch", code: "plot(close)", inputs: {} },
    { uid: savedUid(7), name: "My RSI", code: "plot(rsi(close, 14))", inputs: { len: 14, bad: "x" }, savedId: 7 },
    { uid: savedUid(7), name: "dup", code: "plot(close)", inputs: {} },
    { uid: "pin-1", name: "", code: "  ", inputs: {} },
    "junk", null,
    { uid: "pin-2", name: "Pinned", code: "plot(sma(close, 5))", inputs: {}, savedId: -3 },
  ];
  const s = sanitizeApplied(raw);
  assert.deepEqual(s.map((x) => x.uid), ["saved-7", "pin-2"], "editor, duplicates, empty code and junk dropped");
  assert.deepEqual(s[0].inputs, { len: 14 });
  assert.equal(s[1].savedId, undefined, "a bad library id is not kept");
  assert.equal(sanitizeApplied("nope").length, 0);
  assert.equal(sanitizeApplied(Array.from({ length: 30 }, (_, i) => ({ uid: `p${i}`, name: "x", code: "plot(close)", inputs: {} }))).length, MAX_APPLIED);
  assert.deepEqual(toStored([{ uid: EDITOR_UID, name: "e", code: "c", inputs: {} }, ...s]).map((x) => x.uid), ["saved-7", "pin-2"]);
  assert.equal(syncSaved(s, 7, "My RSI 2", "plot(rsi(close, 9))")[0].code, "plot(rsi(close, 9))");
  assert.deepEqual(syncSaved(s, 7, "n", "c")[0].inputs, { len: 14 }, "inputs are kept after an edit");
  assert.deepEqual(dropSaved(s, 7).map((x) => x.uid), ["pin-2"]);
  const lab = readFileSync("components/chart/xscript-lab.tsx", "utf8");
  assert.match(lab, /data-testid={`xscript-tab-\$\{id\}`}/);
  assert.match(lab, /\["library", `My indicators/);
  for (const id of ["xscript-library", "xscript-lib-add", "xscript-lib-remove", "xscript-lib-delete"]) assert.match(lab, new RegExp(id));
  for (const f of ["components/chart/chart-terminal.tsx", "components/chart/suite/workspace.tsx"]) assert.match(readFileSync(f, "utf8"), /useAppliedScripts\(\)/, f);
});
