/**
 * Cross-engine validation, TypeScript side: runs every XChart SDK indicator (builtin + native) with its
 * default parameters on each reference dataset, and with a second, non-default parameter set on a few
 * datasets (so that a parameter one engine ignores is caught), and writes the outputs for the Python comparator.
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
const meta: Record<string, { name: string; category: string; outputs: string[]; params: Record<string, unknown>; altParams: Record<string, unknown>; warmup: number | null }> = {};
// Non-default parameters: numeric parameters moved off their defaults (integers ×1.5 + 1, numbers ×1.25,
// zero → 3), clamped to the allowed range. Proportional, so orderings such as fast < slow are preserved.
const ALT_DATASETS = new Set(["trend_up.json", "volatile.json", "intraday_5m.json"]);
type P = { key: string; type: string; default: unknown; min?: number; max?: number };
const alt = (ps: readonly P[]) =>
  Object.fromEntries(
    ps.map((x) => {
      if ((x.type !== "integer" && x.type !== "number") || typeof x.default !== "number") return [x.key, x.default];
      if (x.min === 0 && x.max === 1) return [x.key, x.default]; // on/off switches
      const d = x.default;
      let v = d === 0 ? 3 : x.type === "integer" ? Math.round(d * 1.5) + 1 : d * 1.25;
      if (x.max !== undefined) v = Math.min(v, x.max);
      if (x.min !== undefined) v = Math.max(v, x.min);
      return [x.key, v];
    }),
  );
for (const file of readdirSync(DS).filter((f) => f.endsWith(".json")).sort()) {
  const raw = JSON.parse(readFileSync(join(DS, file), "utf8")) as Raw;
  const input = { time: raw.time, open: num(raw.open), high: num(raw.high), low: num(raw.low), close: num(raw.close), volume: num(raw.volume), intraday: raw.intraday, benchmark: raw.benchmark };
  const res: Record<string, Record<string, (number | null)[]> | { error: string }> = {};
  const resAlt: typeof res = {};
  const runOne = (d: (typeof defs)[number], p: Record<string, unknown>) => {
    try {
      const r = d.calculate(input as never, p as never);
      return Object.fromEntries(Object.entries(r).map(([k, v]) => [k, (v as number[]).slice(0, raw.time.length).map((x) => (Number.isFinite(x) ? x : null))]));
    } catch (e) {
      return { error: (e as Error).message };
    }
  };
  for (const d of defs) {
    const p = Object.fromEntries(d.params.map((x) => [x.key, x.default]));
    const pa = alt(d.params as readonly P[]);
    res[d.id] = runOne(d, p);
    if (ALT_DATASETS.has(file)) resAlt[d.id] = runOne(d, pa);
    meta[d.id] ??= { name: d.name, category: (d as { category?: string }).category ?? "", outputs: d.outputs.map((o) => o.key), params: p, altParams: pa, warmup: null };
  }
  writeFileSync(join(OUT, file), JSON.stringify(res));
  if (ALT_DATASETS.has(file)) writeFileSync(join(OUT, file.replace(".json", ".alt.json")), JSON.stringify(resAlt));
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
