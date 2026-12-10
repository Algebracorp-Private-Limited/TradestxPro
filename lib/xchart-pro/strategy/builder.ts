/**
 * No-code strategy builder model (B.21). The builder edits a `StrategySpec` — the same typed JSON the strategy engine
 * already runs — through pure, immutable helpers. Nothing here evaluates code: a user strategy is data, checked by a
 * strict shape check (every object may hold only the keys the contract defines, at every depth) and then by
 * `resolveStrategy`, and it runs on the fixed rule evaluator and engine like the library strategies.
 *
 * User strategies:
 * - ids start with `u-`, so they can never shadow a library strategy;
 * - are always in the "User-defined" category and are not counted as library strategies;
 * - are capped in size (MAX_SPEC_BYTES) and number (MAX_USER_STRATEGIES).
 */
import type { Field } from "../contracts/rules.ts";
import { STRATEGY_INDICATORS } from "./indicators.ts";
import { resolveStrategy, type IndicatorRef, type Num, type ParamDef, type StrategySpec, type TCondition, type TOperand } from "./spec.ts";

export const USER_PREFIX = "u-";
export const USER_CATEGORY = "User-defined" as const;
export const MAX_USER_STRATEGIES = 50;
export const MAX_SPEC_BYTES = 32_000;
const MAX_DESCRIPTION = 500, MAX_ORIGIN = 200, MAX_LABEL = 40;

/** Price fields the builder offers. Other contract fields (OI, order flow, Greeks…) need data the chart does not have. */
export const BUILDER_FIELDS: { field: Field; label: string }[] = [
  { field: "open", label: "Open" }, { field: "high", label: "High" }, { field: "low", label: "Low" }, { field: "close", label: "Close" }, { field: "volume", label: "Volume" },
];
export const COMPARISONS = [
  { op: "gt", label: "is above" }, { op: "gte", label: "is at or above" }, { op: "lt", label: "is below" }, { op: "lte", label: "is at or below" },
  { op: "eq", label: "equals" }, { op: "crossesAbove", label: "crosses above" }, { op: "crossesBelow", label: "crosses below" },
] as const;
export type CompOp = (typeof COMPARISONS)[number]["op"];
export const RULE_SLOTS = [
  { key: "entryLong", label: "Enter long when", side: "long" }, { key: "exitLong", label: "Exit long when", side: "long" },
  { key: "entryShort", label: "Enter short when", side: "short" }, { key: "exitShort", label: "Exit short when", side: "short" },
] as const;
export type RuleSlot = (typeof RULE_SLOTS)[number]["key"];

// ---------------------------------------------------------------- constructors

export const constOperand = (value: Num = 0): TOperand => ({ kind: "const", value });
export const fieldOperand = (field: Field = "close"): TOperand => ({ kind: "field", field });
export function indicatorOperand(id: string): TOperand {
  const def = STRATEGY_INDICATORS[id];
  return { kind: "indicator", id, output: def?.outputs[0] ?? "value", params: Object.fromEntries((def?.params ?? []).map((p) => [p.key, p.default])) };
}
export const comparison = (op: CompOp = "gt", left: TOperand = fieldOperand("close"), right: TOperand = indicatorOperand("sma")): TCondition => ({ op, left, right });
export const group = (op: "and" | "or" = "and", args: TCondition[] = [comparison()]): TCondition => ({ op, args });

function uniqueId(base: string, taken: ReadonlySet<string>): string {
  const slug = (USER_PREFIX + base.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "")).replace(/^u-u-/, "u-").slice(0, 44).replace(/-+$/, "") || "u-strategy";
  if (!taken.has(slug)) return slug;
  for (let n = 2; ; n++) if (!taken.has(`${slug}-${n}`)) return `${slug}-${n}`;
}

/** A new strategy: long-only EMA 9/21 cross with a 2% stop, as a starting point to edit. */
export function blankStrategy(taken: ReadonlySet<string> = new Set()): StrategySpec {
  const ema = (n: number): TOperand => ({ kind: "indicator", id: "ema", output: "value", params: { length: n } });
  return {
    id: uniqueId("my-strategy", taken), name: "My strategy", version: 1, category: USER_CATEGORY, direction: "long",
    description: "", params: [], origin: "user-defined (no-code builder)",
    entryLong: group("and", [comparison("crossesAbove", ema(9), ema(21))]),
    exitLong: group("and", [comparison("crossesBelow", ema(9), ema(21))]),
    stop: { kind: "percent", value: 2 },
  };
}

/** An editable copy of a library strategy, under a user id and the User-defined category. */
export function copyStrategy(spec: StrategySpec, taken: ReadonlySet<string> = new Set()): StrategySpec {
  const c = structuredClone(spec);
  const from = spec.id.startsWith(USER_PREFIX) ? spec.origin : `copied from library strategy ${spec.id}`;
  return { ...c, id: uniqueId(`${spec.id.replace(/^u-/, "")}-copy`, taken), name: `${spec.name} (copy)`.slice(0, 80), category: USER_CATEGORY, origin: `user-defined, ${from}`.slice(0, MAX_ORIGIN) };
}

// ---------------------------------------------------------------- tree editing (paths index into and/or args; `not` has one child, index 0)

export type Path = readonly number[];
const children = (c: TCondition): TCondition[] | null => (c.op === "and" || c.op === "or" ? c.args : c.op === "not" ? [c.arg] : null);
function withChildren(c: TCondition, kids: TCondition[]): TCondition {
  if (c.op === "and" || c.op === "or") return { op: c.op, args: kids };
  if (c.op === "not") return { op: "not", arg: kids[0] };
  return c;
}
export function getAt(c: TCondition, path: Path): TCondition | undefined {
  let n: TCondition | undefined = c;
  for (const i of path) n = n ? children(n)?.[i] : undefined;
  return n;
}
export function replaceAt(c: TCondition, path: Path, node: TCondition): TCondition {
  if (!path.length) return node;
  const kids = children(c);
  if (!kids || path[0] >= kids.length) return c;
  return withChildren(c, kids.map((k, i) => (i === path[0] ? replaceAt(k, path.slice(1), node) : k)));
}
/** Removes the node at `path`. A `not` whose argument is removed goes too; the root cannot be removed. */
export function removeAt(c: TCondition, path: Path): TCondition {
  if (!path.length) return c;
  const parentPath = path.slice(0, -1), parent = getAt(c, parentPath);
  if (!parent) return c;
  if (parent.op === "not") return parentPath.length ? removeAt(c, parentPath) : c;
  const kids = children(parent);
  if (!kids) return c;
  return replaceAt(c, parentPath, withChildren(parent, kids.filter((_, i) => i !== path[path.length - 1])));
}
export function appendAt(c: TCondition, path: Path, node: TCondition): TCondition {
  const g = getAt(c, path);
  if (!g || (g.op !== "and" && g.op !== "or")) return c;
  return replaceAt(c, path, { op: g.op, args: [...g.args, node] });
}
/** Wraps the node in `not`, or unwraps it if it already is one. */
export function toggleNot(c: TCondition, path: Path): TCondition {
  const n = getAt(c, path);
  if (!n) return c;
  return replaceAt(c, path, n.op === "not" ? n.arg : { op: "not", arg: n });
}
export function countNodes(c: TCondition): number {
  const kids = children(c);
  return 1 + (kids ? kids.reduce((s, k) => s + countNodes(k), 0) : 0);
}
export function depthOf(c: TCondition): number {
  const kids = children(c);
  return kids && kids.length ? 1 + Math.max(...kids.map(depthOf)) : 0;
}

// ---------------------------------------------------------------- plain-language description

const fmtNum = (n: Num | undefined) => (typeof n === "number" ? String(n) : n && typeof n === "object" ? `{${n.param}}` : "?");
export function describeOperand(o: TOperand): string {
  const ago = (off?: number) => (off ? ` ${off} bar${off === 1 ? "" : "s"} ago` : "");
  if (o.kind === "const") return fmtNum(o.value);
  if (o.kind === "field") return `${BUILDER_FIELDS.find((f) => f.field === o.field)?.label ?? o.field}${ago(o.offset)}`;
  const def = STRATEGY_INDICATORS[o.id];
  const ps = Object.entries(o.params ?? {}).map(([, v]) => fmtNum(v)).join(", ");
  const out = def && def.outputs.length > 1 ? ` ${o.output ?? def.outputs[0]}` : "";
  return `${o.id.toUpperCase()}${ps ? `(${ps})` : ""}${out}${ago(o.offset)}`;
}
export function describeCondition(c: TCondition): string {
  if (c.op === "and" || c.op === "or") return c.args.length === 1 ? describeCondition(c.args[0]) : `(${c.args.map(describeCondition).join(c.op === "and" ? " and " : " or ")})`;
  if (c.op === "not") return `not ${describeCondition(c.arg)}`;
  if (!("left" in c)) return "?";
  return `${describeOperand(c.left)} ${COMPARISONS.find((x) => x.op === c.op)?.label ?? c.op} ${describeOperand(c.right)}`;
}

// ---------------------------------------------------------------- strict shape check

type Obj = Record<string, unknown>;
const isObj = (x: unknown): x is Obj => typeof x === "object" && x !== null && !Array.isArray(x);
function keys(x: Obj, allowed: readonly string[], where: string, e: string[]) {
  for (const k of Object.keys(x)) if (!allowed.includes(k)) e.push(`${where}: unknown field ${k} (strategies are declarative; code is not accepted)`);
}
function numShape(x: unknown, where: string, e: string[]) {
  if (typeof x === "number") return;
  if (isObj(x)) { keys(x, ["param"], where, e); if (typeof x.param === "string") return; }
  e.push(`${where}: must be a number or a parameter reference`);
}
function paramsShape(x: unknown, where: string, e: string[]) {
  if (x === undefined) return;
  if (!isObj(x)) return void e.push(`${where}: params must be an object`);
  for (const [k, v] of Object.entries(x)) numShape(v, `${where}.${k}`, e);
}
function operandShape(x: unknown, where: string, e: string[]) {
  if (!isObj(x)) return void e.push(`${where}: operand must be an object`);
  if (x.kind === "const") { keys(x, ["kind", "value"], where, e); numShape(x.value, `${where}.value`, e); }
  else if (x.kind === "field") keys(x, ["kind", "field", "offset"], where, e);
  else if (x.kind === "indicator") { keys(x, ["kind", "id", "output", "params", "offset"], where, e); paramsShape(x.params, `${where}.params`, e); }
  else e.push(`${where}: operand kind invalid`);
}
function conditionShape(x: unknown, where: string, e: string[], depth = 0) {
  if (depth > 16) return void e.push(`${where}: too deep`);
  if (!isObj(x)) return void e.push(`${where}: condition must be an object`);
  if (x.op === "and" || x.op === "or") {
    keys(x, ["op", "args"], where, e);
    if (!Array.isArray(x.args)) e.push(`${where}: args must be an array`);
    else x.args.forEach((a, i) => conditionShape(a, `${where}.args[${i}]`, e, depth + 1));
  } else if (x.op === "not") { keys(x, ["op", "arg"], where, e); conditionShape(x.arg, `${where}.arg`, e, depth + 1); }
  else { keys(x, ["op", "left", "right"], where, e); operandShape(x.left, `${where}.left`, e); operandShape(x.right, `${where}.right`, e); }
}
function refShape(x: unknown, where: string, e: string[]) {
  if (x === undefined) return;
  if (!isObj(x)) return void e.push(`${where}: must be an object`);
  keys(x, ["id", "output", "params"], where, e);
  paramsShape(x.params, `${where}.params`, e);
}

/** Every object in the spec may only hold the keys the contract defines; strings are bounded. */
export function strictShape(x: unknown): string[] {
  const e: string[] = [];
  if (!isObj(x)) return ["strategy must be a JSON object"];
  if (typeof x.description === "string" && x.description.length > MAX_DESCRIPTION) e.push(`description must be at most ${MAX_DESCRIPTION} characters`);
  if (typeof x.origin !== "string" || x.origin.length > MAX_ORIGIN) e.push(`origin must be a string of at most ${MAX_ORIGIN} characters`);
  if (Array.isArray(x.params)) x.params.forEach((p, i) => {
    if (!isObj(p)) return void e.push(`params[${i}]: must be an object`);
    keys(p, ["key", "label", "default", "min", "max", "integer"], `params[${i}]`, e);
    if (typeof p.label !== "string" || !p.label.trim() || p.label.length > MAX_LABEL) e.push(`params[${i}]: label must be 1–${MAX_LABEL} characters`);
    if (typeof p.integer !== "boolean") e.push(`params[${i}]: integer must be true or false`);
  });
  for (const k of ["entryLong", "entryShort", "exitLong", "exitShort"]) if (x[k] !== undefined) conditionShape(x[k], k, e);
  if (x.stop !== undefined) {
    const s = x.stop;
    if (!isObj(s)) e.push("stop: must be an object");
    else if (s.kind === "percent") { keys(s, ["kind", "value"], "stop", e); numShape(s.value, "stop.value", e); }
    else if (s.kind === "atr") { keys(s, ["kind", "mult", "length"], "stop", e); numShape(s.mult, "stop.mult", e); numShape(s.length, "stop.length", e); }
    else if (s.kind === "level") { keys(s, ["kind", "long", "short"], "stop", e); refShape(s.long, "stop.long", e); refShape(s.short, "stop.short", e); }
    else e.push("stop: kind invalid");
  }
  if (x.target !== undefined) {
    if (!isObj(x.target)) e.push("target: must be an object");
    else { keys(x.target, ["kind", "value"], "target", e); numShape(x.target.value, "target.value", e); }
  }
  if (x.trail !== undefined) {
    if (!isObj(x.trail)) e.push("trail: must be an object");
    else { keys(x.trail, ["long", "short"], "trail", e); refShape(x.trail.long, "trail.long", e); refShape(x.trail.short, "trail.short", e); }
  }
  if (x.timeExitBars !== undefined) numShape(x.timeExitBars, "timeExitBars", e);
  if (x.squareOff !== undefined && typeof x.squareOff !== "string") e.push("squareOff must be HH:MM");
  if (x.intradayOnly !== undefined && typeof x.intradayOnly !== "boolean") e.push("intradayOnly must be true or false");
  if (x.description !== undefined && typeof x.description !== "string") e.push("description must be a string");
  return e;
}

/** Declared parameters that nothing refers to (a warning, not an error). */
export function unusedParams(spec: StrategySpec): string[] {
  const used = new Set<string>();
  const walk = (x: unknown) => {
    if (Array.isArray(x)) x.forEach(walk);
    else if (isObj(x)) { if (typeof x.param === "string" && Object.keys(x).length === 1) used.add(x.param); else Object.values(x).forEach(walk); }
  };
  const { params, ...rest } = spec;
  walk(rest);
  return (params ?? []).map((p) => p.key).filter((k) => !used.has(k));
}

export type UserCheck = { ok: true; spec: StrategySpec; warnings: string[] } | { ok: false; errors: string[] };

/**
 * Validates a user strategy for saving, running or export: size, strict shape, the user id prefix and category, then
 * the full `resolveStrategy` check with default parameters. The returned spec is a fresh JSON copy.
 */
export function checkUserStrategy(x: unknown): UserCheck {
  let text: string;
  try { text = JSON.stringify(x); } catch { return { ok: false, errors: ["strategy is not serialisable JSON"] }; }
  if (text === undefined) return { ok: false, errors: ["strategy must be a JSON object"] };
  if (text.length > MAX_SPEC_BYTES) return { ok: false, errors: [`strategy is larger than ${MAX_SPEC_BYTES} bytes`] };
  const e = strictShape(x);
  if (e.length) return { ok: false, errors: e };
  const spec = JSON.parse(text) as StrategySpec;
  if (typeof spec.id !== "string" || !spec.id.startsWith(USER_PREFIX)) e.push(`id must start with "${USER_PREFIX}" (user strategies never replace library strategies)`);
  if (spec.category !== USER_CATEGORY) e.push(`category must be "${USER_CATEGORY}"`);
  const r = resolveStrategy(spec);
  if (!r.ok) e.push(...r.errors);
  if (e.length) return { ok: false, errors: e };
  const unused = unusedParams(spec);
  return { ok: true, spec, warnings: unused.length ? [`parameter(s) not used by any rule: ${unused.join(", ")}`] : [] };
}

/** Parses an imported JSON file. Imported strategies are re-homed under a user id and the User-defined category. */
export function importStrategyJson(text: string, taken: ReadonlySet<string> = new Set()): UserCheck {
  if (text.length > MAX_SPEC_BYTES) return { ok: false, errors: [`file is larger than ${MAX_SPEC_BYTES} bytes`] };
  let x: unknown;
  try { x = JSON.parse(text); } catch { return { ok: false, errors: ["not valid JSON"] }; }
  if (!isObj(x)) return { ok: false, errors: ["strategy must be a JSON object"] };
  const id = typeof x.id === "string" ? x.id : "imported";
  const rehomed = { ...x, id: uniqueId(id.replace(/^u-/, ""), taken), category: USER_CATEGORY, origin: typeof x.origin === "string" && x.origin.startsWith("user-defined") ? x.origin : `user-defined, imported${typeof x.origin === "string" ? ` (${x.origin})` : ""}`.slice(0, MAX_ORIGIN) };
  return checkUserStrategy(rehomed);
}

export const exportStrategyJson = (spec: StrategySpec) => JSON.stringify(spec, null, 2);

// ---------------------------------------------------------------- parameters

export function newParam(spec: StrategySpec): ParamDef {
  const taken = new Set(spec.params.map((p) => p.key));
  let n = spec.params.length + 1;
  while (taken.has(`p${n}`)) n++;
  return { key: `p${n}`, label: `Parameter ${n}`, default: 14, min: 1, max: 200, integer: true };
}
/** Removing a parameter replaces every reference to it with its default value, so the rules stay valid. */
export function removeParam(spec: StrategySpec, key: string): StrategySpec {
  const def = spec.params.find((p) => p.key === key);
  if (!def) return spec;
  const sub = (x: unknown): unknown => {
    if (Array.isArray(x)) return x.map(sub);
    if (isObj(x)) return Object.keys(x).length === 1 && x.param === key ? def.default : Object.fromEntries(Object.entries(x).map(([k, v]) => [k, sub(v)]));
    return x;
  };
  const { params, ...rest } = spec;
  return { ...(sub(rest) as Omit<StrategySpec, "params">), params: params.filter((p) => p.key !== key) };
}

export type { IndicatorRef };
