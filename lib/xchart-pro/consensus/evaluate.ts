/**
 * XSignal Consensus evaluator (S.04). Interprets a validated `ConsensusSpec` over the completed bars of a chart.
 *
 * Every condition has three values per bar: holds (1), does not hold (0) or unknown (NaN: warm-up, missing data, data
 * or engine not available). Unknown is never read as holding or failing: a group whose result depends on unknown
 * conditions is unknown, and a bar whose rules are unknown is reported as "Insufficient data".
 *
 * Guarantees:
 * - Causal: the value at bar i reads bars ≤ i only. Indicators come from the strategy resolver (B.19), signals from the
 *   S.01 evaluator, higher-timeframe conditions from complete groups of chart bars (`resample`), and pattern conditions
 *   from the time each Auto Patterns detection became known (its bar close, its direction and confirmation times).
 * - Completed bars only: the forming bar is never evaluated, so a reported outcome never moves or disappears.
 * - Agreement is counted, never turned into a probability; conditions of one family are reported as correlated.
 * - The reference price is the close of the outcome bar. It is not an execution price, and nothing here places orders.
 */
import type { Bar } from "../../ta/catalog.ts";
import type { OBar } from "../analytics/core.ts";
import { resample } from "../analytics/trend.ts";
import { confirmedSince, type AutoDetection } from "../patterns/autodraw-run.ts";
import { AUTO_PATTERN_BY_ID } from "../patterns/autodraw.ts";
import { evaluateSignals } from "../signals/evaluate.ts";
import { SIGNAL_RULE_BY_ID } from "../signals/registry.ts";
import { seriesSource } from "../strategy/engine.ts";
import { STRATEGY_INDICATORS, istMinutes, type StrategyBars } from "../strategy/indicators.ts";
import {
  COMPARE_LABEL, CONSENSUS_ENGINE_VERSION, FAMILY_LABEL, OPPOSITE, OUTCOMES, leafAvailability, leafFamily, type BarState, type CNode, type COperand,
  type ConsensusSpec, type DataContext, type GroupNode, type Leaf, type LeafNode, type Outcome,
} from "./spec.ts";

const fin = Number.isFinite;

export type PatternInput = {
  /**
   * Detections that passed the Auto Patterns analytical settings. `undecided`: a confirmation the settings require
   * cannot be decided on its bar (evidence missing), so the condition is unknown there rather than holding.
   */
  detections: readonly (AutoDetection & { undecided?: boolean })[];
  /**
   * Earliest bar time the detections cover (or a function giving it by pattern type); bars before it are unknown for
   * pattern conditions. Engine detections cover the engine's lookback; browser detectors start after their warm-up.
   */
  from?: number | ((typeId: string) => number | undefined);
  /** Bars inside the coverage that a detector could not evaluate (for example missing OI that session): unknown there. */
  unknownAt?: (typeId: string) => ((index: number) => boolean) | undefined;
};
export type ConsensusInput = {
  bars: readonly Bar[];
  /** Number of leading bars that are complete. Only these are evaluated. */
  completed: number;
  /** Seconds per chart bar (null when unknown: the next bar's open is used as a bar's close). */
  barSec: number | null;
  /** Open interest aligned with `bars`, or null. */
  oi: readonly number[] | null;
  data: DataContext;
  patterns: PatternInput | null;
};

export type ConsensusEvent = {
  outcome: Outcome | "conflict";
  /** The rules that held on the bar (two for a conflict). */
  rules: Outcome[];
  index: number;
  time: number;
  /** When the outcome became known: the close of its bar. */
  confirmedAt: number | null;
  /** Close of the outcome bar. A reference, not an execution price. */
  referencePrice: number;
};
export type ConsensusRun = {
  spec: ConsensusSpec;
  version: string;
  completed: number;
  /** Bar state of each completed bar. */
  states: BarState[];
  events: ConsensusEvent[];
  /** Values of every node by outcome (after NOT and modifiers). */
  values: Partial<Record<Outcome, Map<string, number[]>>>;
  /** Why a leaf is unknown on every bar (data or engine not available). */
  unavailable: Map<string, string>;
  /** Outcomes withheld by NO TRADE. */
  suppressed: number;
};

// ---------------------------------------------------------------- descriptions

const operandText = (o: COperand) => {
  if (o.kind === "const") return String(o.value);
  if (o.kind === "field") return o.field === "oi" ? "Open interest" : o.field[0].toUpperCase() + o.field.slice(1);
  const def = STRATEGY_INDICATORS[o.id];
  const ps = Object.values(o.params).join(", ");
  const label = o.id.toUpperCase().replace(/_/g, " ");
  return `${label}${ps ? `(${ps})` : ""}${def && def.outputs.length > 1 ? ` ${o.output}` : ""}`;
};
export function describeLeaf(l: Leaf): string {
  switch (l.kind) {
    case "compare": return `${operandText(l.left)} ${COMPARE_LABEL[l.op]} ${operandText(l.right)}`;
    case "trend": return `${operandText(l.operand)} ${l.op} over ${l.bars} bar${l.bars === 1 ? "" : "s"}`;
    case "change": return `${operandText(l.operand)} change over ${l.bars} bar${l.bars === 1 ? "" : "s"} ${l.op === "atLeast" ? "≥" : "≤"} ${l.pct}%`;
    case "signal": return `${SIGNAL_RULE_BY_ID[l.ruleId]?.name ?? l.ruleId}: ${l.direction} signal`;
    case "pattern": {
      const name = AUTO_PATTERN_BY_ID[l.typeId]?.name ?? l.typeId.replace(/^custom:/, "custom pattern ");
      return `${name}${l.direction === "any" ? "" : ` (${l.direction})`} ${l.confirmedOnly ? "confirmed" : "detected"}`;
    }
  }
}
export function describeNode(n: LeafNode): string {
  const mods = [n.consecutive > 1 ? `on ${n.consecutive} consecutive bars` : "", n.within > 1 ? `within the last ${n.within} bars` : "", n.htf > 1 ? `on ${n.htf}× the chart timeframe` : ""].filter(Boolean);
  return `${n.negate ? "NOT " : ""}${describeLeaf(n.leaf)}${mods.length ? ` · ${mods.join(" · ")}` : ""}`;
}

// ---------------------------------------------------------------- leaf series

const toStrategyBars = (b: readonly { t: number; o: number; h: number; l: number; c: number; v?: number }[]): StrategyBars => ({
  time: b.map((x) => x.t), open: b.map((x) => x.o), high: b.map((x) => x.h), low: b.map((x) => x.l), close: b.map((x) => x.c), volume: b.map((x) => (fin(x.v) ? (x.v as number) : NaN)),
});
type Frame = { bars: Bar[]; src: ReturnType<typeof seriesSource>; oi: number[] | null; barSec: number | null; intraday: boolean };

function operandSeries(o: COperand, f: Frame): number[] {
  const n = f.bars.length;
  if (o.kind === "const") return new Array<number>(n).fill(o.value);
  if (o.kind === "field") return o.field === "oi" ? (f.oi ?? new Array<number>(n).fill(NaN)) : (f.src.field(o.field) as number[] | null) ?? new Array<number>(n).fill(NaN);
  return (f.src.indicator(o.id, o.output, o.params) as number[] | null) ?? new Array<number>(n).fill(NaN);
}

/** Event conditions are true on one bar (a cross, a signal); state conditions persist. */
const isEvent = (l: Leaf) => (l.kind === "compare" && (l.op === "crossesAbove" || l.op === "crossesBelow")) || l.kind === "signal" || l.kind === "pattern";

function baseSeries(l: Leaf, f: Frame): { v: number[]; reason?: string } {
  const n = f.bars.length, v = new Array<number>(n).fill(NaN);
  switch (l.kind) {
    case "compare": {
      const a = operandSeries(l.left, f), b = operandSeries(l.right, f);
      for (let i = 0; i < n; i++) {
        if (!fin(a[i]) || !fin(b[i])) continue;
        if (l.op === "above") v[i] = a[i] > b[i] ? 1 : 0;
        else if (l.op === "below") v[i] = a[i] < b[i] ? 1 : 0;
        else if (i > 0 && fin(a[i - 1]) && fin(b[i - 1])) v[i] = l.op === "crossesAbove" ? (a[i] > b[i] && a[i - 1] <= b[i - 1] ? 1 : 0) : (a[i] < b[i] && a[i - 1] >= b[i - 1] ? 1 : 0);
      }
      return { v };
    }
    case "trend": case "change": {
      const a = operandSeries(l.operand, f);
      for (let i = l.bars; i < n; i++) {
        const x = a[i], y = a[i - l.bars];
        if (!fin(x) || !fin(y)) continue;
        if (l.kind === "trend") v[i] = (l.op === "rising" ? x > y : x < y) ? 1 : 0;
        else { if (y === 0) continue; const pct = (x / y - 1) * 100; v[i] = (l.op === "atLeast" ? pct >= l.pct : pct <= l.pct) ? 1 : 0; }
      }
      return { v };
    }
    case "signal": {
      const rule = SIGNAL_RULE_BY_ID[l.ruleId];
      const r = evaluateSignals(rule, f.bars, { completed: n, intraday: f.intraday, barSeconds: f.barSec, suppressDuplicates: false, cooldownBars: 0 });
      if (r.status !== "ok") return { v, reason: r.reason };
      const first = r.value.firstValidIndex;
      if (first === null) return { v };
      for (let i = first; i < n; i++) v[i] = 0;
      // Bars the signal could not decide (missing candle data, filters still warming up) stay unknown.
      for (const i of r.value.undecided ?? []) if (i < n) v[i] = NaN;
      for (const s of r.value.signals) if (s.status === "confirmed" && s.direction === l.direction) v[s.index] = 1;
      return { v };
    }
    case "pattern": return { v };
  }
}

/** Pattern condition: holds on the chart bar during which a matching detection became known (and was still valid). */
function patternSeries(l: Extract<Leaf, { kind: "pattern" }>, bars: readonly Bar[], barSec: number | null, p: PatternInput): number[] {
  const n = bars.length, v = new Array<number>(n).fill(NaN);
  const closeAt = (i: number) => (barSec ? bars[i].t + barSec : i + 1 < n ? bars[i + 1].t : null);
  const known: { at: number; invalidAt: number; undecided: boolean }[] = [];
  for (const d of p.detections) {
    if (d.typeId !== l.typeId || (l.direction !== "any" && d.direction !== l.direction)) continue;
    const tf = d.tfSec ?? barSec ?? 0;
    // A selected direction is known only once the breakout that set it has closed; "any direction" stays on the
    // detection bar, so a later breakout never moves an outcome already reported.
    let at = (l.direction === "any" ? d.time : Math.max(d.time, d.directionKnownAt ?? d.time)) + tf;
    if (l.confirmedOnly) { const c = confirmedSince(d); if (c === null) continue; at = Math.max(at, c + tf); }
    let invalidAt = Infinity, undecided = !!d.undecided;
    if (d.status === "invalidated" || d.status === "expired") {
      if (typeof d.statusTime === "number") invalidAt = d.statusTime + tf;
      // Expiry without a reported bar: it always follows the detection, so the detection event stands.
      // Invalidation without a reported bar: it may have come first, so the event's bar is unknown, not erased.
      else if (d.status === "invalidated") undecided = true;
    }
    if (invalidAt <= at) continue;
    known.push({ at, invalidAt, undecided });
  }
  const from = typeof p.from === "function" ? p.from(l.typeId) : p.from;
  const gap = p.unknownAt?.(l.typeId);
  for (let i = 0; i < n; i++) {
    const c = closeAt(i);
    if (c === null) continue;
    // The first window starts at the first bar's open, so a detection known before the loaded chart never lands on it.
    const prev = i > 0 ? closeAt(i - 1) ?? bars[i].t : bars[0].t;
    const here = known.filter((k) => k.at > prev && k.at <= c && k.invalidAt > c);
    // A detection known on the bar holds even before the current coverage (for example a retained engine
    // confirmation once the engine's lookback has moved on); coverage only keeps an absence of evidence unknown.
    if (here.some((k) => !k.undecided)) { v[i] = 1; continue; }
    v[i] = here.length || gap?.(i) || (from !== undefined && bars[i].t < from) ? NaN : 0;
  }
  return v;
}

function applyModifiers(base: number[], n: LeafNode): number[] {
  let v = base;
  if (n.consecutive > 1) {
    const k = n.consecutive;
    v = v.map((_, i) => {
      if (i - k + 1 < 0) return v.slice(0, i + 1).some((x) => x === 0) ? 0 : NaN;
      const w = base.slice(i - k + 1, i + 1);
      return w.some((x) => x === 0) ? 0 : w.every((x) => x === 1) ? 1 : NaN;
    });
  }
  if (n.within > 1) {
    const src = v, w = n.within;
    v = src.map((_, i) => {
      const win = src.slice(Math.max(0, i - w + 1), i + 1);
      return win.some((x) => x === 1) ? 1 : i - w + 1 < 0 || win.some((x) => !fin(x)) ? NaN : 0;
    });
  }
  return v;
}

// ---------------------------------------------------------------- groups

const childFamily = (c: CNode) => (c.type === "leaf" ? leafFamily(c.leaf) : `group:${c.id}`);
function groupValue(g: GroupNode, vals: number[]): number {
  const mand = g.children.map((c, k) => [c, vals[k]] as const).filter(([c]) => c.role === "mandatory");
  const opt = g.children.map((c, k) => [c, vals[k]] as const).filter(([c]) => c.role === "optional");
  let m = 1;
  if (mand.some(([, x]) => x === 0)) m = 0; else if (mand.some(([, x]) => !fin(x))) m = NaN;
  // A unit's weight `w` counts when it holds; `pw` is the most it could still count (it holds or is unknown).
  let units: { v: number; w: number; pw: number }[] = opt.map(([c, x]) => ({ v: x, w: c.weight, pw: x === 0 ? 0 : c.weight }));
  if (g.distinctFamilies && (g.op === "atLeast" || g.op === "weighted")) {
    // One family counts once: with the largest weight that holds, and could still count with the largest weight of any
    // member that holds or is unknown (a higher-weight member still warming up keeps the group unknown).
    const by = new Map<string, { c: CNode; x: number }[]>();
    for (const [c, x] of opt) { const f = childFamily(c); by.set(f, [...(by.get(f) ?? []), { c, x }]); }
    units = [...by.values()].map((xs) => {
      const yes = xs.filter((y) => y.x === 1), live = xs.filter((y) => y.x !== 0);
      const w = yes.length ? Math.max(...yes.map((y) => y.c.weight)) : 0, pw = live.length ? Math.max(...live.map((y) => y.c.weight)) : 0;
      return { v: yes.length ? 1 : live.length ? NaN : 0, w, pw };
    });
  }
  let o = 1;
  if (units.length) {
    const yes = units.filter((u) => u.v === 1), unk = units.filter((u) => !fin(u.v));
    switch (g.op) {
      case "all": o = units.some((u) => u.v === 0) ? 0 : unk.length ? NaN : 1; break;
      case "any": o = yes.length ? 1 : unk.length ? NaN : 0; break;
      case "atLeast": o = yes.length >= g.min ? 1 : yes.length + unk.length < g.min ? 0 : NaN; break;
      case "weighted": {
        const s = yes.reduce((a, u) => a + u.w, 0), pot = units.reduce((a, u) => a + u.pw, 0);
        o = s >= g.min ? 1 : pot < g.min ? 0 : NaN;
        break;
      }
    }
  }
  const r = m === 0 || o === 0 ? 0 : fin(m) && fin(o) ? 1 : NaN;
  return g.negate && fin(r) ? 1 - r : r;
}

// ---------------------------------------------------------------- run

/** Evaluates a validated consensus rule on the completed bars. */
export function evaluateConsensus(spec: ConsensusSpec, input: ConsensusInput): ConsensusRun {
  const n = Math.max(0, Math.min(input.bars.length, input.completed));
  const bars = input.bars.slice(0, n) as Bar[];
  const oi = input.oi && input.oi.length >= n ? input.oi.slice(0, n) as number[] : null;
  const intraday = input.data.intraday;
  const chart: Frame = { bars, src: seriesSource(toStrategyBars(bars)), oi, barSec: input.barSec, intraday };
  const frames = new Map<number, { frame: Frame; ends: number[] }>();
  const frameFor = (factor: number) => {
    let x = frames.get(factor);
    if (!x) {
      // Complete groups of `factor` chart bars only; group j is known from the close of its last chart bar.
      const r = resample(bars as unknown as OBar[], Math.max(0, n - 1), factor);
      const hb = r.bars.map((b) => ({ t: b.t, o: b.o, h: b.h, l: b.l, c: b.c, v: b.v ?? 0 }));
      const hoi = oi ? r.map.map((m) => oi[m.end]) : null;
      x = { frame: { bars: hb, src: seriesSource(toStrategyBars(hb)), oi: hoi, barSec: input.barSec ? input.barSec * factor : null, intraday }, ends: r.map.map((m) => m.end) };
      frames.set(factor, x);
    }
    return x;
  };
  const unavailable = new Map<string, string>();

  const leafValues = (node: LeafNode): number[] => {
    const why = n ? leafAvailability(node.leaf, input.data) : "No completed bars.";
    if (why) { unavailable.set(node.id, why); return new Array<number>(n).fill(NaN); }
    let base: number[];
    if (node.leaf.kind === "pattern") {
      if (!input.patterns) { unavailable.set(node.id, "Pattern detections are not loaded."); return new Array<number>(n).fill(NaN); }
      base = patternSeries(node.leaf, bars, input.barSec, input.patterns);
    } else if (node.htf > 1) {
      const { frame, ends } = frameFor(node.htf);
      const h = baseSeries(node.leaf, frame);
      if (h.reason) unavailable.set(node.id, h.reason);
      base = new Array<number>(n).fill(NaN);
      const ev = isEvent(node.leaf);
      for (let j = 0, i = 0; i < n; i++) {
        while (j + 1 < ends.length && ends[j + 1] <= i) j++;
        if (!ends.length || ends[j] > i) continue;
        base[i] = ev ? (ends[j] === i ? h.v[j] : fin(h.v[j]) ? 0 : NaN) : h.v[j];
      }
    } else {
      const r = baseSeries(node.leaf, chart);
      if (r.reason) unavailable.set(node.id, r.reason);
      base = r.v;
    }
    const v = applyModifiers(base, node);
    return node.negate ? v.map((x) => (fin(x) ? 1 - x : x)) : v;
  };

  const values: ConsensusRun["values"] = {};
  const evalNode = (node: CNode, out: Map<string, number[]>): number[] => {
    if (node.type === "leaf") { const v = leafValues(node); out.set(node.id, v); return v; }
    const kids = node.children.map((c) => evalNode(c, out));
    const v = new Array<number>(n);
    for (let i = 0; i < n; i++) v[i] = groupValue(node, kids.map((k) => k[i]));
    out.set(node.id, v);
    return v;
  };
  const root: Partial<Record<Outcome, number[]>> = {};
  for (const o of OUTCOMES) {
    const r = spec.rules[o];
    if (!r) continue;
    const m = new Map<string, number[]>();
    root[o] = evalNode(r, m);
    values[o] = m;
  }

  const on = (o: Outcome, i: number) => root[o]?.[i] === 1;
  const states: BarState[] = new Array(n);
  const present = OUTCOMES.filter((o) => root[o]);
  for (let i = 0; i < n; i++) {
    if (on("noTrade", i)) { states[i] = "noTrade"; continue; }
    if ((on("buy", i) && on("sell", i)) || (on("longEntry", i) && on("shortEntry", i))) { states[i] = "conflict"; continue; }
    const hit = (["buy", "sell", "longEntry", "shortEntry", "longExit", "shortExit"] as const).find((o) => on(o, i));
    states[i] = hit ?? (present.some((o) => !fin(root[o]![i])) ? "insufficient" : "wait");
  }

  // Outcome events: the rule has held for `confirmBars` consecutive bars, inside the session, outside the cooldown.
  const sess = spec.session && intraday ? spec.session : null;
  const toMin = (s: string) => Number(s.slice(0, 2)) * 60 + Number(s.slice(3));
  const inSession = (i: number) => !sess || (istMinutes(bars[i].t) >= toMin(sess.from) && istMinutes(bars[i].t) < toMin(sess.to));
  // A run that reaches `confirmBars` while reporting is blocked (outside the session, in the cooldown, under NO TRADE)
  // stays pending and is reported once, on its first eligible bar; an uninterrupted run is never reported twice.
  const run: Partial<Record<Outcome, number>> = {}, last: Partial<Record<Outcome, number>> = {};
  const reported: Partial<Record<Outcome, boolean>> = {}, withheld: Partial<Record<Outcome, boolean>> = {};
  const events: ConsensusEvent[] = [];
  let suppressed = 0;
  const WITHHELD = new Set<Outcome>(["buy", "sell", "longEntry", "shortEntry"]);
  for (let i = 0; i < n; i++) {
    const fired: Outcome[] = [];
    for (const o of present) {
      if (o === "noTrade") continue;
      run[o] = on(o, i) ? (run[o] ?? 0) + 1 : 0;
      if (!run[o]) { if (withheld[o] && !reported[o]) suppressed++; reported[o] = false; withheld[o] = false; continue; }
      if (reported[o] || run[o]! < spec.confirmBars || !inSession(i) || i - (last[o] ?? -Infinity) <= spec.cooldownBars) continue;
      if (WITHHELD.has(o) && on("noTrade", i)) { withheld[o] = true; continue; }
      fired.push(o);
    }
    if (!fired.length) continue;
    const confirmedAt = input.barSec ? bars[i].t + input.barSec : i + 1 < input.bars.length ? input.bars[i + 1].t : null;
    const base = { index: i, time: bars[i].t, confirmedAt, referencePrice: bars[i].c };
    const used = new Set<Outcome>();
    for (const o of fired) {
      if (used.has(o)) continue;
      const opp = o === "buy" || o === "sell" || o === "longEntry" || o === "shortEntry" ? OPPOSITE[o]! : null;
      // Opposing rules holding on the same bar are reported as one conflict, never as two directional outcomes.
      if (opp && on(opp, i)) {
        // The conflict consumes both runs (the opposite one holds on this bar too, even if not yet confirmed), so one
        // continuous overlap is reported once.
        used.add(o); used.add(opp); last[o] = i; reported[o] = true; last[opp] = i; reported[opp] = true;
        events.push({ outcome: "conflict", rules: [o, opp], ...base });
        continue;
      }
      used.add(o); last[o] = i; reported[o] = true;
      events.push({ outcome: o, rules: [o], ...base });
    }
  }
  // Runs withheld by NO TRADE that ended (or reach the last bar) without being reported.
  for (const o of present) if (withheld[o] && !reported[o]) suppressed++;
  return { spec, version: `${spec.id} rev ${spec.revision} · consensus engine v${CONSENSUS_ENGINE_VERSION}`, completed: n, states, events, values, unavailable, suppressed };
}

// ---------------------------------------------------------------- consensus information (C.04)

export type LeafStatus = { id: string; text: string; family: string; mandatory: boolean; value: "met" | "failed" | "missing"; reason?: string };
export type OutcomeBreakdown = {
  outcome: Outcome;
  total: number;
  met: LeafStatus[];
  failed: LeafStatus[];
  missing: LeafStatus[];
  /** Mandatory conditions (leaves or groups) that did not hold. */
  mandatoryFailed: string[];
  /** Families of the conditions that held, with the conditions in each. Families with two or more are correlated. */
  families: { family: string; label: string; conditions: string[] }[];
};

function nodeText(n: CNode): string {
  return n.type === "leaf" ? describeNode(n) : `${n.negate ? "NOT " : ""}group (${n.op === "atLeast" ? `at least ${n.min}` : n.op === "weighted" ? `weight ≥ ${n.min}` : n.op === "all" ? "all" : "any"})`;
}

/** Which conditions of an outcome rule held on bar i. */
export function breakdown(run: ConsensusRun, outcome: Outcome, i: number): OutcomeBreakdown | null {
  const rule = run.spec.rules[outcome], vals = run.values[outcome];
  if (!rule || !vals) return null;
  const out: OutcomeBreakdown = { outcome, total: 0, met: [], failed: [], missing: [], mandatoryFailed: [], families: [] };
  const walk = (n: CNode) => {
    const x = vals.get(n.id)?.[i] ?? NaN;
    if (n.role === "mandatory" && n !== rule && x === 0) out.mandatoryFailed.push(nodeText(n));
    if (n.type === "group") { n.children.forEach((c) => walk(c)); return; }
    out.total++;
    const s: LeafStatus = { id: n.id, text: describeNode(n), family: leafFamily(n.leaf), mandatory: n.role === "mandatory", value: x === 1 ? "met" : x === 0 ? "failed" : "missing", reason: run.unavailable.get(n.id) };
    (s.value === "met" ? out.met : s.value === "failed" ? out.failed : out.missing).push(s);
  };
  walk(rule);
  const fam = new Map<string, string[]>();
  for (const m of out.met) fam.set(m.family, [...(fam.get(m.family) ?? []), m.text]);
  out.families = [...fam.entries()].map(([family, conditions]) => ({ family, label: FAMILY_LABEL(family), conditions }));
  return out;
}

/** Plain wording for agreement. Never a probability. */
export function agreementText(b: OutcomeBreakdown): string {
  const corr = b.families.filter((f) => f.conditions.length > 1);
  return `${b.met.length} of ${b.total} conditions met, from ${b.families.length} independent famil${b.families.length === 1 ? "y" : "ies"}`
    + (corr.length ? `; ${corr.map((f) => `${f.conditions.length} ${f.label} conditions share one family`).join(", ")} and are not independent evidence` : "")
    + ". This is a count of conditions, not a probability of profit.";
}

/** Supporting and conflicting evidence for an event: the event rule's conditions, and the opposite rule's that held. */
export function eventEvidence(run: ConsensusRun, e: ConsensusEvent): { main: OutcomeBreakdown[]; opposite: OutcomeBreakdown | null } {
  const main = e.rules.map((o) => breakdown(run, o, e.index)).filter((x): x is OutcomeBreakdown => !!x);
  const opp = e.outcome === "conflict" ? null : OPPOSITE[e.outcome];
  return { main, opposite: opp ? breakdown(run, opp, e.index) : null };
}
