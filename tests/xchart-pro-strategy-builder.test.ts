/**
 * B.21 no-code strategy builder.
 * - Builder output is the same declarative spec the engine runs: a blank strategy and copies of all library
 *   strategies validate, and a copy trades exactly like its original.
 * - Strict shape: unknown keys are refused at every depth (no code field can ride along), ids and category are
 *   enforced, size and rule limits hold, imports are re-homed under a user id.
 * - Tree edits, parameter removal and the plain-language description.
 * - Store on a scratch Postgres (migration 011): ownership isolation, validation, upsert, limit, delete.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { freshDb, makeUser, noDbReason } from "./helpers/test-db.ts";
import { MIGRATIONS } from "../lib/migrations/index.ts";
import {
  MAX_SPEC_BYTES, MAX_USER_STRATEGIES, appendAt, blankStrategy, checkUserStrategy, comparison, copyStrategy, countNodes, depthOf, describeCondition,
  exportStrategyJson, getAt, group, importStrategyJson, indicatorOperand, removeAt, removeParam, replaceAt, strictShape, toggleNot, unusedParams,
} from "../lib/xchart-pro/strategy/builder.ts";
import { STRATEGIES } from "../lib/xchart-pro/strategy/registry.ts";
import { resolveStrategy, type StrategySpec, type TCondition } from "../lib/xchart-pro/strategy/spec.ts";
import { runStrategy } from "../lib/xchart-pro/strategy/engine.ts";
import type { StrategyBars } from "../lib/xchart-pro/strategy/indicators.ts";
import { deleteUserStrategy, listUserStrategies, putUserStrategy, userStrategiesAvailable } from "../lib/xchart-pro/strategy/user-store.ts";

const prng = (seed: number) => () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
function walk(n: number, seed: number, intraday: boolean): StrategyBars {
  const r = prng(seed), b: StrategyBars = { time: [], open: [], high: [], low: [], close: [], volume: [] };
  let p = 100;
  for (let i = 0; i < n; i++) {
    const vol = intraday ? 0.004 : 0.02;
    const o = intraday && i % 75 === 0 && i > 0 ? p * (1 + (r() - 0.5) * 0.05) : p * (1 + (r() - 0.5) * 0.006);
    p = Math.max(1, o * (1 + (r() - 0.5) * 2 * vol));
    b.time.push(intraday ? 1767225600 + Math.floor(i / 75) * 86400 + 13500 + (i % 75) * 300 : 1767225600 + i * 86400);
    b.open.push(o); b.high.push(Math.max(o, p) * (1 + r() * vol * 0.4)); b.low.push(Math.min(o, p) * (1 - r() * vol * 0.4)); b.close.push(p);
    b.volume.push(1000 * (1 + 5 * r() ** 8));
  }
  return b;
}
const run = (s: StrategySpec, bars: StrategyBars, intraday: boolean) => {
  const r = resolveStrategy(s);
  assert.ok(r.ok, `${s.id}: ${!r.ok ? r.errors.join("; ") : ""}`);
  return runStrategy(r.value, bars, { intraday });
};

test("a blank builder strategy is valid, user-scoped and trades", () => {
  const s = blankStrategy(new Set(["u-my-strategy"]));
  assert.equal(s.id, "u-my-strategy-2");
  assert.equal(s.category, "User-defined");
  const c = checkUserStrategy(s);
  assert.ok(c.ok);
  const r = run(s, walk(800, 1, false), false);
  assert.equal(r.status, "ok");
  if (r.status === "ok") assert.ok(r.trades.length > 3);
});

test("every library strategy copies into the builder, validates, and trades exactly like the original", () => {
  const taken = new Set(STRATEGIES.map((s) => s.id));
  const daily = walk(1500, 3, false), intra = walk(1500, 3, true);
  for (const orig of STRATEGIES) {
    const copy = copyStrategy(orig, taken);
    assert.ok(copy.id.startsWith("u-") && !taken.has(copy.id), copy.id);
    taken.add(copy.id);
    const c = checkUserStrategy(copy);
    assert.ok(c.ok, `${orig.id}: ${!c.ok ? c.errors.join("; ") : ""}`);
    const intraday = Boolean(resolveStrategy(orig).ok && (resolveStrategy(orig) as { value: { intradayOnly: boolean } }).value.intradayOnly);
    const bars = intraday ? intra : daily;
    const a = run(orig, bars, intraday), b = run(c.spec, bars, intraday);
    assert.equal(a.status, b.status);
    if (a.status === "ok" && b.status === "ok") assert.deepEqual(b.trades, a.trades, orig.id);
  }
});

test("strict shape: unknown keys are refused at every depth, so no code can ride along", () => {
  const base = blankStrategy();
  const bad: [string, (s: Record<string, unknown>) => void][] = [
    ["top level", (s) => { s.code = "process.exit()"; }],
    ["condition", (s) => { (s.entryLong as Record<string, unknown>).script = "x"; }],
    ["comparison", (s) => { ((s.entryLong as { args: Record<string, unknown>[] }).args[0]).eval = "1"; }],
    ["operand", (s) => { ((s.entryLong as { args: { left: Record<string, unknown> }[] }).args[0].left).fn = "() => 1"; }],
    ["indicator params", (s) => { ((s.entryLong as { args: { left: { params: Record<string, unknown> } }[] }).args[0].left.params).length = { param: "x", js: "1" }; }],
    ["stop", (s) => { (s.stop as Record<string, unknown>).python = "import os"; }],
    ["param def", (s) => { s.params = [{ key: "a", label: "A", default: 1, min: 0, max: 2, integer: true, onChange: "x" }]; }],
  ];
  for (const [where, mutate] of bad) {
    const s = structuredClone(base) as unknown as Record<string, unknown>;
    mutate(s);
    const c = checkUserStrategy(s);
    assert.equal(c.ok, false, where);
    if (!c.ok) assert.ok(c.errors.some((e) => /unknown field|must be a number/.test(e)), `${where}: ${c.errors.join("; ")}`);
  }
  const proto = JSON.parse(JSON.stringify(base).replace(/^\{/, '{"__proto__":{"polluted":true},'));
  assert.ok(Object.keys(proto).includes("__proto__"));
  const pc = checkUserStrategy(proto);
  assert.ok(!pc.ok && pc.errors.some((e) => /unknown field __proto__/.test(e)));
  assert.equal(({} as Record<string, unknown>).polluted, undefined);
  assert.deepEqual(strictShape(base), []);
});

test("user strategies keep their own id space and category; size and rule limits hold", () => {
  const s = blankStrategy();
  assert.ok(!checkUserStrategy({ ...s, id: "ema-cross" }).ok, "cannot take a library id");
  assert.ok(!checkUserStrategy({ ...s, category: "Moving Average" }).ok, "category is User-defined");
  assert.ok(!checkUserStrategy({ ...s, description: "x".repeat(MAX_SPEC_BYTES) }).ok);
  let big: TCondition = group("and", []);
  for (let i = 0; i < 70; i++) big = appendAt(big, [], comparison());
  const r = checkUserStrategy({ ...s, entryLong: big });
  assert.ok(!r.ok && r.errors.some((e) => /too large/.test(e)), "64-node limit");
  let deep: TCondition = comparison();
  for (let i = 0; i < 10; i++) deep = group("and", [deep]);
  const d = checkUserStrategy({ ...s, entryLong: deep });
  assert.ok(!d.ok && d.errors.some((e) => /too deep/.test(e)), "depth limit");
  const off = checkUserStrategy({ ...s, entryLong: comparison("gt", { kind: "field", field: "close", offset: -1 }, { kind: "const", value: 1 }) });
  assert.ok(!off.ok && off.errors.some((e) => /past bars only/.test(e)), "no future offsets");
  assert.ok(!checkUserStrategy({ ...s, entryLong: comparison("gt", indicatorOperand("nope"), indicatorOperand("sma")) }).ok, "unknown indicator");
  assert.equal(MAX_USER_STRATEGIES, 50);
});

test("tree edits: append, replace, negate, remove; description follows the tree", () => {
  let c: TCondition = group("and", [comparison("crossesAbove", indicatorOperand("ema"), indicatorOperand("sma"))]);
  c = appendAt(c, [], group("or", [comparison("gt", { kind: "field", field: "close" }, { kind: "const", value: 100 })]));
  c = appendAt(c, [1], comparison("lt", indicatorOperand("rsi"), { kind: "const", value: 30 }));
  assert.equal(countNodes(c), 5);
  assert.equal(depthOf(c), 2);
  assert.equal(describeCondition(c), "(EMA(20) crosses above SMA(20) and (Close is above 100 or RSI(14) is below 30))");
  c = toggleNot(c, [1, 0]);
  assert.equal(getAt(c, [1, 0])?.op, "not");
  assert.match(describeCondition(c), /not Close is above 100/);
  c = toggleNot(c, [1, 0]);
  assert.equal(getAt(c, [1, 0])?.op, "gt");
  c = replaceAt(c, [1, 1], comparison("gt", indicatorOperand("rsi"), { kind: "const", value: 70 }));
  assert.match(describeCondition(c), /RSI\(14\) is above 70/);
  c = toggleNot(c, [0]);
  c = removeAt(c, [0, 0]);
  assert.equal(countNodes(c), 4, "removing the argument of a not removes the not");
  assert.deepEqual(removeAt(c, []), c, "the root stays");
  const json = JSON.stringify(c);
  assert.ok(!/function|=>/.test(json));
});

test("parameters: removing one substitutes its default; unused parameters are reported", () => {
  const s: StrategySpec = { ...blankStrategy(), params: [{ key: "fast", label: "Fast", default: 9, min: 2, max: 50, integer: true }, { key: "spare", label: "Spare", default: 1, min: 0, max: 2, integer: true }] };
  s.entryLong = group("and", [comparison("crossesAbove", { kind: "indicator", id: "ema", output: "value", params: { length: { param: "fast" } } }, indicatorOperand("sma"))]);
  assert.deepEqual(unusedParams(s), ["spare"]);
  const c = checkUserStrategy(s);
  assert.ok(c.ok && c.warnings.length === 1);
  const r = removeParam(s, "fast");
  assert.equal(r.params.length, 1);
  assert.ok(checkUserStrategy(r).ok);
  assert.ok(!JSON.stringify(r).includes('"param":"fast"'));
  assert.match(JSON.stringify(r.entryLong), /"length":9/);
});

test("JSON export and import round-trip; imports are re-homed and validated", () => {
  const lib = STRATEGIES.find((s) => s.id === "ema-cross")!;
  const imported = importStrategyJson(JSON.stringify(lib), new Set(["u-ema-cross"]));
  assert.ok(imported.ok);
  if (imported.ok) {
    assert.equal(imported.spec.id, "u-ema-cross-2");
    assert.equal(imported.spec.category, "User-defined");
    assert.match(imported.spec.origin, /^user-defined, imported/);
    const again = importStrategyJson(exportStrategyJson(imported.spec), new Set());
    assert.ok(again.ok);
    if (again.ok) assert.deepEqual({ ...again.spec, id: imported.spec.id }, imported.spec);
  }
  assert.ok(!importStrategyJson("{not json").ok);
  assert.ok(!importStrategyJson("[1,2]").ok);
  assert.ok(!importStrategyJson(JSON.stringify({ ...lib, code: "alert(1)" })).ok);
});

test("no dynamic code paths in the builder, store, route or UI", () => {
  for (const f of ["lib/xchart-pro/strategy/builder.ts", "lib/xchart-pro/strategy/user-store.ts", "app/api/charts/strategies/route.ts", "components/chart/pro/strategy-builder.tsx", "components/chart/pro/use-user-strategies.ts"]) {
    const src = readFileSync(f, "utf8");
    assert.ok(!/\beval\s*\(|new Function\s*\(|\bFunction\s*\(|dangerouslySetInnerHTML|import\s*\(/.test(src), f);
  }
  const route = readFileSync("app/api/charts/strategies/route.ts", "utf8");
  for (const m of ["GET", "PUT", "DELETE"]) assert.match(route, new RegExp(`export const ${m} = userHandler`));
  assert.equal(route.match(/rateLimit\("strategies", user\.id\)/g)?.length, 3);
  assert.ok(MIGRATIONS.some((m) => m.id === "011-user-strategies"));
});

test("store on Postgres: isolation, validation, upsert, limit, delete", { skip: noDbReason }, async () => {
  const sql = await freshDb("userstrat");
  try {
    assert.equal(await userStrategiesAvailable(sql), true);
    const alice = await makeUser(sql, "alice@example.test"), bob = await makeUser(sql, "bob@example.test");
    const s = blankStrategy();
    assert.deepEqual((await putUserStrategy(sql, alice, { spec: s }, 1000)), { status: 200, modifiedAt: 1000, warnings: [] });
    assert.equal((await listUserStrategies(sql, bob)).length, 0, "bob sees none of alice's");
    assert.equal((await putUserStrategy(sql, bob, { spec: { ...s, name: "Bob's" } }, 1100)).status, 200);
    assert.equal((await listUserStrategies(sql, alice))[0].spec.name, "My strategy", "bob's write never touches alice's row");
    const bad = await putUserStrategy(sql, alice, { spec: { ...s, code: "x" } });
    assert.equal(bad.status, 400);
    assert.equal((await putUserStrategy(sql, alice, { spec: { ...s, name: "Renamed" } }, 2000)).status, 200);
    const list = await listUserStrategies(sql, alice);
    assert.deepEqual(list.map((x) => [x.spec.id, x.spec.name, x.modifiedAt]), [[s.id, "Renamed", 2000]]);
    for (let i = 1; i < MAX_USER_STRATEGIES; i++) assert.equal((await putUserStrategy(sql, alice, { spec: { ...s, id: `u-s-${i}` } }, 3000 + i)).status, 200);
    const over = await putUserStrategy(sql, alice, { spec: { ...s, id: "u-one-too-many" } });
    assert.equal(over.status, 409);
    assert.equal((await putUserStrategy(sql, alice, { spec: { ...s, id: "u-s-1", name: "Edit at limit" } })).status, 200, "editing an existing one at the limit is fine");
    assert.equal(await deleteUserStrategy(sql, bob, s.id), true);
    assert.equal((await listUserStrategies(sql, alice)).length, MAX_USER_STRATEGIES, "bob deleting his copy leaves alice's");
    assert.equal(await deleteUserStrategy(sql, alice, "u-s-1"), true);
    assert.equal(await deleteUserStrategy(sql, alice, "u-s-1"), false);
    const [raw] = await sql<{ spec: Record<string, unknown> }[]>`SELECT spec FROM user_strategies WHERE user_id = ${alice} AND strategy_id = ${s.id}`;
    assert.deepEqual(Object.keys(raw.spec).sort(), Object.keys(s).sort());
  } finally {
    await sql.end();
  }
});
