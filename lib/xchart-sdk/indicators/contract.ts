// XChart indicator integration contract (4.1A.4.8): for every registered indicator, what a caller needs to request,
// place and draw it, and which engines can calculate it. Built from the registry definitions themselves, so it
// cannot drift from what XChart actually runs. XChart stays the renderer; the Python engine only calculates.
import { listIndicators } from "./index.ts";
import type { IndicatorDefinition, OutputType } from "./types.ts";

export const CONTRACT_VERSION = "xchart-indicator-contract-1";
/** Output types the XChart indicator renderer draws. */
export const RENDERABLE_OUTPUTS: readonly OutputType[] = ["line", "histogram", "area", "dots"];

export type ValidationStatus = "match" | "mismatch" | "not-validated" | "typescript-only";
export type IndicatorContractEntry = {
  id: string; name: string; category: string; description: string;
  params: { key: string; label: string; type: string; default: number | boolean | string; min?: number; max?: number; step?: number; options?: string[] }[];
  inputs: string[]; requires: string[];
  outputs: { key: string; label: string; type: OutputType }[];
  /** Placement: "overlay" draws on the price pane and shares its scale; "separate" gets its own pane. */
  pane: "overlay" | "separate";
  scale: { kind: "price" | "bounded" | "unbounded"; range: [number, number] | null; levels: number[]; precision: number | null };
  warmupBars: number;
  calculation: { typescript: true; python: boolean; streaming: boolean; incremental: "exact" | "full" | null };
  validation: ValidationStatus;
  rendering: { renderer: "xchart"; supported: boolean; unsupportedOutputs: string[] };
  formula: string | null;
};

function defaults(d: IndicatorDefinition) {
  return Object.fromEntries(d.params.map((p) => [p.key, p.default]));
}

/**
 * @param python ids the Python engine implements (its catalogue), with their cross-engine validation status.
 *   Without it, python availability is false and validation "typescript-only" for every indicator.
 */
export function indicatorContract(python: Record<string, { status: string }> = {}): IndicatorContractEntry[] {
  return listIndicators()
    .map((d): IndicatorContractEntry => {
      const p = defaults(d) as Record<string, number>;
      const levels = typeof d.levels === "function" ? d.levels(p) : d.levels ?? [];
      const unsupported = d.outputs.filter((o) => !RENDERABLE_OUTPUTS.includes(o.type)).map((o) => o.key);
      const py = python[d.id];
      return {
        id: d.id, name: d.name, category: d.category ?? "Other", description: d.description,
        params: d.params.map((x) => ({ key: x.key, label: x.label, type: x.type, default: x.default, ...(x.min !== undefined ? { min: x.min } : {}), ...(x.max !== undefined ? { max: x.max } : {}), ...(x.step !== undefined ? { step: x.step } : {}), ...(x.options ? { options: [...x.options] } : {}) })),
        inputs: [...d.inputs], requires: [...(d.requires ?? [])],
        outputs: d.outputs.map((o) => ({ key: o.key, label: o.label, type: o.type })),
        pane: d.pane,
        scale: { kind: d.pane === "overlay" ? "price" : d.range ? "bounded" : "unbounded", range: d.range ? [d.range[0], d.range[1]] : null, levels: [...levels], precision: d.display?.precision ?? null },
        warmupBars: d.warmup(p),
        calculation: { typescript: true, python: !!py, streaming: typeof d.stream === "function", incremental: d.meta?.incremental ?? null },
        validation: py ? (py.status === "match" ? "match" : py.status === "mismatch" ? "mismatch" : "not-validated") : "typescript-only",
        rendering: { renderer: "xchart", supported: unsupported.length === 0, unsupportedOutputs: unsupported },
        formula: d.meta?.formula ?? null,
      };
    })
    .sort((a, b) => a.id.localeCompare(b.id));
}
