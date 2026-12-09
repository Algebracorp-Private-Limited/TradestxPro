/**
 * Declarative pattern/strategy rule contract (B.03.10). Rules are typed JSON trees evaluated by a fixed
 * interpreter: no eval, no Function, no user or AI code. Evaluation at bar t reads only bars ≤ t.
 */
import type { DataCapability } from "./market-data.ts";
import { unavailable, type Result, ok } from "./provenance.ts";

export type Field = "open" | "high" | "low" | "close" | "volume" | "oi" | "poc" | "delta" | "tradeCount" | "bidVolume" | "askVolume" | "basis" | "iv" | "gamma" | "liquidity" | "regime";
export const FIELD_NEEDS: Record<Field, DataCapability> = {
  open: "ohlcv", high: "ohlcv", low: "ohlcv", close: "ohlcv", volume: "volume", oi: "oi", poc: "trades", delta: "classified-trades", tradeCount: "trades",
  bidVolume: "classified-trades", askVolume: "classified-trades", basis: "basis", iv: "iv", gamma: "greeks", liquidity: "depth", regime: "ohlcv",
};

export type Operand =
  | { kind: "const"; value: number }
  | { kind: "field"; field: Field; offset?: number }
  | { kind: "indicator"; id: string; output?: string; params?: Record<string, number>; offset?: number };
export type Comparison = { op: "gt" | "gte" | "lt" | "lte" | "eq" | "crossesAbove" | "crossesBelow"; left: Operand; right: Operand };
export type Condition = Comparison | { op: "and" | "or"; args: Condition[] } | { op: "not"; arg: Condition };

export type RuleKind = "entry" | "exit" | "stop" | "target" | "pattern" | "risk";
export type Rule = { id: string; kind: RuleKind; side?: "long" | "short"; when: Condition; version: 1 };

const MAX_NODES = 64, MAX_DEPTH = 8, MAX_OFFSET = 500;
const OPS = new Set(["gt", "gte", "lt", "lte", "eq", "crossesAbove", "crossesBelow"]);
const isCmp = (c: Condition): c is Comparison => OPS.has(c.op);

export function validateRule(r: unknown): string[] {
  const e: string[] = [];
  const o = r as Rule;
  if (!o || typeof o !== "object") return ["rule must be an object"];
  if (typeof o.id !== "string" || !/^[a-z0-9_-]{1,64}$/i.test(o.id)) e.push("id invalid");
  if (!["entry", "exit", "stop", "target", "pattern", "risk"].includes(o.kind)) e.push("kind invalid");
  if (o.version !== 1) e.push("version must be 1");
  let nodes = 0;
  const operand = (x: Operand) => {
    if (!x || typeof x !== "object") return e.push("operand invalid");
    if (x.kind === "const") { if (!Number.isFinite(x.value)) e.push("const must be finite"); }
    else if (x.kind === "field") { if (!(x.field in FIELD_NEEDS)) e.push(`unknown field ${String(x.field)}`); }
    else if (x.kind === "indicator") { if (typeof x.id !== "string" || !/^[a-z0-9_]{1,32}$/.test(x.id)) e.push("indicator id invalid"); }
    else e.push("operand kind invalid");
    const off = (x as { offset?: number }).offset;
    if (off !== undefined && (!Number.isInteger(off) || off < 0 || off > MAX_OFFSET)) e.push("offset must be an integer in [0, 500] (past bars only)");
  };
  const walk = (c: Condition, d: number) => {
    if (++nodes > MAX_NODES) return e.push("rule too large");
    if (d > MAX_DEPTH) return e.push("rule too deep");
    if (!c || typeof c !== "object") return e.push("condition invalid");
    if (c.op === "and" || c.op === "or") { if (!Array.isArray(c.args) || !c.args.length) e.push(`${c.op} needs arguments`); else c.args.forEach((a) => walk(a, d + 1)); }
    else if (c.op === "not") walk(c.arg, d + 1);
    else if (isCmp(c)) { operand(c.left); operand(c.right); }
    else e.push(`unknown operator ${String((c as { op: unknown }).op)}`);
  };
  walk(o.when, 0);
  return e;
}

/** Data capabilities a rule needs. */
export function ruleNeeds(c: Condition, out = new Set<DataCapability>()): Set<DataCapability> {
  if (c.op === "and" || c.op === "or") c.args.forEach((a) => ruleNeeds(a, out));
  else if (c.op === "not") ruleNeeds(c.arg, out);
  else if (isCmp(c)) for (const x of [c.left, c.right]) if (x.kind === "field") out.add(FIELD_NEEDS[x.field]); else if (x.kind === "indicator") out.add("ohlcv");
  return out;
}

export type SeriesSource = { field(f: Field): readonly number[] | null; indicator(id: string, output: string | undefined, params: Record<string, number> | undefined): readonly number[] | null };

/** Evaluates a rule at bar t using only data at indexes ≤ t. Missing data → unavailable (never false/true by default). */
export function evaluate(rule: Rule, src: SeriesSource, t: number, have: ReadonlySet<DataCapability>): Result<boolean> {
  const need = [...ruleNeeds(rule.when)].filter((c) => !have.has(c));
  if (need.length) return unavailable(need, "data", `Rule ${rule.id} needs ${need.join(", ")}`);
  const val = (x: Operand, back = 0): number => {
    if (x.kind === "const") return x.value;
    const i = t - (x.offset ?? 0) - back;
    if (i < 0) return NaN;
    const s = x.kind === "field" ? src.field(x.field) : src.indicator(x.id, x.output, x.params);
    return s && i < s.length ? s[i] : NaN;
  };
  let missing = false;
  const run = (c: Condition): boolean => {
    if (c.op === "and") return c.args.every(run);
    if (c.op === "or") return c.args.some(run);
    if (c.op === "not") return !run(c.arg);
    if (!isCmp(c)) return false;
    const a = val(c.left), b = val(c.right);
    if (!Number.isFinite(a) || !Number.isFinite(b)) { missing = true; return false; }
    switch (c.op) {
      case "gt": return a > b;
      case "gte": return a >= b;
      case "lt": return a < b;
      case "lte": return a <= b;
      case "eq": return a === b;
      case "crossesAbove":
      case "crossesBelow": {
        const a0 = val(c.left, 1), b0 = val(c.right, 1);
        if (!Number.isFinite(a0) || !Number.isFinite(b0)) { missing = true; return false; }
        return c.op === "crossesAbove" ? a0 <= b0 && a > b : a0 >= b0 && a < b;
      }
    }
  };
  const r = run(rule.when);
  return missing ? unavailable(["warm-up or missing values"], "data", "Not enough history at this bar") : ok(r);
}
