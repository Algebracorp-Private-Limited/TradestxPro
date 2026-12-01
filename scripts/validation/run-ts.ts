/**
 * Cross-engine validation, TypeScript side: runs every XChart SDK indicator (builtin + native) with its
 * default parameters on each reference dataset and writes the outputs for the Python comparator.
 *   node --experimental-strip-types scripts/validation/run-ts.ts
 * Output: services/quant-engine/validation/ts-output/<dataset>.json  ({ id: { output: (number|null)[] } }).
 */
import { readFileSync, readdirSync, writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { BUILTIN_INDICATORS } from "../../lib/xchart-sdk/indicators/builtins.ts";
import { NATIVE_INDICATORS } from "../../lib/xchart-sdk/indicators/native/index.ts";

const ROOT = new URL("../../", import.meta.url).pathname;
const DS = join(ROOT, "services/quant-engine/validation/datasets");
const OUT = join(ROOT, "services/quant-engine/validation/ts-output");
mkdirSync(OUT, { recursive: true });

type Raw = { time: number[]; open: (number | null)[]; high: (number | null)[]; low: (number | null)[]; close: (number | null)[]; volume: (number | null)[]; benchmark: number[]; intraday: boolean };
const num = (a: (number | null)[]) => a.map((x) => (x === null ? NaN : x));

const defs = [...BUILTIN_INDICATORS, ...NATIVE_INDICATORS].filter((d) => d.id !== "volume");
const meta: Record<string, { name: string; category: string; outputs: string[]; params: Record<string, unknown>; warmup: number | null }> = {};
for (const file of readdirSync(DS).filter((f) => f.endsWith(".json")).sort()) {
  const raw = JSON.parse(readFileSync(join(DS, file), "utf8")) as Raw;
  const input = { time: raw.time, open: num(raw.open), high: num(raw.high), low: num(raw.low), close: num(raw.close), volume: num(raw.volume), intraday: raw.intraday, benchmark: raw.benchmark };
  const res: Record<string, Record<string, (number | null)[]> | { error: string }> = {};
  for (const d of defs) {
    const p = Object.fromEntries(d.params.map((x) => [x.key, x.default]));
    try {
      const r = d.calculate(input as never, p as never);
      res[d.id] = Object.fromEntries(Object.entries(r).map(([k, v]) => [k, (v as number[]).slice(0, raw.time.length).map((x) => (Number.isFinite(x) ? x : null))]));
    } catch (e) {
      res[d.id] = { error: (e as Error).message };
    }
    meta[d.id] ??= { name: d.name, category: (d as { category?: string }).category ?? "", outputs: d.outputs.map((o) => o.key), params: p, warmup: null };
  }
  writeFileSync(join(OUT, file), JSON.stringify(res));
}
writeFileSync(join(OUT, "_catalog.json"), JSON.stringify(meta, null, 1));

// Shared indicator specification for the Python engine (committed; regenerate when the catalogue changes):
// services/quant-engine/app/indicators/catalog.json
const spec = defs.map((d) => {
  const m = (d as { meta?: Record<string, string> }).meta ?? {};
  return {
    id: d.id, name: d.name, category: (d as { category?: string }).category ?? "", description: d.description ?? "",
    params: d.params.filter((p) => p.type === "integer" || p.type === "number").map((p) => ({ key: p.key, type: p.type, default: p.default, min: p.min ?? null, max: p.max ?? null })),
    hasSource: d.params.some((p) => p.type === "source" || p.key === "source"),
    requires: (d as { requires?: string[] }).requires ?? [],
    outputs: d.outputs.map((o) => o.key),
    formula: m.formula ?? null, conventions: m.conventions ?? null, missing: m.missing ?? null, limitations: m.limitations ?? null, repaint: m.repaint ?? null,
    native: Boolean((d as { native?: boolean }).native),
  };
});
writeFileSync(join(ROOT, "services/quant-engine/app/indicators/catalog.json"), JSON.stringify({ source: "XChart SDK (lib/xchart-sdk/indicators)", generatedBy: "scripts/validation/run-ts.ts", indicators: spec }, null, 1) + "\n");
console.log(`TypeScript engine: ${defs.length} indicators × ${readdirSync(DS).filter((f) => f.endsWith(".json")).length} datasets`);
