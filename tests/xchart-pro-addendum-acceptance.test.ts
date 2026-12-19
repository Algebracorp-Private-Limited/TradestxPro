/**
 * S.07: acceptance of the "XPattern AutoDraw, XIndicator Signals and XSignal Consensus" addendum. Keeps the
 * requirement register, the section G programme map, the evidence paths, the documents and the implementation
 * register consistent, checks the governance wording, and tests the chart-signal facts given to TradeVision and the
 * Multi-AI readings (the B.28–B.29 gap closed in S.07).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { ADDENDUM_ITEMS, CORRECTIVE_PACKAGES, PROGRAMME_INTEGRATION } from "../lib/xchart-pro/signals/addendum.ts";
import { SIGNAL_RULES, SIGNAL_RULE_BY_ID } from "../lib/xchart-pro/signals/registry.ts";
import { evaluateSignals } from "../lib/xchart-pro/signals/evaluate.ts";
import { aiSignalsLine, MAX_AI_SIGNAL_RULES, parseSignalIds, signalFacts } from "../lib/xchart-pro/signals/ai-context.ts";
import { consensusFacts } from "../lib/intelligence/tradevision/consensus.ts";

/** Section G of the addendum, as written: the packages the requirements must be integrated into. */
const G_PACKAGES = ["B.02", "B.03", "B.04", "B.05", "B.06", "B.07", "B.08", "B.15", "B.16", "B.17", "B.18", "B.19", "B.20", "B.21", "B.22", "B.23", "B.24", "B.25", "B.27", "B.28", "B.29", "B.47", "B.60", "B.61", "B.69"];
const DOCS = ["XCHART_AUTO_PATTERN_SPECIFICATION.md", "XCHART_INDICATOR_SIGNAL_INVENTORY.md", "XCHART_SIGNAL_CONSENSUS_SPECIFICATION.md", "XCHART_SIGNAL_VALIDATION_REPORT.md"];

test("every addendum requirement is accepted: none pending or in progress; blocked items name the owner action", () => {
  for (const i of ADDENDUM_ITEMS) {
    assert.ok(i.status === "Implemented" || i.status === "Blocked", `${i.id} is ${i.status}`);
    if (i.status === "Blocked") assert.match(i.note ?? "", /owner/i, `${i.id} must name the owner action`);
  }
  for (const id of ["A.01", "A.02", "A.03", "A.04", "A.05", "B.01", "B.02", "B.03", "B.04", "B.05", "B.06", "B.07", "C.01", "C.02", "C.03", "C.04", "D", "E", "F", "F.1", "G", "G.1"]) {
    assert.ok(ADDENDUM_ITEMS.some((i) => i.id === id), `${id} missing from the register`);
  }
});

test("section G: every listed programme package is mapped once, to S packages that list it as corrected", () => {
  const byId = new Map(CORRECTIVE_PACKAGES.map((p) => [p.id, p]));
  assert.deepEqual(PROGRAMME_INTEGRATION.map((g) => g.pkg), G_PACKAGES);
  for (const g of PROGRAMME_INTEGRATION) {
    assert.ok(g.by.length > 0 && g.evidence.length > 20, g.pkg);
    for (const s of g.by) assert.ok(byId.has(s), `${g.pkg}: unknown package ${s}`);
    assert.ok(g.by.some((s) => byId.get(s)!.corrects.includes(g.pkg)), `${g.pkg}: no corrective package lists it`);
  }
  // No renumbering: the corrective packages are S.01–S.07 and correct existing B packages only.
  assert.deepEqual(CORRECTIVE_PACKAGES.map((p) => p.id), ["S.01", "S.02", "S.03", "S.04", "S.05", "S.06", "S.07"]);
});

/** Repository paths quoted in evidence, with `dir/{a,b}.ts` expanded. */
function evidencePaths(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(/\b(?:lib|app|components|tests|docs|scripts)\/[\w./{},[\]-]*[\w}]/g)) {
    const raw = m[0].replace(/[.,]$/, "");
    const brace = raw.match(/^(.*)\{([^}]+)\}(.*)$/);
    if (brace) for (const part of brace[2].split(",")) out.push(`${brace[1]}${part}${brace[3]}`);
    else out.push(raw);
  }
  return out;
}

test("every repository path quoted as evidence exists", () => {
  const sources = [
    ...ADDENDUM_ITEMS.map((i) => `${i.evidence} ${i.note ?? ""}`),
    ...PROGRAMME_INTEGRATION.map((g) => g.evidence),
  ];
  const reg = JSON.parse(readFileSync("docs/project/XCHART_IMPLEMENTATION_REGISTER.json", "utf8")) as { correctivePackages: { evidence?: string }[] };
  sources.push(...reg.correctivePackages.map((p) => p.evidence ?? ""));
  const paths = sources.flatMap(evidencePaths);
  assert.ok(paths.length > 30, `only ${paths.length} paths found`);
  for (const p of paths) assert.ok(existsSync(p), `evidence path does not exist: ${p}`);
  for (const m of sources.join(" ").matchAll(/\bXCHART_[A-Z_]+\.md\b/g)) assert.ok(existsSync(`docs/project/${m[0]}`), m[0]);
});

test("the four required documents exist with their content; the validation report covers S.01–S.07", () => {
  for (const d of DOCS) assert.ok(readFileSync(`docs/project/${d}`, "utf8").length > 2000, d);
  const report = readFileSync("docs/project/XCHART_SIGNAL_VALIDATION_REPORT.md", "utf8");
  for (const s of ["S.01", "S.02", "S.03", "S.04", "S.05", "S.06", "S.07"]) assert.match(report, new RegExp(`^## ${s.replace(".", "\\.")} `, "m"), s);
  assert.match(report, /Open owner actions/);
});

test("implementation register: S.01–S.06 merged with their pull requests, S.07 recorded", () => {
  const reg = JSON.parse(readFileSync("docs/project/XCHART_IMPLEMENTATION_REGISTER.json", "utf8")) as { correctivePackages: { id: string; status: string; pr: number | null; corrects: string[] }[] };
  const prs: Record<string, number> = { "S.01": 120, "S.02": 121, "S.03": 122, "S.04": 123, "S.05": 124, "S.06": 125 };
  for (const [id, pr] of Object.entries(prs)) {
    const p = reg.correctivePackages.find((x) => x.id === id);
    assert.ok(p, id);
    assert.equal(p!.status, "MERGED", id);
    assert.equal(p!.pr, pr, id);
  }
  const s7 = reg.correctivePackages.find((x) => x.id === "S.07");
  assert.ok(s7 && ["TESTED", "MERGED"].includes(s7.status));
  assert.deepEqual(s7!.corrects, CORRECTIVE_PACKAGES.find((p) => p.id === "S.07")!.corrects);
});

test("governance wording: the addendum panels never present agreement, fit or signals as a probability of profit", () => {
  const files = ["signals-panel", "auto-patterns-panel", "xsignal-consensus-panel", "auto-draw-panel", "handoff-panel", "consensus-panel", "vision-panel"].map((f) => `components/chart/pro/${f}.tsx`);
  files.push("lib/xchart-pro/signals/ai-context.ts");
  for (const f of files) {
    const src = readFileSync(f, "utf8");
    for (const m of src.matchAll(/probability of (?:profit|success)|chance of (?:profit|success)|win probability/gi)) {
      const before = src.slice(Math.max(0, m.index! - 40), m.index!);
      assert.match(before, /\b(not|never|no)\b/i, `${f}: "${m[0]}" is not negated`);
    }
    assert.doesNotMatch(src, /guaranteed (profit|return)|\b\d{1,3}% (probability|chance)\b/i, f);
  }
});

// ---- Chart signals in the AI facts (B.28–B.29) ----

const D = 86_400, T0 = Date.parse("2024-01-01T00:00:00Z") / 1000;
type B = { t: number; o: number; h: number; l: number; c: number; v: number };
function walk(n: number, seed = 5, vol = true): B[] {
  let s = seed;
  const r = () => (s = (s * 16807) % 2147483647) / 2147483647;
  const out: B[] = [];
  let p = 100;
  for (let i = 0; i < n; i++) {
    const o = p;
    p *= 1 + (r() - 0.5) * 0.04 + Math.sin(i / 13) * 0.006;
    out.push({ t: T0 + i * D, o, h: Math.max(o, p) * (1 + r() * 0.006), l: Math.min(o, p) * (1 - r() * 0.006), c: p, v: vol ? 1000 + r() * 9000 : 0 });
  }
  return out;
}
const BARS = walk(400);

test("AI signal ids: unknown, malformed and duplicate ids dropped, sorted, capped", () => {
  const known = SIGNAL_RULES.slice(0, 20).map((r) => r.id);
  assert.deepEqual(parseSignalIds(null), []);
  assert.deepEqual(parseSignalIds(`${known[1]},${known[0]},${known[1]},nope,<script>, ${known[2]}`), [known[0], known[1], known[2]].sort());
  assert.equal(parseSignalIds(known.join(",")).length, MAX_AI_SIGNAL_RULES);
  assert.ok(parseSignalIds("x".repeat(500)).length === 0);
});

test("AI signal facts equal the S.01 evaluator on the same bars (latest confirmed signal, window counts)", () => {
  const ids = ["macd.signal_cross", ...SIGNAL_RULES.filter((r) => r.timeframes === "all").slice(5, 9).map((r) => r.id)];
  const f = signalFacts(ids, BARS, 300)!;
  assert.equal(f.rules.length, ids.length);
  assert.deepEqual(f.window, { from: new Date(BARS[100].t * 1000).toISOString().slice(0, 10), to: new Date(BARS[399].t * 1000).toISOString().slice(0, 10), bars: 300 });
  let withLatest = 0;
  for (const r of f.rules) {
    assert.ok(!("unavailable" in r), r.ruleId);
    if ("unavailable" in r) continue;
    const run = evaluateSignals(SIGNAL_RULE_BY_ID[r.ruleId], BARS, { completed: BARS.length, barSeconds: D, includeDeveloping: false, cooldownBars: 0, suppressDuplicates: false });
    assert.equal(run.status, "ok");
    if (run.status !== "ok") continue;
    const shown = run.value.signals.filter((s) => s.index >= 100);
    const last = shown.at(-1);
    assert.equal(r.bullishInWindow, shown.filter((s) => s.direction === "bullish").length);
    assert.equal(r.bearishInWindow, shown.filter((s) => s.direction === "bearish").length);
    if (last) {
      withLatest++;
      assert.deepEqual(r.latest, { direction: last.direction, date: new Date(last.time * 1000).toISOString().slice(0, 10), barsAgo: 399 - last.index, referenceClose: Math.round(last.referencePrice * 100) / 100 });
    } else assert.equal(r.latest, null);
  }
  assert.ok(withLatest > 0, "fixture should produce signals");
  assert.equal(signalFacts([], BARS), null);
});

test("AI signal facts are causal: a later bar never changes the facts about earlier events", () => {
  const id = "macd.signal_cross";
  const full = signalFacts([id], BARS, 400)!.rules[0];
  for (const n of [250, 320, 399]) {
    const part = signalFacts([id], BARS.slice(0, n), 400)!.rules[0];
    if ("unavailable" in part || "unavailable" in full || !part.latest) continue;
    const run = evaluateSignals(SIGNAL_RULE_BY_ID[id], BARS, { completed: BARS.length, barSeconds: D, includeDeveloping: false, cooldownBars: 0, suppressDuplicates: false });
    assert.equal(run.status, "ok");
    if (run.status !== "ok") continue;
    // The prefix's latest event is still an event of the full series on the same date and direction.
    assert.ok(run.value.signals.some((s) => s.direction === part.latest!.direction && new Date(s.time * 1000).toISOString().slice(0, 10) === part.latest!.date), `n=${n}`);
  }
});

test("AI signal facts: missing data is reported as unavailable, never as no signal", () => {
  const volRule = SIGNAL_RULES.find((r) => r.timeframes === "all" && evaluateSignals(r, walk(200, 3, false)).status === "unavailable");
  assert.ok(volRule, "a volume rule exists");
  const f = signalFacts([volRule!.id], walk(200, 3, false))!;
  assert.ok("unavailable" in f.rules[0]);
  assert.match(aiSignalsLine(f)!, /unavailable/);
});

test("AI signal facts reach the grounded consensus snapshot with non-probability wording", () => {
  const f = signalFacts(["macd.signal_cross"], BARS)!;
  assert.match(f.note, /not probabilities/);
  assert.match(f.note, /does not mean opening a short/);
  assert.match(f.note, /not an execution price/);
  const spec = { version: 1, instrument: "NSE:TEST", timeframe: "1D", window: { from: BARS[100].t, to: BARS[399].t }, elements: [], analytics: null } as unknown as Parameters<typeof consensusFacts>[0];
  const facts = consensusFacts(spec, { setupStatus: null, chartSignals: f }) as Record<string, unknown>;
  assert.deepEqual(facts.chartSignals, f);
  const line = aiSignalsLine(f)!;
  assert.match(line, /Rule events, not probabilities/);
  assert.equal(aiSignalsLine(null), null);
});

test("the route evaluates signals itself from rule ids; the browser never sends signal results", () => {
  const route = readFileSync("app/api/intelligence/tradevision/route.ts", "utf8");
  assert.match(readFileSync("lib/xchart-pro/signals/ai-context.ts", "utf8"), /completedCount\(bars\.map\(\(b\) => b\.t\), "1D", now\)/);
  // Evaluated on the series an end-of-day chart shows (getBars without a user), not the 400-bar TradeVision window.
  assert.match(route, /signalFacts\(signalIds, \(await getBars\(`NSE:\$\{symbol\}`, "1D"\)\)\?\.bars \?\? \[\]\)/);
  assert.match(route, /annotateChart\(intelligenceAI\(\), spec, user\.id, extra\)/);
  assert.match(route, /chartConsensus\(intelligenceConsensus\(\), spec, user\.id, extra,/);
  const hook = readFileSync("components/chart/pro/use-chart-vision.ts", "utf8");
  // The signal list is part of the Multi-AI key, so changing signals needs a new click.
  assert.match(hook, /const key = o\.code \? `\$\{o\.code\}\|\$\{o\.horizon\}\|\$\{o\.signals \?\? ""\}`/);
  const term = readFileSync("components/chart/chart-terminal.tsx", "utf8");
  assert.match(term, /c\.enabled && aiModeOn\(c\.mode\) && signalConfigDiff\(c\.ruleId, signalParams\(c, layout\.indicators\), c\)\.length === 0/);
  assert.match(term, /annotate: tvAnnotate === tvKey/);
  // Only an end-of-day chart sends signals; a broker-served chart says why they are not in the facts.
  assert.match(term, /const aiSignals = aiFromEod \? aiEligible : ""/);
  assert.match(readFileSync("lib/chart-data.ts", "utf8"), /source: EOD_FILES_SOURCE, delayed: "End of day"/);
});

test("AI signal facts use the chart's completed-bar cutoff: today's stored candle is not confirmed before the next UTC day", () => {
  const bars = walk(300, 9);
  const last = bars[bars.length - 1].t;
  const evening = last + 15 * 3600; // the session's candle, loaded in the evening, before the next UTC day
  const f = signalFacts(["macd.signal_cross"], bars, 300, evening)!;
  assert.equal(f.window.to, new Date(bars[bars.length - 2].t * 1000).toISOString().slice(0, 10));
  const r = f.rules[0];
  assert.ok(!("unavailable" in r));
  if ("unavailable" in r) return;
  const run = evaluateSignals(SIGNAL_RULE_BY_ID["macd.signal_cross"], bars, { completed: bars.length - 1, barSeconds: D, includeDeveloping: false, cooldownBars: 0, suppressDuplicates: false, now: evening });
  assert.equal(run.status, "ok");
  if (run.status !== "ok") return;
  assert.equal(r.bullishInWindow + r.bearishInWindow, run.value.signals.length);
  if (r.latest) assert.ok(r.latest.date < new Date(last * 1000).toISOString().slice(0, 10));
  // From the next UTC day the candle counts.
  assert.equal(signalFacts(["macd.signal_cross"], bars, 300, last + D)!.window.to, new Date(last * 1000).toISOString().slice(0, 10));
  // Nothing complete yet: no facts.
  assert.equal(signalFacts(["macd.signal_cross"], bars.slice(0, 1), 300, bars[0].t + 10), null);
});
