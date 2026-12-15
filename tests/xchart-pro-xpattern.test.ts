import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  PATTERN_TEMPLATES, XPATTERN_VERSION, blankPattern, checkPattern, describePattern, runPattern, type PBar, type PatternSpec,
} from "../lib/xchart-pro/patterns/xpattern.ts";
import { ADVANCED_STUDIES, BOTTOM_PANEL, PATTERN_CATEGORIES, TOP_MENUS, WORKSPACE_ACTIONS } from "../lib/xchart-pro/workspace.ts";

function rng(seed: number) {
  let a = seed >>> 0;
  return () => { a = (Math.imul(a, 1664525) + 1013904223) >>> 0; return a / 2 ** 32; };
}
function series(n = 300, seed = 60): PBar[] {
  const r = rng(seed), out: PBar[] = [];
  let c = 500;
  for (let i = 0; i < n; i++) {
    const o = c;
    c = o + (r() - 0.48) * 6;
    out.push({ t: 1_700_000_000 + i * 86_400, o, h: Math.max(o, c) + r() * 3, l: Math.min(o, c) - r() * 3, c, v: 1_000 + Math.round(r() * 500) });
  }
  return out;
}
/** Brute-force reference: an inside bar at i. */
const inside = (b: PBar[], i: number) => b[i].h < b[i - 1].h && b[i].l > b[i - 1].l;

test("evaluator matches a hand-written reference and uses past bars only", () => {
  const bars = series();
  const spec: PatternSpec = { id: "p-inside", name: "Inside bar", version: 1, bars: 2, bias: "neutral", conditions: PATTERN_TEMPLATES[0].conditions.slice(0, 2) };
  const r = runPattern(spec, bars);
  assert.equal(r.status, "ok");
  if (r.status !== "ok") return;
  assert.equal(r.version, XPATTERN_VERSION);
  const ref = bars.map((_, i) => i).filter((i) => i >= 1 && inside(bars, i));
  assert.deepEqual(r.matches.map((m) => m.index), ref);
  assert.ok(ref.length > 5);
  // Prefix and future-edit invariance for every template.
  for (const t of PATTERN_TEMPLATES) {
    const full = runPattern(t, bars);
    assert.ok(full.status === "ok", t.id);
    if (full.status !== "ok") continue;
    for (const k of [80, 170, 260]) {
      const part = runPattern(t, bars.slice(0, k));
      assert.ok(part.status === "ok");
      if (part.status === "ok") assert.deepEqual(part.matches, full.matches.filter((m) => m.index < k), `${t.id} prefix ${k}`);
    }
    const edited = bars.map((b, i) => (i === 200 ? { ...b, h: b.h + 40, c: b.c + 30, v: (b.v ?? 0) * 10 } : b));
    const e = runPattern(t, edited);
    assert.ok(e.status === "ok");
    if (e.status === "ok") assert.deepEqual(e.matches.filter((m) => m.index < 200), full.matches.filter((m) => m.index < 200));
  }
});

test("every condition kind evaluates as defined", () => {
  const b: PBar[] = [];
  for (let i = 0; i < 30; i++) b.push({ t: i, o: 100, h: 101, l: 99, c: 100.5, v: 100 });
  b.push({ t: 30, o: 100, h: 103, l: 99.5, c: 102.8, v: 300 }); // i = 30: wide up bar, 3× volume
  b.push({ t: 31, o: 102.8, h: 102.9, l: 101, c: 101.05, v: 100 }); // i = 31: swing high at 30 (strength 1)
  const run = (conditions: PatternSpec["conditions"], bars = 3) => {
    const r = runPattern({ id: "p-x", name: "x", version: 1, bars, bias: "neutral", conditions }, b);
    return r.status === "ok" ? r.matches.map((m) => m.index) : r.reason;
  };
  assert.deepEqual(run([{ kind: "volume", bar: 0, op: "gte", factor: 2.5, length: 20 }]), [30]);
  assert.deepEqual(run([{ kind: "compare", left: { bar: 0, measure: "range" }, op: "gte", right: { bar: 1, measure: "range" }, factor: 1.7 }]), [30]);
  assert.deepEqual(run([{ kind: "swing", bar: 1, type: "high", strength: 1 }]), [31]);
  assert.deepEqual(run([{ kind: "direction", bar: 0, dir: "down" }]), [31]);
  assert.deepEqual(run([{ kind: "compare", left: { bar: 0, measure: "close" }, op: "gt", right: { value: 102 } }]), [30]);
  assert.deepEqual(run([{ kind: "trend", dir: "above", length: 10 }, { kind: "compare", left: { bar: 0, measure: "close" }, op: "gt", right: { bar: 0, measure: "open" }, atrOffset: 1 }]), [30]);
  const oi = b.map((_, i) => (i === 31 ? 900 : 1_000));
  const r = runPattern({ id: "p-oi", name: "oi", version: 1, bars: 2, bias: "neutral", conditions: [{ kind: "oi", bar: 0, dir: "down" }] }, b, { oi });
  assert.deepEqual(r.status === "ok" && r.matches.map((m) => m.index), [31]);
  const noOi = runPattern({ id: "p-oi", name: "oi", version: 1, bars: 2, bias: "neutral", conditions: [{ kind: "oi", bar: 0, dir: "down" }] }, b);
  assert.equal(noOi.status, "unavailable");
  const noVol = runPattern(PATTERN_TEMPLATES[1], b.map((x) => ({ ...x, v: 0 })));
  assert.equal(noVol.status, "unavailable");
});

test("patterns are data: strict keys, bounded values, no code", () => {
  for (const t of PATTERN_TEMPLATES) assert.ok(checkPattern(t).ok, t.id);
  assert.ok(checkPattern(blankPattern()).ok);
  assert.equal(blankPattern(new Set(["p-my-pattern"])).id, "p-my-pattern-2");
  const bad = (x: unknown) => { const r = checkPattern(x); assert.equal(r.ok, false); return r.ok ? [] : r.errors; };
  const base = structuredClone(PATTERN_TEMPLATES[0]) as unknown as Record<string, unknown>;
  assert.match(bad({ ...base, script: "alert(1)" }).join(), /unknown key "script"/);
  assert.match(bad({ ...base, id: "library-inside" }).join(), /id must start/);
  assert.match(bad({ ...base, bars: 20 }).join(), /bars must be/);
  assert.match(bad({ ...base, conditions: [{ kind: "eval", code: "x" }] }).join(), /unknown condition kind/);
  assert.match(bad({ ...base, conditions: [{ kind: "compare", left: { bar: 5, measure: "close" }, op: "gt", right: { value: 1 } }] }).join(), /bar: must be 0…1/);
  assert.match(bad({ ...base, conditions: [{ kind: "compare", left: { bar: 0, measure: "close", fn: "x" }, op: "gt", right: { value: 1 } }] }).join(), /unknown key "fn"/);
  assert.match(bad({ ...base, bars: 3, conditions: [{ kind: "swing", bar: 0, type: "high", strength: 1 }] }).join(), /on each side inside the window/);
  assert.match(bad({ ...base, description: "x".repeat(9_000) }).join(), /bytes/);
  const src = readFileSync("lib/xchart-pro/patterns/xpattern.ts", "utf8");
  assert.ok(!/\bnew Function\b|\beval\(/.test(src), "no dynamic code");
  assert.match(describePattern(PATTERN_TEMPLATES[0]), /this bar's high < the previous bar's high/);
});

test("menu entries open the builder and the counts are untouched", () => {
  assert.ok((WORKSPACE_ACTIONS as readonly string[]).includes("pattern-builder"));
  const all = [...TOP_MENUS.flatMap((m) => m.items), ...PATTERN_CATEGORIES, ...BOTTOM_PANEL];
  const entries = all.filter((i) => ["builder", "custom", "pattern-builder"].includes(i.id) && /Pattern/i.test(i.label));
  assert.ok(entries.length >= 4);
  for (const e of entries) { assert.equal(e.status, "active", e.label); assert.equal("action" in e && e.action, "pattern-builder"); }
  assert.ok(!ADVANCED_STUDIES.some((s) => s.id === "pattern-builder"));
  const reg = JSON.parse(readFileSync("docs/project/XCHART_IMPLEMENTATION_REGISTER.json", "utf8"));
  assert.equal(reg.counts.candlestickDetectors, 72);
  assert.equal(reg.counts.chartPatternDetectors, 42);
});
