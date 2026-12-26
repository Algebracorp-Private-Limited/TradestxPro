/**
 * Registry of the XChart Suite module engines (XA.06). Each entry is a pure function of completed bars; the
 * workspace shows its output and draws its drawings on a view-only layer. Products without an entry here have no
 * module engine yet, and their workspace says so.
 */
import type { ModuleInput, ModuleOutput, Param } from "./envelope.ts";
import { runXPredictor, XP_DEFAULTS, XPREDICTOR_VERSION } from "./xpredictor.ts";
import { runXWave, XW_DEFAULTS, XWAVE_VERSION } from "./xwave.ts";
import { runXTrend, XT_DEFAULTS, XTREND_VERSION } from "./xtrend.ts";

export type ParamDef = { key: string; label: string; min: number; max: number; step: number; note: string };
export type ModuleEngine = {
  id: string; version: string; defaults: Record<string, Param>; params: readonly ParamDef[];
  run: (input: ModuleInput, params?: Record<string, Param>) => ModuleOutput;
};

export const MODULE_ENGINES: Readonly<Record<string, ModuleEngine>> = {
  xpredictor: {
    id: "xpredictor", version: XPREDICTOR_VERSION, defaults: XP_DEFAULTS, run: runXPredictor as ModuleEngine["run"],
    params: [
      { key: "pivot", label: "Pivot strength", min: 2, max: 10, step: 1, note: "bars on each side of a swing; a swing is known this many bars later" },
      { key: "cluster", label: "Cluster width (ATR)", min: 0.1, max: 1, step: 0.05, note: "levels closer than this form one zone" },
      { key: "minMethods", label: "Methods per zone", min: 1, max: 3, step: 1, note: "independent methods a zone needs" },
    ],
  },
  xwave: {
    id: "xwave", version: XWAVE_VERSION, defaults: XW_DEFAULTS, run: runXWave as ModuleEngine["run"],
    params: [
      { key: "pivot", label: "Pivot strength", min: 2, max: 10, step: 1, note: "bars on each side of a swing" },
      { key: "minSwing", label: "Minimum swing (ATR)", min: 0.5, max: 5, step: 0.25, note: "smaller opposite swings are ignored" },
    ],
  },
  xtrend: {
    id: "xtrend", version: XTREND_VERSION, defaults: XT_DEFAULTS, run: runXTrend as ModuleEngine["run"],
    params: [{ key: "history", label: "History (bars)", min: 5, max: 60, step: 5, note: "bars over which outcome changes are listed" }],
  },
};

/** Clamps user-supplied parameters to each engine's documented ranges; unknown keys are dropped. */
export function cleanParams(e: ModuleEngine, raw: unknown): Record<string, Param> {
  const out: Record<string, Param> = { ...e.defaults };
  if (!raw || typeof raw !== "object") return out;
  for (const d of e.params) {
    const v = (raw as Record<string, unknown>)[d.key];
    if (typeof v === "number" && Number.isFinite(v)) out[d.key] = Math.min(d.max, Math.max(d.min, +(Math.round(v / d.step) * d.step).toFixed(6)));
  }
  return out;
}
