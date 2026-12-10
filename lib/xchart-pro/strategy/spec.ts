/**
 * Declarative strategy specification (B.19). A strategy is a typed JSON object: entry/exit conditions in the B.03 rule
 * contract (`contracts/rules.ts`), with numbers that may refer to named parameters, plus stop, target, trailing-stop,
 * time-exit and square-off settings. There is no code field: specs are interpreted by the fixed rule evaluator and the
 * strategy engine, so user-supplied or AI-generated strategies cannot execute JavaScript, Python or scripts.
 */
import { validateRule, type Comparison, type Condition, type Field, type Operand, type Rule } from "../contracts/rules.ts";
import type { DataCapability } from "../contracts/market-data.ts";
import { STRATEGY_INDICATORS, indicatorParams } from "./indicators.ts";

/** A number, or a reference to one of the strategy's parameters. */
export type Num = number | { param: string };
export type TOperand =
  | { kind: "const"; value: Num }
  | { kind: "field"; field: Field; offset?: number }
  | { kind: "indicator"; id: string; output?: string; params?: Record<string, Num>; offset?: number };
export type TCondition =
  | { op: Comparison["op"]; left: TOperand; right: TOperand }
  | { op: "and" | "or"; args: TCondition[] }
  | { op: "not"; arg: TCondition };
export type IndicatorRef = { id: string; output?: string; params?: Record<string, Num> };

export type StopSpec =
  | { kind: "percent"; value: Num }
  | { kind: "atr"; mult: Num; length: Num }
  /** Stop at an indicator value read on the signal bar (e.g. the other side of an opening range). */
  | { kind: "level"; long?: IndicatorRef; short?: IndicatorRef };
export type TargetSpec = { kind: "percent"; value: Num } | { kind: "rMultiple"; value: Num };
/** Trailing stop: at each close the stop moves to the indicator value when that is tighter (never loosens). */
export type TrailSpec = { long?: IndicatorRef; short?: IndicatorRef };

export type ParamDef = { key: string; label: string; default: number; min: number; max: number; integer: boolean };

export const STRATEGY_CATEGORIES = [
  "Moving Average", "Trend Following", "Bollinger Bands", "MACD", "RSI and Momentum", "Supertrend", "Channels", "Keltner", "Donchian",
  "Breakout", "Mean Reversion", "Volatility", "Volume", "Open Interest", "Candlestick", "Chart Pattern", "Intraday", "Multi-timeframe",
  "Statistical", "Futures and Basis", "Options Technical", "Order Flow", "Liquidity", "Gamma Exposure", "Advanced Studies", "User-defined",
] as const;
export type StrategyCategory = (typeof STRATEGY_CATEGORIES)[number];

export type StrategySpec = {
  id: string;
  name: string;
  version: 1;
  category: StrategyCategory;
  description: string;
  /** Which sides the strategy trades. Entries for a side that is not allowed are ignored. */
  direction: "long" | "short" | "both";
  params: ParamDef[];
  entryLong?: TCondition;
  entryShort?: TCondition;
  exitLong?: TCondition;
  exitShort?: TCondition;
  stop?: StopSpec;
  target?: TargetSpec;
  trail?: TrailSpec;
  timeExitBars?: Num;
  /** Intraday only: no new entries from this IST time, and open positions close at the close of the first bar at or after it. */
  squareOff?: string;
  intradayOnly?: boolean;
  /** Provenance of the definition (e.g. ported from lib/algo-examples.ts, or user-defined). */
  origin: string;
};

export type ResolvedLevel = { id: string; output: string; params: Record<string, number> };
export type ResolvedStrategy = {
  spec: StrategySpec;
  params: Record<string, number>;
  rules: { entryLong?: Rule; entryShort?: Rule; exitLong?: Rule; exitShort?: Rule };
  stop?: { kind: "percent"; value: number } | { kind: "atr"; mult: number; length: number } | { kind: "level"; long?: ResolvedLevel; short?: ResolvedLevel };
  target?: { kind: "percent" | "rMultiple"; value: number };
  trail?: { long?: ResolvedLevel; short?: ResolvedLevel };
  timeExitBars?: number;
  squareOffMinutes?: number;
  needs: DataCapability[];
  intradayOnly: boolean;
};

const MAX_PARAMS = 12;
const ID = /^[a-z0-9-]{1,48}$/;
const KEY = /^[a-zA-Z][a-zA-Z0-9]{0,23}$/;
const RULE_KEYS = ["entryLong", "entryShort", "exitLong", "exitShort"] as const;
const SPEC_KEYS = new Set(["id", "name", "version", "category", "description", "direction", "params", ...RULE_KEYS, "stop", "target", "trail", "timeExitBars", "squareOff", "intradayOnly", "origin"]);

/** Parameter values: defaults merged with overrides, checked against the bounds. */
export function strategyParams(spec: StrategySpec, given: Record<string, number> = {}): Record<string, number> | string[] {
  const e: string[] = [], out: Record<string, number> = {};
  for (const k of Object.keys(given)) if (!spec.params.some((p) => p.key === k)) e.push(`unknown parameter ${k}`);
  for (const p of spec.params) {
    const v = given[p.key] ?? p.default;
    if (typeof v !== "number" || !Number.isFinite(v) || v < p.min || v > p.max || (p.integer && !Number.isInteger(v))) e.push(`${p.label} must be ${p.integer ? "an integer " : ""}between ${p.min} and ${p.max}`);
    else out[p.key] = v;
  }
  return e.length ? e : out;
}

function num(x: Num | undefined, p: Record<string, number>, e: string[], where: string): number {
  if (typeof x === "number") return x;
  if (x && typeof x === "object" && typeof x.param === "string" && x.param in p) return p[x.param];
  e.push(`${where}: unknown parameter reference ${JSON.stringify(x)}`);
  return NaN;
}

function level(ref: IndicatorRef | undefined, p: Record<string, number>, e: string[], where: string): ResolvedLevel | undefined {
  if (!ref) return undefined;
  const def = STRATEGY_INDICATORS[ref.id];
  if (!def) { e.push(`${where}: unknown indicator ${String(ref.id)}`); return undefined; }
  const output = ref.output ?? def.outputs[0];
  if (!def.outputs.includes(output)) e.push(`${where}: ${ref.id} has no output ${output}`);
  const raw = Object.fromEntries(Object.entries(ref.params ?? {}).map(([k, v]) => [k, num(v, p, e, where)]));
  const params = indicatorParams(ref.id, raw);
  if (typeof params === "string") { e.push(`${where}: ${params}`); return undefined; }
  return { id: ref.id, output, params };
}

function operand(o: TOperand, p: Record<string, number>, e: string[], where: string, needs: Set<DataCapability>, intraday: { v: boolean }): Operand {
  if (!o || typeof o !== "object") { e.push(`${where}: operand invalid`); return { kind: "const", value: NaN }; }
  if (o.kind === "const") return { kind: "const", value: num(o.value, p, e, where) };
  if (o.kind === "field") { needs.add(o.field === "volume" ? "volume" : "ohlcv"); return { kind: "field", field: o.field, ...(o.offset !== undefined ? { offset: o.offset } : {}) }; }
  if (o.kind === "indicator") {
    const r = level(o, p, e, where);
    if (!r) return { kind: "const", value: NaN };
    const def = STRATEGY_INDICATORS[r.id];
    def.needs.forEach((c) => needs.add(c));
    if (def.intradayOnly) intraday.v = true;
    return { kind: "indicator", id: r.id, output: r.output, params: r.params, ...(o.offset !== undefined ? { offset: o.offset } : {}) };
  }
  e.push(`${where}: operand kind invalid`);
  return { kind: "const", value: NaN };
}

function condition(c: TCondition, p: Record<string, number>, e: string[], where: string, needs: Set<DataCapability>, intraday: { v: boolean }): Condition {
  if (!c || typeof c !== "object") { e.push(`${where}: condition invalid`); return { op: "and", args: [] }; }
  if (c.op === "and" || c.op === "or") return { op: c.op, args: Array.isArray(c.args) ? c.args.map((a) => condition(a, p, e, where, needs, intraday)) : [] };
  if (c.op === "not") return { op: "not", arg: condition(c.arg, p, e, where, needs, intraday) };
  if (!("left" in c)) { e.push(`${where}: unknown operator ${String((c as { op: unknown }).op)}`); return { op: "and", args: [] }; }
  return { op: c.op, left: operand(c.left, p, e, where, needs, intraday), right: operand(c.right, p, e, where, needs, intraday) } as Condition;
}

/**
 * Validates a spec and resolves it for the given parameter values (defaults when omitted): parameter references are
 * substituted, every condition is checked by the B.03 rule validator, indicator ids, outputs and parameters are checked
 * against the resolver, and the data the strategy needs is collected. Returns the resolved strategy or the errors.
 */
export function resolveStrategy(spec: StrategySpec, given: Record<string, number> = {}): { ok: true; value: ResolvedStrategy } | { ok: false; errors: string[] } {
  const e: string[] = [];
  if (!spec || typeof spec !== "object") return { ok: false, errors: ["strategy must be an object"] };
  for (const k of Object.keys(spec)) if (!SPEC_KEYS.has(k)) e.push(`unknown field ${k} (strategies are declarative; code is not accepted)`);
  if (typeof spec.id !== "string" || !ID.test(spec.id)) e.push("id must be 1–48 lowercase letters, digits or hyphens");
  if (typeof spec.name !== "string" || !spec.name.trim() || spec.name.length > 80) e.push("name must be 1–80 characters");
  if (spec.version !== 1) e.push("version must be 1");
  if (!STRATEGY_CATEGORIES.includes(spec.category)) e.push("category invalid");
  if (!["long", "short", "both"].includes(spec.direction)) e.push("direction invalid");
  if (!Array.isArray(spec.params) || spec.params.length > MAX_PARAMS) e.push(`params must be an array of at most ${MAX_PARAMS}`);
  else {
    const seen = new Set<string>();
    for (const d of spec.params) {
      if (!d || typeof d.key !== "string" || !KEY.test(d.key) || seen.has(d.key)) e.push(`parameter key invalid or repeated: ${String(d?.key)}`);
      else seen.add(d.key);
      if (!(Number.isFinite(d?.min) && Number.isFinite(d?.max) && d.min <= d.default && d.default <= d.max)) e.push(`parameter ${String(d?.key)}: need min ≤ default ≤ max`);
    }
  }
  if (e.length) return { ok: false, errors: e };
  const pv = strategyParams(spec, given);
  if (Array.isArray(pv)) return { ok: false, errors: pv };
  const longOk = spec.direction !== "short", shortOk = spec.direction !== "long";
  if (!(longOk && spec.entryLong) && !(shortOk && spec.entryShort)) e.push("at least one entry rule for an allowed side is required");
  const needs = new Set<DataCapability>(["ohlcv"]), intraday = { v: Boolean(spec.intradayOnly) };
  const rules: ResolvedStrategy["rules"] = {};
  for (const k of RULE_KEYS) {
    const c = spec[k];
    if (!c) continue;
    const kind = k.startsWith("entry") ? "entry" : "exit", side = k.endsWith("Long") ? "long" : "short";
    const rule: Rule = { id: `${spec.id}-${k}`.slice(0, 64), kind, side, when: condition(c, pv, e, k, needs, intraday), version: 1 };
    for (const msg of validateRule(rule)) e.push(`${k}: ${msg}`);
    rules[k] = rule;
  }
  let stop: ResolvedStrategy["stop"];
  if (spec.stop) {
    const s = spec.stop;
    if (s.kind === "percent") { const v = num(s.value, pv, e, "stop"); if (!(v > 0 && v < 100)) e.push("stop percent must be in (0, 100)"); stop = { kind: "percent", value: v }; }
    else if (s.kind === "atr") {
      const mult = num(s.mult, pv, e, "stop"), length = num(s.length, pv, e, "stop");
      if (!(mult > 0 && mult <= 50) || !(Number.isInteger(length) && length >= 1 && length <= 500)) e.push("ATR stop needs mult in (0, 50] and an integer length in [1, 500]");
      stop = { kind: "atr", mult, length };
    } else if (s.kind === "level") {
      stop = { kind: "level", long: level(s.long, pv, e, "stop.long"), short: level(s.short, pv, e, "stop.short") };
      for (const r of [stop.long, stop.short]) if (r) STRATEGY_INDICATORS[r.id].needs.forEach((c) => needs.add(c));
    } else e.push("stop kind invalid");
  }
  let target: ResolvedStrategy["target"];
  if (spec.target) {
    if (spec.target.kind !== "percent" && spec.target.kind !== "rMultiple") e.push("target kind invalid");
    const v = num(spec.target.value, pv, e, "target");
    if (!(v > 0 && v <= 100)) e.push("target value must be in (0, 100]");
    if (spec.target.kind === "rMultiple" && !spec.stop) e.push("an R-multiple target needs a stop");
    target = { kind: spec.target.kind, value: v };
  }
  let trail: ResolvedStrategy["trail"];
  if (spec.trail) {
    trail = { long: level(spec.trail.long, pv, e, "trail.long"), short: level(spec.trail.short, pv, e, "trail.short") };
    for (const r of [trail.long, trail.short]) if (r) STRATEGY_INDICATORS[r.id].needs.forEach((c) => needs.add(c));
  }
  for (const r of [stop?.kind === "level" ? stop.long : undefined, stop?.kind === "level" ? stop.short : undefined, trail?.long, trail?.short]) if (r && STRATEGY_INDICATORS[r.id].intradayOnly) intraday.v = true;
  let timeExitBars: number | undefined;
  if (spec.timeExitBars !== undefined) { timeExitBars = num(spec.timeExitBars, pv, e, "timeExitBars"); if (!(Number.isInteger(timeExitBars) && timeExitBars >= 1 && timeExitBars <= 10000)) e.push("timeExitBars must be an integer in [1, 10000]"); }
  let squareOffMinutes: number | undefined;
  if (spec.squareOff !== undefined) {
    const m = /^(\d{2}):(\d{2})$/.exec(spec.squareOff);
    if (!m || +m[1] > 23 || +m[2] > 59) e.push("squareOff must be HH:MM (IST)");
    else squareOffMinutes = +m[1] * 60 + +m[2];
    intraday.v = true;
  }
  if (e.length) return { ok: false, errors: e };
  return { ok: true, value: { spec, params: pv, rules, stop, target, trail, timeExitBars, squareOffMinutes, needs: [...needs], intradayOnly: intraday.v } };
}
