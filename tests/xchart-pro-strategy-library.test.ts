import { test } from "node:test";
import assert from "node:assert/strict";
import { LIBRARY } from "../lib/xchart-pro/strategy/library.ts";
import { PORTED, STRATEGIES } from "../lib/xchart-pro/strategy/registry.ts";
import { STUDY_STRATEGIES } from "../lib/xchart-pro/strategy/study-strategies.ts";
import { resolveStrategy, STRATEGY_CATEGORIES, type StrategySpec } from "../lib/xchart-pro/strategy/spec.ts";
import { runStrategy, type Trade } from "../lib/xchart-pro/strategy/engine.ts";
import type { StrategyBars } from "../lib/xchart-pro/strategy/indicators.ts";

const prng = (seed: number) => () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
/** Random walk with regime-varying volatility, heavy-tailed volume, small daily opening gaps and larger intraday overnight gaps. */
function walk(n: number, seed: number, intraday: boolean): StrategyBars {
  const r = prng(seed), b: StrategyBars = { time: [], open: [], high: [], low: [], close: [], volume: [] };
  let p = 100;
  for (let i = 0; i < n; i++) {
    const newDay = intraday && i % 75 === 0 && i > 0;
    const vol = (intraday ? 0.004 : 0.02) * (1 + Math.sin(i / 90) * 0.6);
    const o = newDay ? p * (1 + (r() - 0.5) * 0.05) : intraday ? p : p * (1 + (r() - 0.5) * 0.006); // daily bars open with small gaps
    p = Math.max(1, o * (1 + (r() - 0.5) * 2 * vol + (intraday ? 0 : 0.002 * Math.sin(i / 40))));
    b.time.push(intraday ? 1767225600 + Math.floor(i / 75) * 86400 + 13500 + (i % 75) * 300 : 1767225600 + i * 86400);
    b.open.push(o); b.high.push(Math.max(o, p) * (1 + r() * vol * 0.4)); b.low.push(Math.min(o, p) * (1 - r() * vol * 0.4)); b.close.push(p);
    b.volume.push(1000 * (1 + 5 * r() ** 8));
  }
  return b;
}

const MA = new Set(["sma", "ema", "wma", "hma"]);
/** Logic signature: numbers and parameters erased, moving-average types merged; risk settings reduced to their kinds. */
function canon(x: unknown): unknown {
  if (Array.isArray(x)) return x.map(canon);
  if (x && typeof x === "object") {
    const o = x as Record<string, unknown>;
    if ("param" in o) return "#";
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(o)) {
      if (k === "params") continue;
      if (k === "value" && o.kind === "const") out[k] = "#";
      else if (k === "id" && typeof v === "string" && MA.has(v)) out[k] = "ma";
      else out[k] = canon(v);
    }
    return out;
  }
  return typeof x === "number" ? "#" : x;
}
const risk = (s: StrategySpec) => ({ stop: s.stop?.kind ?? null, target: s.target?.kind ?? null, trail: Boolean(s.trail), time: s.timeExitBars !== undefined, sq: s.squareOff !== undefined });
const fullSig = (s: StrategySpec) => JSON.stringify(canon({ eL: s.entryLong, xL: s.exitLong, eS: s.entryShort, xS: s.exitShort, r: risk(s) }));
const sideSig = (s: StrategySpec, side: "Long" | "Short") => (s[`entry${side}`] ? JSON.stringify(canon({ e: s[`entry${side}`], x: s[`exit${side}`], r: risk(s) })) : null);

test("library size and registry composition", () => {
  assert.equal(LIBRARY.length, 62);
  assert.equal(STRATEGIES.length, PORTED.length + LIBRARY.length + STUDY_STRATEGIES.length);
  assert.equal(new Set(STRATEGIES.map((s) => s.id)).size, STRATEGIES.length);
  for (const s of LIBRARY) assert.ok(STRATEGY_CATEGORIES.includes(s.category), s.id);
});

test("distinct logic: no two strategies share a signature; no strategy is a moving-average swap, preset or one side of another", () => {
  const seen = new Map<string, string>();
  for (const s of STRATEGIES) {
    const f = fullSig(s);
    assert.ok(!seen.has(f), `${s.id} duplicates ${seen.get(f)}`);
    seen.set(f, s.id);
  }
  const sides = new Map<string, string>();
  for (const s of STRATEGIES) for (const side of ["Long", "Short"] as const) {
    const g = sideSig(s, side);
    if (!g) continue;
    const prior = sides.get(g);
    assert.ok(!prior || prior === s.id, `${s.id} ${side} side duplicates ${prior}`);
    sides.set(g, s.id);
  }
});

test("the signature catches moving-average swaps, presets and one-sided copies", () => {
  const base = STRATEGIES.find((s) => s.id === "ma-cross-reversal") as StrategySpec;
  const swapped = JSON.parse(JSON.stringify(base).replaceAll('"ema"', '"sma"').replace('"default":20', '"default":9')) as StrategySpec;
  assert.equal(fullSig(swapped), fullSig(base));
  const longOnly = { ...base, direction: "long" as const, entryShort: undefined };
  assert.equal(sideSig(longOnly, "Long"), sideSig(base, "Long"));
});

test("every strategy resolves with defaults and every declared parameter is used", () => {
  for (const s of STRATEGIES) {
    const r = resolveStrategy(s);
    assert.ok(r.ok, `${s.id}: ${JSON.stringify(!r.ok && r.errors)}`);
    const body = JSON.stringify({ ...s, params: undefined });
    for (const p of s.params) assert.ok(body.includes(JSON.stringify({ param: p.key })), `${s.id}: parameter ${p.key} unused`);
  }
});

test("every strategy trades on at least one synthetic sample (no dead rules)", () => {
  for (const s of STRATEGIES) {
    const r = resolveStrategy(s);
    assert.ok(r.ok);
    const intraday = r.value.intradayOnly;
    let trades = 0;
    for (let seed = 1; seed <= 6 && !trades; seed++) {
      const res = runStrategy(r.value, walk(intraday ? 3000 : 2000, seed, intraday), { intraday });
      assert.equal(res.status, "ok", s.id);
      if (res.status === "ok") trades += res.trades.length + (res.open ? 1 : 0);
    }
    assert.ok(trades > 0, `${s.id} never traded`);
  }
});

test("no look-ahead across the whole library: prefix trades unchanged by appended or altered future bars", () => {
  for (const s of STRATEGIES) {
    const r = resolveStrategy(s);
    assert.ok(r.ok);
    const intraday = r.value.intradayOnly, full = walk(1600, 21, intraday), other = walk(1600, 77, intraday), cut = 900;
    const pre = (k: keyof StrategyBars) => full[k].slice(0, cut);
    const prefix = { time: pre("time"), open: pre("open"), high: pre("high"), low: pre("low"), close: pre("close"), volume: pre("volume") };
    const mix = (k: keyof StrategyBars) => (k === "time" ? full.time : [...pre(k), ...other[k].slice(cut)]);
    const mixed = { time: mix("time"), open: mix("open"), high: mix("high"), low: mix("low"), close: mix("close"), volume: mix("volume") };
    const a = runStrategy(r.value, prefix, { intraday }), b = runStrategy(r.value, full, { intraday }), c = runStrategy(r.value, mixed, { intraday });
    assert.ok(a.status === "ok" && b.status === "ok" && c.status === "ok");
    const closed = (x: Trade[]) => x.filter((t) => t.exitIndex < cut);
    assert.deepEqual(closed(b.trades), a.trades, s.id);
    assert.deepEqual(closed(c.trades), a.trades, `${s.id} altered`);
  }
});

test("performance: the whole registry runs on 5000 bars in under 5 s", () => {
  const t0 = performance.now();
  for (const s of STRATEGIES) {
    const r = resolveStrategy(s);
    assert.ok(r.ok);
    runStrategy(r.value, walk(5000, 3, r.value.intradayOnly), { intraday: r.value.intradayOnly });
  }
  assert.ok(performance.now() - t0 < 5000);
});
