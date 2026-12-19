import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  LIBRARY, OUTCOME_MEANING, groupNode, leafAvailability, leafFamily, leafNode, sanitizeConsensusList, validateConsensus,
  type ConsensusSpec, type DataContext, type Leaf,
} from "../lib/xchart-pro/consensus/spec.ts";
import { agreementText, breakdown, evaluateConsensus, eventEvidence, type ConsensusInput } from "../lib/xchart-pro/consensus/evaluate.ts";
import {
  CONSENSUS_STORE_KEY, CONSENSUS_TEMPLATES, appendChild, blankConsensus, duplicateSpec, loadConsensus, persistConsensus, removeNode, restoreDefaults, saveSpec, updateNode,
} from "../lib/xchart-pro/consensus/builder.ts";
import { EMPTY_HISTORY, mergeHistory, type AutoDetection } from "../lib/xchart-pro/patterns/autodraw-run.ts";

const T0 = 1_700_000_000, M5 = 300;
function walk(n: number, seed = 7) {
  let s = seed;
  const r = () => (s = (s * 16807) % 2147483647) / 2147483647;
  const out: { t: number; o: number; h: number; l: number; c: number; v: number }[] = [];
  let p = 100;
  for (let i = 0; i < n; i++) {
    const o = p;
    p *= 1 + (r() - 0.5) * 0.02;
    out.push({ t: T0 + i * M5, o, h: Math.max(o, p) * (1 + r() * 0.003), l: Math.min(o, p) * (1 - r() * 0.003), c: p, v: 1000 + r() * 5000 });
  }
  return out;
}
const DATA: DataContext = { have: new Set(["ohlcv", "volume"]), intraday: true, patterns: () => null };
const input = (bars: ReturnType<typeof walk>, o: Partial<ConsensusInput> = {}): ConsensusInput => ({ bars, completed: bars.length, barSec: M5, oi: null, data: DATA, patterns: null, ...o });
const spec = (rules: ConsensusSpec["rules"], o: Partial<ConsensusSpec> = {}): ConsensusSpec => ({ id: "t", name: "T", version: 1, revision: 1, description: "", enabled: true, confirmBars: 1, cooldownBars: 0, session: null, rules, ...o });
const close = { kind: "field" as const, field: "close" as const };
const k = (value: number) => ({ kind: "const" as const, value });
const ema = (length: number) => ({ kind: "indicator" as const, id: "ema", output: "value", params: { length } });
const above = (x: number): Leaf => ({ kind: "compare", op: "above", left: close, right: k(x) });
const below = (x: number): Leaf => ({ kind: "compare", op: "below", left: close, right: k(x) });

test("templates, the blank rule and every library preset are valid declarative rules", () => {
  for (const t of CONSENSUS_TEMPLATES) assert.deepEqual(validateConsensus(t.make(new Set())), [], t.id);
  assert.deepEqual(validateConsensus(blankConsensus()), []);
  for (const f of LIBRARY) for (const p of f.presets) assert.deepEqual(validateConsensus(spec({ buy: groupNode("r", "all", [leafNode(p.leaf, "a")]) })), [], `${f.id}: ${p.label}`);
  // The addendum's 17 condition families are all listed; families without data say why.
  assert.equal(LIBRARY.length, 17);
  for (const id of ["basis", "order-flow", "gex", "iv", "greeks"]) assert.match(LIBRARY.find((f) => f.id === id)!.unavailableReason ?? "", /\w/, id);
});

test("validation rejects code, unknown keys at any depth, unknown sources and impossible shapes", () => {
  const ok = spec({ buy: groupNode("r", "all", [leafNode(above(100), "a")]) });
  const bad = (mut: (s: Record<string, unknown>) => void) => { const s = structuredClone(ok) as unknown as Record<string, unknown>; mut(s); return validateConsensus(s); };
  assert.match(bad((s) => { s.script = "alert(1)"; }).join(), /unknown field script/);
  assert.match(bad((s) => { ((s.rules as Record<string, Record<string, unknown[]>>).buy.children[0] as Record<string, unknown>).code = "x"; }).join(), /unknown field code/);
  assert.match(bad((s) => { (((s.rules as Record<string, Record<string, unknown[]>>).buy.children[0] as Record<string, Record<string, unknown>>).leaf).fn = "x"; }).join(), /unknown field fn/);
  assert.match(bad((s) => { (((s.rules as Record<string, Record<string, unknown[]>>).buy.children[0] as Record<string, Record<string, Record<string, unknown>>>).leaf.right) = { kind: "indicator", id: "evil", output: "value", params: {} }; }).join(), /unknown indicator evil/);
  assert.match(validateConsensus(spec({ buy: groupNode("r", "all", [leafNode({ kind: "compare", op: "above", left: k(1), right: k(2) }, "a")]) })).join(), /at least one series/);
  assert.match(validateConsensus(spec({ buy: groupNode("r", "all", [{ ...leafNode({ kind: "pattern", typeId: "volume:spike", direction: "any", confirmedOnly: false }, "a"), htf: 2 }]) })).join(), /detection timeframe/);
  assert.match(validateConsensus(spec({ noTrade: groupNode("r", "all", [leafNode(above(1), "a")]) })).join(), /at least one BUY/);
  assert.match(validateConsensus(spec({ buy: groupNode("r", "all", []) })).join(), /at least one condition/);
  assert.match(validateConsensus(spec({ buy: groupNode("r", "all", [leafNode(above(1), "a"), leafNode(above(2), "a")]) })).join(), /repeated/);
  let deep = groupNode("g5", "all", [leafNode(above(1), "z")]);
  for (let d = 4; d >= 0; d--) deep = groupNode(`g${d}`, "all", [deep]);
  assert.match(validateConsensus(spec({ buy: deep })).join(), /nest at most/);
  assert.match(validateConsensus(spec({ buy: groupNode("r", "all", [leafNode(above(1), "a")]) }, { session: { from: "15:30", to: "09:15" } })).join(), /end after/);
  // Saved lists keep valid rules only.
  assert.equal(sanitizeConsensusList([ok, { ...ok, id: "x", eval: "1" }, ok, "junk"]).length, 1);
  const src = ["spec.ts", "evaluate.ts", "builder.ts"].map((f) => readFileSync(join(import.meta.dirname, "../lib/xchart-pro/consensus", f), "utf8")).join("\n");
  assert.doesNotMatch(src, /\beval\(|new Function|Function\(/, "no code execution");
});

test("missing data is unknown, never true or false, and is reported as insufficient data", () => {
  const bars = walk(200).map((b) => ({ ...b, v: 0 }));
  const vwap: Leaf = { kind: "compare", op: "above", left: close, right: { kind: "indicator", id: "vwap", output: "value", params: {} } };
  const noVol: DataContext = { ...DATA, have: new Set(["ohlcv"]) };
  assert.match(leafAvailability(vwap, noVol) ?? "", /no volume/);
  assert.match(leafAvailability(vwap, { ...DATA, intraday: false }) ?? "", /intraday/);
  const run = evaluateConsensus(spec({ buy: groupNode("r", "all", [leafNode(vwap, "a")]) }), input(bars, { data: noVol }));
  assert.ok(run.states.every((s) => s === "insufficient"));
  assert.equal(run.events.length, 0);
  assert.match(run.unavailable.get("a") ?? "", /no volume/);
  // A NOT of unknown stays unknown.
  const neg = evaluateConsensus(spec({ buy: groupNode("r", "all", [{ ...leafNode(vwap, "a"), negate: true }]) }), input(bars, { data: noVol }));
  assert.ok(neg.states.every((s) => s === "insufficient"));
  // OI, basis, IV and Greeks are disabled without their data.
  assert.match(leafAvailability({ kind: "trend", op: "rising", operand: { kind: "field", field: "oi" }, bars: 3 }, DATA) ?? "", /open-interest/);
  assert.match(leafAvailability({ kind: "compare", op: "above", left: { kind: "indicator", id: "of_delta", output: "delta", params: {} }, right: k(0) }, DATA) ?? "", /Unavailable/);
});

test("group logic: AND, OR, NOT, mandatory, minimum count, weights, and unknown handling", () => {
  const bars = walk(60);
  const hi = 1e9, lo = 0; // close > lo always, close > hi never
  const run = (g: ReturnType<typeof groupNode>) => evaluateConsensus(spec({ buy: g }), input(bars)).values.buy!.get(g.id)!.at(-1);
  const T = () => leafNode(above(lo), `t${Math.random().toString(36).slice(2, 6)}`);
  const F = () => leafNode(above(hi), `f${Math.random().toString(36).slice(2, 6)}`);
  const opt = <N extends ReturnType<typeof leafNode>>(n: N) => ({ ...n, role: "optional" as const });
  const man = <N extends ReturnType<typeof leafNode>>(n: N) => ({ ...n, role: "mandatory" as const });
  assert.equal(run(groupNode("g", "all", [opt(T()), opt(T())])), 1);
  assert.equal(run(groupNode("g", "all", [opt(T()), opt(F())])), 0);
  assert.equal(run(groupNode("g", "any", [opt(F()), opt(T())])), 1);
  assert.equal(run(groupNode("g", "any", [opt(F()), opt(F())])), 0);
  assert.equal(run(groupNode("g", "any", [man(F()), opt(T())])), 0, "a failed mandatory condition fails the group");
  assert.equal(run(groupNode("g", "all", [{ ...opt(F()), negate: true }])), 1, "NOT");
  assert.equal(run({ ...groupNode("g", "atLeast", [opt(T()), opt(F()), opt(T())]), min: 2 }), 1);
  assert.equal(run({ ...groupNode("g", "atLeast", [opt(T()), opt(F()), opt(F())]), min: 2 }), 0);
  assert.equal(run({ ...groupNode("g", "weighted", [{ ...opt(T()), weight: 3 }, { ...opt(F()), weight: 5 }]), min: 3 }), 1);
  assert.equal(run({ ...groupNode("g", "weighted", [{ ...opt(T()), weight: 2 }, { ...opt(F()), weight: 5 }]), min: 3 }), 0);
  // Unknown: 1 met + 1 unknown of min 2 is unknown, not failed.
  const unk = leafNode({ kind: "trend", op: "rising", operand: close, bars: 500 }, "u");
  assert.ok(Number.isNaN(run({ ...groupNode("g", "atLeast", [opt(T()), opt(unk)]), min: 2 })!));
  assert.equal(run({ ...groupNode("g", "atLeast", [opt(T()), opt(unk)]), min: 1 }), 1);
  assert.ok(Number.isNaN(run(groupNode("g", "all", [opt(T()), man(unk)]))!));
  assert.equal(run(groupNode("g", "all", [man(F()), man(unk)])), 0, "a failed condition decides even when another is unknown");
  // Nested groups.
  assert.equal(run(groupNode("g", "all", [man(T()), { ...groupNode("h", "any", [opt(F()), opt(T())]), role: "mandatory" as const }])), 1);
});

test("correlated conditions are identified and can be counted once per family", () => {
  const rsi = (op: "above" | "below", x: number): Leaf => ({ kind: "compare", op, left: { kind: "indicator", id: "rsi", output: "value", params: { length: 14 } }, right: k(x) });
  const stoch: Leaf = { kind: "compare", op: "above", left: { kind: "indicator", id: "stoch", output: "k", params: { k: 14, smooth: 3, d: 3 } }, right: k(-1) };
  assert.equal(leafFamily(rsi("above", 0)), leafFamily(stoch), "RSI and Stochastic are one family");
  assert.notEqual(leafFamily(rsi("above", 0)), leafFamily({ kind: "compare", op: "above", left: { kind: "indicator", id: "macd", output: "macd", params: { fast: 12, slow: 26, signal: 9 } }, right: k(0) }));
  assert.equal(leafFamily({ kind: "compare", op: "above", left: close, right: ema(20) }), "moving-average");
  const bars = walk(120);
  const g = (distinct: boolean) => ({ ...groupNode("g", "atLeast", [leafNode(rsi("above", -1), "a", "optional"), leafNode(stoch, "b", "optional")]), min: 2, distinctFamilies: distinct });
  assert.equal(evaluateConsensus(spec({ buy: g(false) }), input(bars)).values.buy!.get("g")!.at(-1), 1);
  assert.equal(evaluateConsensus(spec({ buy: g(true) }), input(bars)).values.buy!.get("g")!.at(-1), 0, "two oscillators are one independent family");
  const run = evaluateConsensus(spec({ buy: g(false) }), input(bars));
  const b = breakdown(run, "buy", bars.length - 1)!;
  assert.equal(b.met.length, 2);
  assert.equal(b.families.length, 1);
  const text = agreementText(b);
  assert.match(text, /2 of 2 conditions met, from 1 independent family/);
  assert.match(text, /share one family and are not independent evidence/);
  assert.match(text, /not a probability of profit/);
  assert.doesNotMatch(text, /%/);
});

test("causal: outcomes on a prefix of the bars never change when later bars arrive", () => {
  const bars = walk(700, 11);
  const specs = CONSENSUS_TEMPLATES.map((t) => t.make(new Set()));
  specs.push(spec({ buy: groupNode("r", "all", [
    { ...leafNode({ kind: "trend", op: "rising", operand: ema(10), bars: 2 }, "a", "mandatory"), htf: 3, consecutive: 2 },
    { ...leafNode({ kind: "change", op: "atLeast", operand: close, bars: 5, pct: 0.5 }, "b", "mandatory"), within: 4 },
  ]), sell: groupNode("s", "all", [leafNode({ kind: "signal", ruleId: "rsi.level_exit", direction: "bearish" }, "c", "mandatory")]) }, { confirmBars: 2, cooldownBars: 4 }));
  for (const s of specs) {
    const full = evaluateConsensus(s, input(bars));
    for (const cut of [150, 333, 512]) {
      const part = evaluateConsensus(s, input(bars.slice(0, cut)));
      assert.deepEqual(part.states, full.states.slice(0, cut), `${s.id} states at ${cut}`);
      assert.deepEqual(part.events, full.events.filter((e) => e.index < cut).map((e) => ({ ...e, confirmedAt: e.confirmedAt })), `${s.id} events at ${cut}`);
    }
  }
});

test("the forming bar is never evaluated, and outcomes carry their confirmation time and a reference price", () => {
  const bars = walk(300);
  const s = spec({ buy: groupNode("r", "all", [leafNode({ kind: "compare", op: "crossesAbove", left: close, right: ema(10) }, "a")]) });
  const run = evaluateConsensus(s, input(bars, { completed: 299 }));
  assert.equal(run.states.length, 299);
  assert.ok(run.events.every((e) => e.index < 299));
  const e = run.events.at(-1)!;
  assert.equal(e.confirmedAt, bars[e.index].t + M5);
  assert.equal(e.referencePrice, bars[e.index].c);
  assert.match(run.version, /^t rev 1 · consensus engine v1$/);
});

test("C.03 outcomes: conflict, NO TRADE, confirmation bars, cooldown and session filter", () => {
  const bars = walk(100);
  const yes = () => leafNode(above(0), Math.random().toString(36).slice(2, 8), "mandatory");
  // Both directions hold: one conflict, never a BUY and a SELL.
  const both = evaluateConsensus(spec({ buy: groupNode("b", "all", [yes()]), sell: groupNode("s", "all", [yes()]) }), input(bars));
  assert.equal(both.events.length, 1);
  assert.equal(both.events[0].outcome, "conflict");
  assert.deepEqual(both.events[0].rules.sort(), ["buy", "sell"]);
  assert.ok(both.states.every((x) => x === "conflict"));
  // NO TRADE withholds BUY but not exits.
  const nt = evaluateConsensus(spec({ buy: groupNode("b", "all", [yes()]), longExit: groupNode("x", "all", [yes()]), noTrade: groupNode("n", "all", [yes()]) }), input(bars));
  assert.deepEqual(nt.events.map((e) => e.outcome), ["longExit"]);
  assert.equal(nt.suppressed, 1);
  assert.ok(nt.states.every((x) => x === "noTrade"));
  // Confirmation bars: the event comes on the k-th consecutive bar.
  const cross = leafNode({ kind: "compare", op: "above", left: close, right: ema(5) }, "c", "mandatory");
  const k1 = evaluateConsensus(spec({ buy: groupNode("b", "all", [cross]) }), input(bars));
  const k3 = evaluateConsensus(spec({ buy: groupNode("b", "all", [cross]) }, { confirmBars: 3 }), input(bars));
  for (const e of k3.events) for (let j = e.index - 2; j <= e.index; j++) assert.equal(k1.states[j], "buy");
  // Cooldown: same outcome not repeated within the cooldown.
  const cd = evaluateConsensus(spec({ buy: groupNode("b", "all", [cross]) }, { cooldownBars: 10 }), input(bars));
  for (let i = 1; i < cd.events.length; i++) assert.ok(cd.events[i].index - cd.events[i - 1].index > 10);
  // Session (IST): T0 is 22:13 UTC → 03:43 IST; only bars opening 04:00–05:00 IST may report.
  const ses = evaluateConsensus(spec({ buy: groupNode("b", "all", [cross]) }, { session: { from: "04:00", to: "05:00" } }), input(bars));
  for (const e of ses.events) { const m = Math.floor(((e.time + 19800) % 86400) / 60); assert.ok(m >= 240 && m < 300); }
  // WAIT when rules are known and none holds.
  const wait = evaluateConsensus(spec({ buy: groupNode("b", "all", [leafNode(below(0), "z", "mandatory")]) }), input(bars));
  assert.ok(wait.states.every((x) => x === "wait"));
  // Short and SELL wording never implies authorisation to short.
  assert.match(OUTCOME_MEANING.sell, /does not mean opening a short/);
  assert.match(OUTCOME_MEANING.shortEntry, /not authorisation/);
});

test("pattern conditions hold on the bar the detection became known, respect confirmation, invalidation and coverage", () => {
  const bars = walk(50);
  const det = (o: Partial<AutoDetection>): AutoDetection => ({ key: "k", typeId: "volume:spike", name: "Spike", engine: "volume", direction: "bullish", status: "confirmed", time: bars[10].t, startTime: bars[10].t, points: [], high: 1, low: 0, tfSec: M5, ...o } as AutoDetection);
  const leaf = (o: Partial<Extract<Leaf, { kind: "pattern" }>> = {}): Leaf => ({ kind: "pattern", typeId: "volume:spike", direction: "bullish", confirmedOnly: false, ...o });
  const v = (l: Leaf, dets: AutoDetection[], from?: number) => evaluateConsensus(spec({ buy: groupNode("b", "all", [leafNode(l, "p", "mandatory")]) }), input(bars, { patterns: { detections: dets, from } })).values.buy!.get("p")!;
  const a = v(leaf(), [det({})]);
  assert.equal(a[10], 1);
  assert.equal(a[9], 0);
  assert.equal(a[11], 0);
  // Direction known later: holds when the direction is known.
  assert.equal(v(leaf(), [det({ directionKnownAt: bars[14].t })])[14], 1);
  // Confirmed only: at the engine's status bar.
  const eng = det({ engine: "chart", typeId: "volume:spike", statusTime: bars[17].t });
  assert.equal(v(leaf({ confirmedOnly: true }), [eng])[17], 1);
  assert.equal(v(leaf({ confirmedOnly: true }), [{ ...eng, statusTime: undefined }]).every((x) => x !== 1), true, "no confirmation time, no confirmed condition");
  // Invalidated before it was known: never holds.
  assert.ok(v(leaf(), [det({ status: "invalidated", statusTime: bars[9].t })]).every((x) => x !== 1));
  // Wrong direction and before coverage.
  assert.ok(v(leaf({ direction: "bearish" }), [det({})]).every((x) => x !== 1));
  const cov = v(leaf(), [det({})], bars[5].t);
  assert.ok(Number.isNaN(cov[4]));
  assert.equal(cov[5], 0);
  // Unavailable detector: unknown with the reason.
  const run = evaluateConsensus(spec({ buy: groupNode("b", "all", [leafNode(leaf(), "p")]) }), input(bars, { data: { ...DATA, patterns: () => "Pattern engine unavailable." }, patterns: { detections: [det({})] } }));
  assert.equal(run.unavailable.get("p"), "Pattern engine unavailable.");
  assert.ok(run.states.every((x) => x === "insufficient"));
});

test("C.04 information: totals, failed mandatory, missing data, supporting and conflicting evidence", () => {
  const bars = walk(120);
  const s = spec({
    buy: groupNode("b", "all", [leafNode(above(0), "b1", "mandatory"), { ...groupNode("g", "any", [leafNode(below(0), "b2"), leafNode(above(0), "b3"), leafNode({ kind: "trend", op: "rising", operand: close, bars: 500 }, "b4")]) }]),
    sell: groupNode("s", "all", [leafNode(above(0), "s1", "mandatory"), leafNode(below(0), "s2", "mandatory")]),
  });
  const run = evaluateConsensus(s, input(bars));
  const e = run.events[0];
  assert.equal(e.outcome, "buy");
  const ev = eventEvidence(run, e);
  const m = ev.main[0];
  assert.equal(m.total, 4);
  assert.equal(m.met.length, 2);
  assert.equal(m.failed.length, 1);
  assert.equal(m.missing.length, 1);
  assert.equal(m.mandatoryFailed.length, 0);
  assert.ok(ev.opposite);
  assert.equal(ev.opposite!.met.length, 1, "the SELL condition that held is conflicting evidence");
  assert.equal(ev.opposite!.mandatoryFailed.length, 1);
});

test("builder edits, saving with revisions, duplicate, defaults and persistence", () => {
  let s = blankConsensus();
  const root = s.rules.buy!;
  const added = appendChild(root, root.id, leafNode(above(1), "zz"));
  assert.equal(added.children.length, 3);
  assert.equal(removeNode(added, "zz").children.length, 2);
  assert.equal((updateNode(added, "zz", (n) => ({ ...n, negate: true })) as typeof root).children[2].negate, true);
  let r = saveSpec([], s);
  assert.deepEqual(r.errors, []);
  s = { ...s, rules: { ...s.rules, buy: added } };
  r = saveSpec(r.list, s);
  assert.equal(r.list[0].revision, 2, "an edited rule gets a new revision");
  assert.equal(saveSpec(r.list, { ...r.list[0], enabled: false }).list[0].revision, 2, "enabling or disabling is not a new revision");
  assert.match(saveSpec(r.list, { ...s, rules: {} }).errors.join(), /at least one/);
  const d = duplicateSpec(r.list, s.id)!;
  assert.notEqual(d.id, s.id);
  assert.deepEqual(validateConsensus(d), []);
  const t = CONSENSUS_TEMPLATES[0].make(new Set());
  assert.deepEqual(restoreDefaults({ ...t, rules: { buy: groupNode("x", "all", [leafNode(above(1), "q")]) }, revision: 5 }).rules, t.rules);
  const mem = new Map<string, string>();
  const store = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v) };
  assert.ok(persistConsensus(store, r.list));
  assert.ok(mem.has(CONSENSUS_STORE_KEY));
  assert.deepEqual(loadConsensus(store), r.list);
  mem.set(CONSENSUS_STORE_KEY, "{bad json");
  assert.deepEqual(loadConsensus(store), []);
});

test("Consensus is its own toolbar menu; enabled rules run pattern detectors in the background without drawing them", async () => {
  const { TOP_MENUS } = await import("../lib/xchart-pro/workspace.ts");
  const m = TOP_MENUS.find((x) => x.id === "xsignal-consensus");
  assert.ok(m);
  assert.equal(m.label, "Consensus");
  const term = readFileSync(join(import.meta.dirname, "../components/chart/chart-terminal.tsx"), "utf8");
  assert.match(term, /"xsignal-consensus": \(\) => setCsOpen/);
  assert.match(term, /\.\.\.consensus\.markers/);
  assert.match(term, /selected: autoOn \? autoSel\.selected : EMPTY_TYPES, extraRun: runTypes/, "background detectors never become the displayed selection");
  // S.06: the background list is the consensus rules' types plus the Send to source's types.
  assert.match(term, /const runTypes = useMemo\(\(\) => \(hoSpec \? \[\.\.\.new Set\(\[\.\.\.csPatternTypes, \.\.\.sourcePatternTypes\(hoSpec\)\]\)\] : csPatternTypes\)/);
  const hook = readFileSync(join(import.meta.dirname, "../components/chart/pro/use-auto-patterns.ts"), "utf8");
  assert.match(hook, /const visible = useMemo\(\(\) => \{ const sel = new Set\(shownSel\)/, "only the displayed selection is drawn");
  const { consensusPatternTypes } = await import("../lib/xchart-pro/consensus/builder.ts");
  const s = spec({ buy: groupNode("b", "all", [leafNode({ kind: "pattern", typeId: "volume:spike", direction: "any", confirmedOnly: false }, "p")]) });
  assert.deepEqual(consensusPatternTypes([s]), ["volume:spike"]);
  assert.deepEqual(consensusPatternTypes([{ ...s, enabled: false }]), [], "disabled rules run nothing in the background");
});

test("the first pattern condition can be added: picking does not wait for detections, and the draft starts them", () => {
  const term = readFileSync(join(import.meta.dirname, "../components/chart/chart-terminal.tsx"), "utf8");
  assert.match(term, /<XSignalConsensusPanel[^>]*data=\{consensus\.pickData\}/, "the builder uses picker availability, not loaded detections");
  assert.match(term, /consensusPatternTypes\(csOpen && csDraft \? \[\.\.\.csSpecs, \{ \.\.\.csDraft, enabled: true \}\] : csSpecs\)/, "the rule being edited asks for its detections");
  assert.match(term, /onDraft=\{setCsDraft\}/);
  const hook = readFileSync(join(import.meta.dirname, "../components/chart/pro/use-xsignal-consensus.ts"), "utf8");
  const pick = hook.slice(hook.indexOf("const pickData"), hook.indexOf("const barSec"));
  assert.ok(pick.length > 0);
  assert.doesNotMatch(pick, /not loaded|loading/, "a pattern is pickable before any rule has run detections");
  assert.match(pick, /status === "unavailable"/, "a pattern whose engine is known to be down stays disabled, with the reason");
});

test("a confirmation stays in history after a later invalidation (browser sweeps and engine patterns)", () => {
  const bars = walk(40);
  const leaf: Leaf = { kind: "pattern", typeId: "liquidity:low-sweep", direction: "bullish", confirmedOnly: true };
  const v = (dets: AutoDetection[], n = bars.length) => evaluateConsensus(spec({ buy: groupNode("b", "all", [leafNode(leaf, "p", "mandatory")]) }), input(bars.slice(0, n), { patterns: { detections: dets } })).values.buy!.get("p")!;
  const sweep = (o: Partial<AutoDetection>): AutoDetection => ({ key: "s", typeId: "liquidity:low-sweep", name: "Sweep", engine: "liquidity", direction: "bullish", status: "confirmed", time: bars[10].t, startTime: bars[8].t, points: [], high: 1, low: 0, tfSec: M5, ...o } as AutoDetection);
  // Before the invalidation bar the sweep is confirmed; once a later close crosses the level it is invalidated.
  const early = v([sweep({})], 15), late = v([sweep({ status: "invalidated", statusTime: bars[25].t })]);
  assert.equal(early[10], 1);
  assert.equal(late[10], 1, "the earlier confirmation is not erased by what came after it");
  assert.deepEqual(late.slice(0, 15), early, "causal: later bars never change earlier values");
  // Engine pattern: confirmed in one run, invalidated in a later one; history keeps the confirmation time.
  const eng = (o: Partial<AutoDetection>): AutoDetection => sweep({ key: "e", engine: "chart", statusTime: bars[17].t, ...o });
  const h1 = mergeHistory(EMPTY_HISTORY, [eng({})], 1);
  const h2 = mergeHistory(h1.history, [eng({ status: "invalidated", statusTime: bars[30].t })], 2);
  assert.equal(h2.detections[0].status, "invalidated");
  assert.equal(h2.detections[0].confirmedTime, bars[17].t);
  assert.equal(v(h2.detections)[17], 1);
  // An engine pattern invalidated without ever being seen confirmed has no confirmation to report.
  assert.ok(v([eng({ status: "invalidated", statusTime: bars[30].t })]).every((x) => x !== 1));
});

test("an outcome blocked by the session, cooldown or NO TRADE is reported once, on its first eligible bar", () => {
  const bars = walk(100);
  const yes = () => leafNode(above(0), Math.random().toString(36).slice(2, 8), "mandatory");
  // Session: T0 opens 03:43 IST (5-minute bars); the rule holds from bar 0, so it is reported on the first bar in the
  // session, which opens at 04:03 IST.
  const ses = evaluateConsensus(spec({ buy: groupNode("b", "all", [yes()]) }, { session: { from: "04:00", to: "05:00" } }), input(bars));
  assert.equal(ses.events.length, 1, "an uninterrupted run is reported once");
  assert.equal(Math.floor(((ses.events[0].time + 19800) % 86400) / 60), 243);
  assert.equal(ses.events[0].index, 4);
  // NO TRADE for bars 0–19 (a detection on bar 0, within 20 bars): BUY is reported on bar 20, not withheld for good.
  const det = { key: "n", typeId: "volume:spike", name: "Spike", engine: "volume", direction: "bullish", status: "confirmed", time: bars[0].t, startTime: bars[0].t, points: [], high: 1, low: 0, tfSec: M5, values: {} } as AutoDetection;
  const quiet = { ...leafNode({ kind: "pattern", typeId: "volume:spike", direction: "any", confirmedOnly: false }, "q", "mandatory"), within: 20 };
  const nt = evaluateConsensus(spec({ buy: groupNode("b", "all", [yes()]), noTrade: groupNode("n", "all", [quiet]) }), input(bars, { patterns: { detections: [det] } }));
  assert.deepEqual(nt.events.map((e) => [e.outcome, e.index]), [["buy", 20]]);
  assert.equal(nt.suppressed, 0, "a delayed outcome is not counted as withheld");
});

test("count each family once keeps a higher-weight unknown member: the group stays unknown, never failed", () => {
  const bars = walk(80);
  // Same family (moving averages), weights 1 (EMA(5) above 0 holds from bar 4) and 5 (warming up: EMA(60) unknown before bar 59).
  const g = { ...groupNode("w", "weighted", [{ ...leafNode({ kind: "compare", op: "above", left: ema(5), right: k(0) }, "a"), weight: 1 }, { ...leafNode({ kind: "compare", op: "above", left: close, right: ema(60) }, "b"), weight: 5 }]), min: 5, distinctFamilies: true };
  assert.equal(leafFamily((g.children[0] as { leaf: Leaf }).leaf), leafFamily((g.children[1] as { leaf: Leaf }).leaf), "fixture: one family");
  const run = evaluateConsensus(spec({ buy: { ...groupNode("r", "all", [{ ...g, role: "mandatory" }]) } }), input(bars));
  const v = run.values.buy!.get("w")!;
  assert.ok(Number.isNaN(v[10]), "satisfied weight 1, but weight 5 could still hold: unknown");
  assert.ok(v.slice(60).every((x) => x === 0 || x === 1));
  // Negated, it must not turn the unknown into a BUY.
  const neg = evaluateConsensus(spec({ buy: groupNode("r", "all", [{ ...g, role: "mandatory", negate: true }]) }), input(bars));
  assert.ok(neg.events.every((e) => e.index >= 59), "no BUY while the heavier member is warming up");
});

test("custom patterns: deleted, invalid or data-missing patterns are unavailable, never 'did not hold'", async () => {
  const { patternUnavailable } = await import("../lib/xchart-pro/patterns/xpattern.ts");
  const p = { id: "p-oi", name: "oi", version: 1 as const, bars: 2, bias: "neutral" as const, conditions: [{ kind: "oi" as const, bar: 0, dir: "down" as const }] };
  const bars = walk(40);
  assert.match(patternUnavailable(p, bars) ?? "", /uses OI/);
  assert.equal(patternUnavailable(p, bars, { oi: bars.map(() => 1000) }), null);
  const hook = readFileSync(join(import.meta.dirname, "../components/chart/pro/use-xsignal-consensus.ts"), "utf8");
  assert.match(hook, /typeId\.startsWith\("custom:"\)[\s\S]{0,200}patternUnavailable\(p, doneBars, \{ oi: doneOi \}\) : "This custom pattern no longer exists/);
  const pick = hook.slice(hook.indexOf("const pickData"), hook.indexOf("const barSec"));
  assert.match(pick, /seriesReason\(typeId\)/, "the picker applies the same custom-pattern checks");
});

test("pattern coverage: nothing before the chart lands on bar 0, warm-up is unknown, undecided confirmations are unknown", async () => {
  const { browserWarmup } = await import("../lib/xchart-pro/patterns/autodraw-run.ts");
  const bars = walk(60);
  const leaf: Leaf = { kind: "pattern", typeId: "volume:spike", direction: "any", confirmedOnly: false };
  const det = (o: Partial<AutoDetection & { undecided: boolean }>) => ({ key: "k", typeId: "volume:spike", name: "Spike", engine: "volume", direction: "bullish", status: "confirmed", time: bars[10].t, startTime: bars[10].t, points: [], high: 1, low: 0, tfSec: M5, values: {}, ...o } as AutoDetection & { undecided?: boolean });
  const v = (dets: (AutoDetection & { undecided?: boolean })[], from?: number) => evaluateConsensus(spec({ buy: groupNode("b", "all", [leafNode(leaf, "p", "mandatory")]) }), input(bars, { patterns: { detections: dets, from } })).values.buy!.get("p")!;
  assert.equal(v([det({ time: bars[0].t - M5 })])[0], 0, "a detection known before the first loaded bar is not relocated onto it");
  assert.equal(v([det({ time: bars[0].t })])[0], 1);
  assert.ok(Number.isNaN(v([det({ undecided: true })])[10]), "a confirmation that cannot be decided is unknown, not holding");
  assert.ok(Number.isNaN(v([], bars[50].t)[49]) && v([], bars[50].t)[50] === 0, "before coverage unknown, after it known");
  // Warm-ups match the detectors' defaults.
  assert.equal(browserWarmup("volume", 60), 50);
  assert.equal(browserWarmup("volume", 50), null, "volumeEvents never reports on 50 bars");
  assert.equal(browserWarmup("liquidity", 31), 20);
  assert.equal(browserWarmup("liquidity", 30), null, "sweeps run only with more than 30 bars");
  assert.equal(browserWarmup("oi", 60, bars.map(() => 1000)), 26);
  assert.equal(browserWarmup("oi", 60, null), null);
  const xv = readFileSync(join(import.meta.dirname, "../lib/xchart-pro/analytics/xvolume.ts"), "utf8");
  assert.match(xv, /export function volumeEvents\(bars: readonly XVBar\[\], lookback = 50,/);
  const xi = readFileSync(join(import.meta.dirname, "../lib/xchart-pro/analytics/xinterest.ts"), "utf8");
  assert.match(xi, /export function oiEvents\(bars: readonly XIBar\[\], oi: readonly number\[\], lookback = 50,[\s\S]{0,400}if \(w\.length < lookback \/ 2\) continue;/);
  const sw = readFileSync(join(import.meta.dirname, "../lib/xchart-pro/liquidity/sweeps.ts"), "utf8");
  assert.match(sw, /const DEFAULTS: Required<SweepOptions> = \{ lookback: 20,/);
  const ap = readFileSync(join(import.meta.dirname, "../components/chart/pro/use-auto-patterns.ts"), "utf8");
  assert.match(ap, /id\.startsWith\("liquidity:"\)\) && done\.length > 30\)/);
  assert.match(ap, /detections: eligible,/, "consensus receives detections filtered by the analytical settings");
});

test("eligibility applies analytical settings and leaves undecidable confirmations undecided", async () => {
  const { eligibility, DEFAULT_AUTO_SETTINGS } = await import("../lib/xchart-pro/patterns/autodraw-run.ts");
  const bars = walk(60).map((b, i) => ({ ...b, v: i === 40 ? 50_000 : 1000 }));
  const d = (i: number) => ({ key: "k", typeId: "volume:spike", name: "Spike", engine: "volume", direction: "bullish", status: "confirmed", time: bars[i].t, startTime: bars[i].t, points: [], high: 1, low: 0, tfSec: M5, values: {} } as AutoDetection);
  const ctx = { bars, oi: null, htf: null, tfSec: M5, htfSec: M5 };
  const s = { ...DEFAULT_AUTO_SETTINGS, volumeConfirm: true, volumeMult: 1.5 };
  assert.equal(eligibility(d(40), s, ctx).ok, true);
  assert.equal(eligibility(d(41), s, ctx).ok, false);
  assert.equal(eligibility(d(10), s, ctx).ok, null, "fewer than 20 prior bars: not decidable");
  assert.equal(eligibility(d(41), DEFAULT_AUTO_SETTINGS, ctx).ok, true, "without confirmation settings every detection is eligible");
  assert.equal(eligibility(d(41), { ...DEFAULT_AUTO_SETTINGS, mtfConfirm: true }, ctx).ok, null, "higher-timeframe evidence not loaded: undecided");
});

test("gaps after the warm-up are unknown: missing OI or volume sessions, and custom conditions that cannot be computed", async () => {
  const { browserGaps } = await import("../lib/xchart-pro/patterns/autodraw-run.ts");
  const { runPattern } = await import("../lib/xchart-pro/patterns/xpattern.ts");
  const { oiEvents } = await import("../lib/xchart-pro/analytics/xinterest.ts");
  const bars = walk(90);
  const oi = bars.map((_, i) => (i === 60 ? NaN : 1000 + ((i * 37) % 11) * 10));
  const gap = browserGaps("oi", bars, oi)!;
  assert.equal(gap(60), true, "no OI on the bar");
  assert.equal(gap(61), true, "no change on the bar after a missing session");
  assert.equal(gap(70), false);
  assert.equal(gap(10), true, "fewer than 25 prior changes");
  // The mask agrees with the detector: wherever oiEvents could report, the bar is not a gap.
  const evaluable = new Set(oiEvents(bars, oi).map((e) => e.index));
  for (const i of evaluable) assert.equal(gap(i), false);
  assert.equal(browserGaps("volume", [{ v: 0 }, { v: 5 }])!(0), true);
  assert.equal(browserGaps("liquidity", bars), undefined);
  // In evaluation a gap is unknown, so a negated condition never turns it into evidence.
  const leaf: Leaf = { kind: "pattern", typeId: "oi:expansion", direction: "any", confirmedOnly: false };
  const run = evaluateConsensus(spec({ buy: groupNode("b", "all", [{ ...leafNode(leaf, "p", "mandatory"), negate: true }]) }), input(bars, { patterns: { detections: [], unknownAt: () => gap } }));
  assert.ok(Number.isNaN(run.values.buy!.get("p")![60]));
  assert.ok(run.events.every((e) => !gap(e.index)), "no BUY on a bar without OI evidence");
  // Custom pattern with an OI clause: unknown on the missing session, a match or a known miss elsewhere.
  const r = runPattern({ id: "p-gap", name: "p", version: 1, bars: 2, bias: "neutral", conditions: [{ kind: "oi", bar: 0, dir: "up" }] }, bars, { oi });
  assert.equal(r.status, "ok");
  if (r.status === "ok") {
    assert.ok(r.unknown!.includes(60) && r.unknown!.includes(61));
    assert.ok(!r.matches.some((m) => m.index === 60 || m.index === 61));
  }
  // A condition that fails is a known miss even when another cannot be computed.
  const r2 = runPattern({ id: "p-gap", name: "p", version: 1, bars: 2, bias: "neutral", conditions: [{ kind: "compare", left: { bar: 0, measure: "close" }, op: "lt", right: { value: 0 } }, { kind: "oi", bar: 0, dir: "up" }] }, bars, { oi });
  assert.equal(r2.status, "ok");
  if (r2.status === "ok") assert.equal(r2.unknown!.length, 0);
});

test("signal filters still warming up are unknown, not 'no signal'", async () => {
  const { SIGNAL_RULE_BY_ID } = await import("../lib/xchart-pro/signals/registry.ts");
  const { evaluateSignals } = await import("../lib/xchart-pro/signals/evaluate.ts");
  // 100 oscillating bars: MACD crosses, but the EMA(200) trend filter never has a value.
  const bars = Array.from({ length: 100 }, (_, i) => { const c = 100 + 5 * Math.sin(i / 4); return { t: T0 + i * M5, o: c - 0.2, h: c + 1, l: c - 1, c, v: 1000 }; });
  const plain = SIGNAL_RULE_BY_ID["macd.signal_cross"], trend = SIGNAL_RULE_BY_ID["macd.signal_cross_trend"];
  assert.ok(plain && trend && trend.filters?.trendEma === 200, "fixture: the trend-filtered rule uses EMA(200)");
  const r = evaluateSignals(trend, bars, { completed: 100, intraday: true, barSeconds: M5, suppressDuplicates: false, cooldownBars: 0 });
  assert.equal(r.status, "ok");
  if (r.status === "ok") { assert.equal(r.value.signals.length, 0); assert.ok((r.value.undecided ?? []).length > 0); }
  const sig = (ruleId: string, direction: "bullish" | "bearish"): Leaf => ({ kind: "signal", ruleId, direction });
  const run = evaluateConsensus(spec({ buy: groupNode("b", "all", [leafNode(sig("macd.signal_cross", "bullish"), "x", "mandatory"), { ...leafNode(sig("macd.signal_cross_trend", "bullish"), "y", "mandatory"), negate: true }]) }), input(bars));
  assert.equal(run.events.filter((e) => e.outcome === "buy").length, 0, "NOT of an undecided filtered signal never produces BUY");
  const plainRun = evaluateConsensus(spec({ buy: groupNode("b", "all", [leafNode(sig("macd.signal_cross", "bullish"), "x", "mandatory")]) }), input(bars));
  assert.ok(plainRun.events.length > 0, "fixture: the unfiltered crossover does fire");
});

test("a retained detection still holds after the engine's coverage moves past its bar", () => {
  const bars = walk(40);
  const leaf: Leaf = { kind: "pattern", typeId: "volume:spike", direction: "any", confirmedOnly: false };
  const d = { key: "k", typeId: "volume:spike", name: "Spike", engine: "chart", direction: "bullish", status: "confirmed", time: bars[10].t, startTime: bars[10].t, points: [], high: 1, low: 0, tfSec: M5, values: {}, retained: true } as AutoDetection;
  const v = evaluateConsensus(spec({ buy: groupNode("b", "all", [leafNode(leaf, "p", "mandatory")]) }), input(bars, { patterns: { detections: [d], from: bars[20].t } })).values.buy!.get("p")!;
  assert.equal(v[10], 1, "known evidence is kept");
  assert.ok(Number.isNaN(v[11]) && Number.isNaN(v[19]), "absence before coverage stays unknown");
  assert.equal(v[20], 0);
});

test("one continuous conflict is reported once, even when the opposing rules start on different bars", () => {
  const bars = walk(30);
  const always: Leaf = above(0);
  // BUY holds from bar 0; SELL from bar 1 (NOT a pattern known on bar 0, i.e. a one-bar delay), confirmBars 2.
  const det = { key: "z", typeId: "volume:spike", name: "Spike", engine: "volume", direction: "bullish", status: "confirmed", time: bars[0].t, startTime: bars[0].t, points: [], high: 1, low: 0, tfSec: M5, values: {} } as AutoDetection;
  const notFirst = { ...leafNode({ kind: "pattern", typeId: "volume:spike", direction: "any", confirmedOnly: false }, "q", "mandatory"), negate: true };
  const run = evaluateConsensus(spec({ buy: groupNode("b", "all", [leafNode(always, "a", "mandatory")]), sell: groupNode("s", "all", [leafNode(always, "c", "mandatory"), notFirst]) }, { confirmBars: 2 }), input(bars, { patterns: { detections: [det] } }));
  assert.equal(run.states[0], "buy");
  assert.ok(run.states.slice(1).every((x) => x === "conflict"), "fixture: overlap from bar 1");
  // BUY reaches 2 bars on bar 1, where SELL also holds: one conflict; SELL's run is consumed, so bar 2 adds nothing.
  assert.deepEqual(run.events.map((e) => [e.outcome, e.index]), [["conflict", 1]]);
});

test("two-sided and expired detections keep their original event bar", () => {
  const bars = walk(40);
  const d = (o: Partial<AutoDetection>) => ({ key: "r", typeId: "volume:spike", name: "Rectangle", engine: "chart", direction: "neutral", status: "forming", time: bars[10].t, startTime: bars[5].t, points: [], high: 1, low: 0, tfSec: M5, values: {}, ...o } as AutoDetection);
  const v = (l: Partial<Extract<Leaf, { kind: "pattern" }>>, dets: AutoDetection[]) => evaluateConsensus(spec({ buy: groupNode("b", "all", [leafNode({ kind: "pattern", typeId: "volume:spike", direction: "any", confirmedOnly: false, ...l }, "p", "mandatory")]) }), input(bars, { patterns: { detections: dets } })).values.buy!.get("p")!;
  const before = v({}, [d({ directionKnownAt: null })]);
  const after = v({}, [d({ direction: "bullish", directionKnownAt: bars[20].t })]);
  assert.equal(before[10], 1);
  assert.equal(after[10], 1, "a later breakout does not move a direction-agnostic outcome");
  assert.equal(after[20], 0);
  assert.equal(v({ direction: "bullish" }, [d({ direction: "bullish", directionKnownAt: bars[20].t })])[20], 1, "a selected direction waits for the breakout");
  // Expired without a reported bar: the detection event stands. Invalidated without one: unknown on that bar.
  assert.equal(v({}, [d({ status: "expired" })])[10], 1);
  assert.ok(Number.isNaN(v({}, [d({ status: "invalidated" })])[10]));
  assert.equal(v({}, [d({ status: "invalidated" })])[11], 0);
});
