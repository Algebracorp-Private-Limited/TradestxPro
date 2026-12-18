/**
 * B.70 final advanced intelligence acceptance (Milestone 9, B.51–B.69). These tests check that the advanced studies
 * work together as one system:
 * - every study is reachable from the workspace;
 * - the strategy operands agree with the study engines the chart uses;
 * - the study strategies run through the tester unchanged;
 * - missing or invalid data fails safely in every engine;
 * - no module states a score as a probability, OI as dealer positioning, or size as participant identity;
 * - the acceptance document and the registers agree.
 * Per-module tests stay in their own files. All bars are synthetic fixtures; nothing here is a market measurement.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import * as workspace from "../lib/xchart-pro/workspace.ts";
import { ADVANCED_STUDIES, TOP_MENUS, WORKSPACE_ACTIONS } from "../lib/xchart-pro/workspace.ts";
import { xframe } from "../lib/xchart-pro/studies/xframe.ts";
import { xreversal } from "../lib/xchart-pro/studies/xreversal.ts";
import { xsmartzones } from "../lib/xchart-pro/studies/xsmartzones.ts";
import { xvtracker } from "../lib/xchart-pro/studies/xvtracker.ts";
import { xeffort } from "../lib/xchart-pro/studies/xeffort.ts";
import { radarFeatures } from "../lib/xchart-pro/studies/xradar.ts";
import { STUDY_INDICATORS, studyBars } from "../lib/xchart-pro/strategy/study-indicators.ts";
import { STUDY_STRATEGIES } from "../lib/xchart-pro/strategy/study-strategies.ts";
import { STRATEGY_INDICATORS, type StrategyBars } from "../lib/xchart-pro/strategy/indicators.ts";
import { resolveStrategy } from "../lib/xchart-pro/strategy/spec.ts";
import { runStrategy } from "../lib/xchart-pro/strategy/engine.ts";
import { analyseCombos, paramGrid, runCombos, testReport } from "../lib/xchart-pro/strategy/tester.ts";
import { ADVANCED_ACCEPTANCE, ACCEPTANCE_STATUSES } from "../lib/xchart-pro/advanced-acceptance.ts";

// Synthetic bars (not market data): a random walk with slow drift cycles and occasional volume bursts.
function rng(seed: number) { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
function series(kind: "intraday" | "daily", n: number, seed = 7): StrategyBars {
  const r = rng(seed), b: StrategyBars = { time: [], open: [], high: [], low: [], close: [], volume: [] };
  let p = 1000, t = Date.UTC(2025, 0, 6, 3, 45) / 1000, k = 0;
  for (let i = 0; i < n; i++) {
    const o = p * (1 + (r() - 0.5) * 0.002), drift = Math.sin(i / 40) * 0.002;
    const c = o * (1 + (r() - 0.5) * 0.012 + drift), h = Math.max(o, c) * (1 + r() * 0.004), l = Math.min(o, c) * (1 - r() * 0.004);
    b.time.push(t); b.open.push(o); b.high.push(h); b.low.push(l); b.close.push(c); b.volume.push(Math.round(1e5 * (0.3 + r() * (r() < 0.05 ? 6 : 1.4))));
    p = c;
    if (kind === "intraday") { k++; if (k === 75) { k = 0; t += 86400 - 74 * 300; if (new Date(t * 1000).getUTCDay() === 6) t += 2 * 86400; } else t += 300; }
    else { t += 86400; if (new Date(t * 1000).getUTCDay() === 6) t += 2 * 86400; }
  }
  return b;
}
const INTRADAY = series("intraday", 900), DAILY = series("daily", 600);
const defaults = (id: string) => Object.fromEntries(STRATEGY_INDICATORS[id].params.map((x) => [x.key, x.default]));
const read = (p: string) => readFileSync(p, "utf8");

test("every Milestone 9 study and tool is reachable from the workspace through a handled action", () => {
  const actions = new Set<string>(WORKSPACE_ACTIONS);
  const terminal = read("components/chart/chart-terminal.tsx");
  const handled = (a: string) => new RegExp(`["']?${a.replace(/-/g, "\\-")}["']?: \\(\\) =>`).test(terminal);
  assert.equal(ADVANCED_STUDIES.length, 11);
  for (const s of ADVANCED_STUDIES) {
    assert.equal(s.status, "active", `${s.label} is active`);
    const action = s.status === "active" ? s.action : undefined;
    assert.ok(action && actions.has(action), `${s.label} has a workspace action`);
    assert.ok(handled(action!), `${s.label}: the chart handles "${action}"`);
  }
  // The other Milestone 9 tools are offered in the top menus or the workspace panels.
  // Every workspace list (top menus, panels, quick toolbar) that offers an active action.
  const menuActions = new Set<string>([...JSON.stringify([TOP_MENUS, Object.values(workspace)]).matchAll(/"status":"active","action":"([a-z0-9-]+)"/g)].map((m) => m[1]));
  for (const a of ["pattern-builder", "pattern-backtester", "portfolio-risk", "xfreeze", "workspace-templates", "replay", "strategy-run"]) {
    assert.ok(menuActions.has(a), `menu offers ${a}`);
    assert.ok(handled(a), `the chart handles "${a}"`);
  }
});

test("strategy operands agree with the study engines the chart uses", () => {
  const b = INTRADAY, bars = studyBars(b), n = b.close.length;
  // XReversal: each confirmation the engine reports is published at its confirming bar, with the formation extreme.
  const rev = xreversal(bars, {}, { window: 3, minGroups: 1, confirmBars: 5 });
  const op = STRATEGY_INDICATORS.xs_reversal.compute(b, { window: 3, minGroups: 1, confirmBars: 5 });
  const confirmed = rev.formations.filter((f) => f.confirmedAt !== null);
  assert.ok(confirmed.length > 0, "the fixture has confirmed reversals");
  for (const f of confirmed) {
    assert.equal((f.side === "top" ? op.topConfirmed : op.bottomConfirmed)[f.confirmedAt!], 1);
  }
  const marked = [...Array(n).keys()].filter((i) => op.topConfirmed[i] === 1 || op.bottomConfirmed[i] === 1);
  assert.deepEqual(marked, [...new Set(confirmed.map((f) => f.confirmedAt!))].sort((x, y) => x - y), "no confirmation the engine did not report");
  // XEffort: the proxy events are the engine's, at the same bars, with the same close location.
  const eff = xeffort(bars, {}, { lookback: 50, minSamples: 20 });
  assert.equal(eff.status, "ok");
  const opE = STRATEGY_INDICATORS.xs_effort.compute(b, { lookback: 50 });
  if (eff.status === "ok") {
    assert.deepEqual([...Array(n).keys()].filter((i) => opE.proxy[i] === 1), eff.proxies.map((e) => e.index));
    for (const e of eff.proxies) assert.equal(opE.proxyClose[e.index], e.closeLocation);
  }
  // XSmart Zones and XVolume Tracker: every published test is a test the engine recorded at that bar.
  const sz = xsmartzones(bars, { period: "session" });
  assert.equal(sz.status, "ok");
  const opZ = STRATEGY_INDICATORS.xs_zones.compute(b, {});
  if (sz.status === "ok") {
    const tests = new Set(sz.zones.flatMap((z) => z.tests.map((t) => t.index)));
    for (let i = 0; i < n; i++) if (opZ.supportTest[i] === 1 || opZ.resistanceTest[i] === 1) assert.ok(tests.has(i), `zone test at ${i} comes from the engine`);
    assert.ok([...Array(n).keys()].some((i) => opZ.supportTest[i] === 1 || opZ.resistanceTest[i] === 1), "the fixture has zone tests");
  }
  const vt = xvtracker(bars, { period: "session" }, { maxPeriods: 100_000 });
  assert.equal(vt.status, "ok");
  const opV = STRATEGY_INDICATORS.xs_vzones.compute(b, {});
  if (vt.status === "ok") {
    const tests = new Set(vt.zones.flatMap((z) => z.tests.map((t) => t.index)));
    for (let i = 0; i < n; i++) if (opV.supportTest[i] === 1 || opV.resistanceTest[i] === 1) assert.ok(tests.has(i), `volume-zone test at ${i} comes from the engine`);
  }
  // XFrame: the published previous value area is the one the engine frames the period against.
  const fr = xframe(bars, { period: "session" });
  assert.equal(fr.status, "ok");
  const opF = STRATEGY_INDICATORS.xs_frame.compute(b, defaults("xs_frame"));
  if (fr.status === "ok") {
    let checked = 0;
    for (const f of fr.frames) {
      const x = f as unknown as { from?: number; prev?: { vah: number; val: number } };
      if (typeof x.from !== "number" || !x.prev) continue;
      assert.ok(Math.abs(opF.prevVah[x.from] - x.prev.vah) < 1e-9 && Math.abs(opF.prevVal[x.from] - x.prev.val) < 1e-9, `frame at ${x.from}`);
      checked++;
    }
    assert.ok(checked > 0, "frames compared");
  }
});

test("study strategies run through the tester and optimiser with the engine's own trades", () => {
  for (const s of STUDY_STRATEGIES) {
    const b = s.id === "xs-reversal-confirmed" ? INTRADAY : DAILY, intraday = b === INTRADAY;
    const r = resolveStrategy(s, s.id === "xs-reversal-confirmed" ? { minGroups: 1 } : {});
    assert.ok(r.ok, s.id);
    if (!r.ok) continue;
    const run = runStrategy(r.value, b, { intraday });
    assert.equal(run.status, "ok", s.id);
    if (run.status !== "ok") continue;
    const rep = testReport(run.trades, b, run.firstEvaluatedIndex);
    assert.equal(rep.stats.trades, run.trades.length, `${s.id}: the report counts the engine's trades`);
    // A two-point grid on the first parameter: each combination equals a direct run with those parameters.
    const k = s.params[0];
    const grid = paramGrid(s, [{ key: k.key, from: k.default, to: k.default + (k.integer ? 1 : 0.5), step: k.integer ? 1 : 0.5 }]);
    assert.ok(grid.ok, s.id);
    if (!grid.ok) continue;
    const combos = grid.combos.map((c) => (s.id === "xs-reversal-confirmed" ? { ...c, minGroups: 1 } : c));
    const runs = runCombos(s, b, combos, { intraday });
    for (const c of runs) {
      assert.ok("trades" in c, `${s.id} ${JSON.stringify(c.params)} runs`);
      const direct = resolveStrategy(s, c.params);
      if (!direct.ok || !("trades" in c)) continue;
      const d = runStrategy(direct.value, b, { intraday });
      assert.equal(d.status, "ok");
      if (d.status === "ok") assert.deepEqual(c.trades, d.trades, `${s.id}: optimiser and engine agree`);
    }
    const a = analyseCombos(runs, b, { objective: "netReturn", minTrades: 1, folds: 2, cscvBlocks: 4 });
    assert.ok(a, `${s.id}: optimiser analysis completes`);
  }
});

test("missing, short and invalid data fail safely in every bar-based engine, without invented values", () => {
  const empty: StrategyBars = { time: [], open: [], high: [], low: [], close: [], volume: [] };
  const cut = (b: StrategyBars, m: number): StrategyBars => ({ time: b.time.slice(0, m), open: b.open.slice(0, m), high: b.high.slice(0, m), low: b.low.slice(0, m), close: b.close.slice(0, m), volume: b.volume.slice(0, m) });
  const noVol = { ...INTRADAY, volume: INTRADAY.volume.map(() => 0) };
  const gap = { ...INTRADAY, volume: INTRADAY.volume.map((v, i) => (i % 3 === 0 ? NaN : v)) };
  for (const [name, b] of [["empty", empty], ["three bars", cut(INTRADAY, 3)], ["no volume", noVol], ["missing volume", gap]] as const) {
    const bars = studyBars(b);
    for (const [eng, f] of [
      ["xframe", () => xframe(bars, { period: "session" })],
      ["xsmartzones", () => xsmartzones(bars, { period: "session" })],
      ["xvtracker", () => xvtracker(bars, { period: "session" })],
      ["xeffort", () => xeffort(bars)],
    ] as const) {
      const r = f() as { status: string };
      assert.ok(r.status === "ok" || r.status === "unavailable", `${eng} on ${name}: ${r.status}`);
      if (name !== "three bars" && eng !== "xsmartzones") assert.equal(r.status, "unavailable", `${eng} refuses ${name}`);
    }
    assert.doesNotThrow(() => xreversal(bars, {}, {}), `xreversal on ${name}`);
    assert.doesNotThrow(() => radarFeatures("NSE:TEST", "Test", bars, { intraday: true }), `radar on ${name}`);
    for (const d of STUDY_INDICATORS) {
      const out = d.compute(b, defaults(d.id));
      for (const o of d.outputs) assert.equal(out[o].length, b.close.length, `${d.id}.${o} on ${name} keeps one value per bar`);
      if (name === "no volume" && d.needs.includes("volume")) {
        for (const o of d.outputs) assert.ok(out[o].every((v) => v === 0 || Number.isNaN(v)), `${d.id}.${o} invents nothing without volume`);
      }
    }
  }
  // Study strategies refuse bars without volume instead of trading on invented flow.
  for (const s of STUDY_STRATEGIES) {
    const r = resolveStrategy(s);
    if (!r.ok) continue;
    const run = runStrategy(r.value, noVol, { intraday: true });
    if (s.id !== "xs-smart-zone-bounce") assert.equal(run.status, "unavailable", s.id);
  }
});

/** Files of the Milestone 9 modules and their chart components. */
function m9Sources(): string[] {
  const dirs = ["lib/xchart-pro/studies", "lib/xchart-pro/gamma", "lib/xchart-pro/patterns", "lib/xchart-pro/risk", "lib/xchart-pro/replay", "components/chart/pro"];
  const files = ["lib/xchart-pro/strategy/study-indicators.ts", "lib/xchart-pro/strategy/study-strategies.ts"];
  const walk = (d: string) => { for (const f of readdirSync(d)) { const p = join(d, f); if (statSync(p).isDirectory()) walk(p); else if (/\.(ts|tsx)$/.test(f)) files.push(p); } };
  for (const d of dirs) if (existsSync(d)) walk(d);
  return files;
}

test("no Milestone 9 module claims probability, dealer positioning, participant identity or a guarantee, or runs code", () => {
  const files = m9Sources();
  assert.ok(files.length > 40, `${files.length} source files scanned`);
  const negated = (text: string, at: number) => /\b(not|never|no|nor|isn't|without|neither)\b[^.\n]{0,60}$/i.test(text.slice(Math.max(0, at - 80), at));
  const claims: [RegExp, string][] = [
    [/probability of (profit|success|winning)/gi, "probability of profit"],
    [/\b(win|success) probability\b/gi, "success probability"],
    [/\bdealers? (are|is) (long|short)\b/gi, "dealer positioning"],
    [/\bdealer positioning\b/gi, "dealer positioning"],
    [/\bsmart money\b/gi, "participant identity"],
    [/\binstitutions? (are|were) (buying|selling)\b/gi, "participant identity"],
    [/\bguaranteed?\b/gi, "guarantee"],
  ];
  const problems: string[] = [];
  for (const f of files) {
    const text = read(f);
    for (const [re, what] of claims) for (const m of text.matchAll(re)) if (!negated(text, m.index!)) problems.push(`${f}: ${what}: "${text.slice(Math.max(0, m.index! - 50), m.index! + 40).replace(/\s+/g, " ")}"`);
    if (/\beval\s*\(|new Function\s*\(/.test(text)) problems.push(`${f}: executes code`);
  }
  assert.deepEqual(problems, []);
  // Scored studies state what their scores are.
  for (const f of ["xframe", "xreversal", "xsmartzones", "xvtracker"]) assert.match(read(`lib/xchart-pro/studies/${f}.ts`), /not a probability|never a probability|not probabilities/i, f);
  assert.match(read("lib/xchart-pro/strategy/study-strategies.ts"), /ranks, not probabilities/);
});

test("the acceptance matrix covers B.51–B.70, cites real files and agrees with the registers", () => {
  assert.deepEqual(ADVANCED_ACCEPTANCE.map((r) => r.id), Array.from({ length: 20 }, (_, k) => `B.${51 + k}`));
  const reg = JSON.parse(read("docs/project/XCHART_IMPLEMENTATION_REGISTER.json")) as { packages: { id: string; authorized: boolean; status: string; pr: string | null; mergeCommit?: string | null }[] };
  const pkg = new Map(reg.packages.map((p) => [p.id, p]));
  const doc = read("docs/project/XCHART_ADVANCED_INTELLIGENCE_ACCEPTANCE.md");
  for (const r of ADVANCED_ACCEPTANCE) {
    assert.ok(ACCEPTANCE_STATUSES.includes(r.status), `${r.id} status`);
    assert.ok(r.works.length > 20, `${r.id} says what works`);
    if (r.status !== "Complete") assert.ok(r.missing.length > 10, `${r.id} says what is missing`);
    for (const f of [...r.code, ...r.tests, ...r.docs]) assert.ok(existsSync(f), `${r.id}: ${f} exists`);
    for (const t of r.tests) assert.match(read(t), /\btest\(/, `${t} has tests`);
    assert.ok(r.tests.length > 0 || r.id === "B.51", `${r.id} has tests`);
    assert.ok(pkg.get(r.id)?.authorized, `${r.id} authorised in the register`);
    assert.match(doc, new RegExp(`\\| ${r.id.replace(".", "\\.")} \\|`), `${r.id} has a row in the document`);
    if (r.id !== "B.70") {
      const p = pkg.get(r.id)!;
      assert.equal(p.status, "MERGED", `${r.id} recorded as merged`);
      assert.match(p.pr ?? "", /\/pull\/\d+$/, `${r.id} links its PR`);
      assert.match(p.mergeCommit ?? "", /^[0-9a-f]{7,40}$/, `${r.id} records its merge commit`);
    }
  }
  // No package is called complete while the matrix lists something missing, and the counts claim no validated study.
  for (const r of ADVANCED_ACCEPTANCE) if (r.status === "Complete") assert.equal(r.missing, "—", `${r.id}`);
  assert.equal((JSON.parse(read("docs/project/XCHART_IMPLEMENTATION_REGISTER.json")) as { counts: { validatedAdvancedStudies: number } }).counts.validatedAdvancedStudies, 0);
});
