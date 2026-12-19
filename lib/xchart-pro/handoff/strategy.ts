/**
 * Send to XStrategy Builder (S.06; corrective work for B.21/B.22).
 *
 * A consensus rule is translated into the builder's declarative StrategySpec when every part of it has an exact
 * builder equivalent: comparisons and rising/falling conditions on price fields and strategy indicators, in AND/OR/NOT
 * groups. Parts without an equivalent (indicator signal rules, pattern detections, percentage-change conditions,
 * consecutive/within/higher-timeframe modifiers, minimum-count and weighted groups, confirmation, cooldown, session)
 * are listed by name and nothing is translated approximately. Those sources go to XBacktest instead, which runs them
 * through the same strategy engine directly.
 *
 * The builder evaluates conditions as states: after an exit, a strategy enters again while its entry condition still
 * holds, whereas a consensus rule reports BUY when the rule starts holding. With crossing conditions the two agree.
 */
import type { CNode, COperand, ConsensusSpec, GroupNode, Leaf } from "../consensus/spec.ts";
import { USER_CATEGORY, USER_PREFIX, checkUserStrategy } from "../strategy/builder.ts";
import type { StrategySpec, TCondition, TOperand } from "../strategy/spec.ts";
import { DEFAULT_EXITS, type ExitSettings } from "./backtest.ts";

export type Translation = { ok: true; spec: StrategySpec; notes: string[] } | { ok: false; reasons: string[] };

function operand(o: COperand, why: string[], offset = 0): TOperand | null {
  if (o.kind === "const") return offset ? (why.push("a rising/falling condition on a constant"), null) : { kind: "const", value: o.value };
  if (o.kind === "field") {
    if (o.field === "oi") { why.push("open-interest fields (the builder has price and volume fields only)"); return null; }
    return { kind: "field", field: o.field, ...(offset ? { offset } : {}) };
  }
  return { kind: "indicator", id: o.id, output: o.output, params: { ...o.params }, ...(offset ? { offset } : {}) };
}

function leaf(l: Leaf, why: string[]): TCondition | null {
  if (l.kind === "compare") {
    const a = operand(l.left, why), b = operand(l.right, why);
    if (!a || !b) return null;
    const op = l.op === "above" ? "gt" : l.op === "below" ? "lt" : l.op;
    return { op, left: a, right: b };
  }
  if (l.kind === "trend") {
    const a = operand(l.operand, why), b = operand(l.operand, why, l.bars);
    return a && b ? { op: l.op === "rising" ? "gt" : "lt", left: a, right: b } : null;
  }
  if (l.kind === "change") { why.push("percentage-change conditions"); return null; }
  if (l.kind === "signal") { why.push(`indicator signal rule ${l.ruleId}`); return null; }
  why.push(`pattern detection ${l.typeId}`);
  return null;
}

function node(n: CNode, why: string[]): TCondition | null {
  let c: TCondition | null;
  if (n.type === "leaf") {
    if (n.consecutive > 1) why.push("“held for N consecutive bars” modifiers");
    if (n.within > 1) why.push("“within the last N bars” modifiers");
    if (n.htf > 1) why.push("higher-timeframe conditions");
    c = leaf(n.leaf, why);
  } else c = group(n, why);
  if (!c) return null;
  return n.negate ? { op: "not", arg: c } : c;
}

function group(g: GroupNode, why: string[]): TCondition | null {
  const k = g.children.length;
  let op: "and" | "or" | null = null;
  if (g.op === "all") op = "and";
  else if (g.op === "any") op = g.children.some((c) => c.role === "mandatory") ? null : "or";
  else if (g.op === "atLeast" && !g.distinctFamilies && !g.children.some((c) => c.role === "mandatory")) op = g.min <= 1 ? "or" : g.min === k ? "and" : null;
  if (!op) { why.push(g.op === "weighted" ? "weighted groups" : g.op === "any" ? "“any of” groups with mandatory members" : g.op === "atLeast" && g.min > k ? "minimum-count groups needing more matches than they have conditions (they never hold)" : "minimum-count groups"); return null; }
  const args = g.children.map((c) => node(c, why));
  if (args.some((a) => !a)) return null;
  return { op, args: args as TCondition[] };
}

const or = (a: TCondition | undefined, b: TCondition | undefined): TCondition | undefined => (a && b ? { op: "or", args: [a, b] } : a ?? b);

/** Builder strategy equivalent to a consensus rule, or the parts that have no exact equivalent. */
export function consensusToStrategy(spec: ConsensusSpec, taken: ReadonlySet<string> = new Set(), x: ExitSettings = DEFAULT_EXITS): Translation {
  const why: string[] = [];
  if (spec.confirmBars > 1) why.push("confirmation over several bars");
  if (spec.cooldownBars > 0) why.push("the cooldown after an outcome");
  if (spec.session) why.push("the reporting session window");
  const t: Partial<Record<keyof ConsensusSpec["rules"], TCondition>> = {};
  for (const [k, r] of Object.entries(spec.rules) as [keyof ConsensusSpec["rules"], GroupNode][]) {
    if (!r) continue;
    // Through node(), so NOT on the root group is kept.
    const c = node(r, why);
    if (c) t[k] = c;
  }
  if (!t.buy && !t.longEntry && !t.shortEntry && !why.length) why.push("a BUY or entry rule (exit rules alone cannot open a position)");
  const reasons = [...new Set(why)];
  if (reasons.length) return { ok: false, reasons: reasons.map((r) => `No exact builder equivalent for ${r}.`) };
  // The evaluator's bar guards, kept exactly: BUY/SELL and long/short entry are withheld when their opposite rule also
  // holds (a conflict) or NO TRADE holds; Long exit and Short exit are never withheld.
  const guard = (c: TCondition | undefined, opp: TCondition | undefined): TCondition | undefined => {
    if (!c) return undefined;
    const not = [opp, t.noTrade].filter((x): x is TCondition => !!x).map((x): TCondition => ({ op: "not", arg: x }));
    return not.length ? { op: "and", args: [c, ...not] } : c;
  };
  const entryLong = or(guard(t.buy, t.sell), guard(t.longEntry, t.shortEntry)), entryShort = guard(t.shortEntry, t.longEntry);
  const exitLong = or(guard(t.sell, t.buy), t.longExit), exitShort = t.shortExit;
  const base = `${USER_PREFIX}${spec.id}`.slice(0, 44).replace(/-+$/, "");
  let id = base;
  for (let i = 2; taken.has(id); i++) id = `${base}-${i}`;
  const out: StrategySpec = {
    id, name: `${spec.name} (from consensus)`.slice(0, 80), version: 1, category: USER_CATEGORY,
    description: `Translated from XSignal Consensus rule ${spec.id} revision ${spec.revision}.`.slice(0, 500),
    direction: entryShort ? (entryLong ? "both" : "short") : "long", params: [],
    ...(entryLong ? { entryLong } : {}), ...(exitLong ? { exitLong } : {}), ...(entryShort ? { entryShort } : {}), ...(exitShort ? { exitShort } : {}),
    ...(x.stop.kind !== "none" ? { stop: x.stop } : {}), ...(x.target.kind !== "none" ? { target: x.target } : {}), ...(x.timeExitBars ? { timeExitBars: x.timeExitBars } : {}),
    origin: `user-defined, from XSignal Consensus ${spec.id} rev ${spec.revision}`.slice(0, 200),
  };
  const chk = checkUserStrategy(out);
  if (!chk.ok) return { ok: false, reasons: chk.errors };
  const notes = ["The builder evaluates conditions as states: after an exit it enters again while the entry condition still holds; the consensus reports BUY only when the rule starts holding."];
  if (entryShort) notes.push("The consensus rule has a Short entry rule, so the strategy simulates shorts. Live execution stays disabled.");
  return { ok: true, spec: out, notes };
}
