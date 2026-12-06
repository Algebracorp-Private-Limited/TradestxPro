// Package 6 (4.1A.4.8): every XChart indicator has complete integration metadata, and the committed contract is current.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { indicatorContract, RENDERABLE_OUTPUTS } from "../lib/xchart-sdk/indicators/contract.ts";
import { listIndicators } from "../lib/xchart-sdk/indicators/index.ts";

const ROOT = join(import.meta.dirname, "..");

test("every registered indicator has params, outputs, pane, scale, warm-up, availability and rendering info", () => {
  const c = indicatorContract();
  assert.equal(c.length, listIndicators().length);
  for (const e of c) {
    assert.ok(e.name && e.category && e.description, `${e.id}: names`);
    assert.ok(e.outputs.length > 0, `${e.id}: outputs`);
    assert.ok(e.outputs.every((o) => RENDERABLE_OUTPUTS.includes(o.type)), `${e.id}: renderable outputs`);
    assert.ok(e.pane === "overlay" || e.pane === "separate", `${e.id}: pane`);
    assert.equal(e.scale.kind === "price", e.pane === "overlay", `${e.id}: overlay indicators share the price scale`);
    if (e.scale.kind === "bounded") assert.ok(e.scale.range && e.scale.range[0] < e.scale.range[1], `${e.id}: range`);
    assert.ok(Number.isInteger(e.warmupBars) && e.warmupBars >= 0, `${e.id}: warm-up`);
    for (const p of e.params) {
      assert.ok(p.default !== undefined, `${e.id}.${p.key}: default`);
      if (typeof p.default === "number" && p.min !== undefined) assert.ok(p.default >= p.min, `${e.id}.${p.key}: default ≥ min`);
      if (typeof p.default === "number" && p.max !== undefined) assert.ok(p.default <= p.max, `${e.id}.${p.key}: default ≤ max`);
    }
    assert.equal(e.rendering.renderer, "xchart");
  }
});

test("the committed contract is current and counts are not inflated", () => {
  execFileSync(process.execPath, ["--experimental-strip-types", "--no-warnings", join(ROOT, "scripts/xchart/indicator-contract.ts"), "--check"], { stdio: "pipe" });
  const doc = JSON.parse(readFileSync(join(ROOT, "docs/project/xchart-indicator-contract.json"), "utf8"));
  const catalog = JSON.parse(readFileSync(join(ROOT, "services/quant-engine/app/indicators/catalog.json"), "utf8")).indicators as { id: string }[];
  assert.equal(doc.summary.python, catalog.length, "Python availability equals the engine catalogue");
  assert.equal(doc.summary.validatedMatch, doc.indicators.filter((e: { validation: string }) => e.validation === "match").length);
  assert.deepEqual(doc.summary.typescriptOnly, ["volume"], "Volume is a chart series, not a calculated indicator");
});
