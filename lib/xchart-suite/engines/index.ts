/**
 * Registry of the XChart Suite module engines (XA.06). Each entry is a pure function of completed bars; the
 * workspace shows its output and draws its drawings on a view-only layer. Products without an entry here have no
 * module engine yet, and their workspace says so.
 */
import type { ModuleInput, ModuleOutput, Param } from "./envelope.ts";
import { runXPredictor, XP_DEFAULTS, XPREDICTOR_VERSION } from "./xpredictor.ts";
import { runXWave, XW_DEFAULTS, XWAVE_VERSION } from "./xwave.ts";
import { runXTrend, XT_DEFAULTS, XTREND_VERSION } from "./xtrend.ts";
import { runXForecast, XF_DEFAULTS, XFORECAST_VERSION } from "./xforecast.ts";
import { runXCycle, XC_DEFAULTS, XCYCLE_VERSION } from "./xcycle.ts";
import { runXQuant, XQ_DEFAULTS, XQUANT_VERSION } from "./xquant.ts";
import { runXScriptModule, XS_DEFAULTS, XS_SCRIPTS, XSCRIPT_VERSION } from "./xscript.ts";
import { runXStrategy, XST_DEFAULTS, XST_STRATEGIES, XSTRATEGY_VERSION } from "./xstrategy.ts";
import { runXMatrix, XM_DEFAULTS, XMATRIX_VERSION } from "./xmatrix.ts";
import { runXRotation, XR_DEFAULTS, XROTATION_VERSION } from "./xrotation.ts";
import { runXFlow, XFL_DEFAULTS, XFLOW_VERSION } from "./xflow.ts";
import { STRATEGY_BY_ID } from "../../xchart-pro/strategy/registry.ts";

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
  xforecast: {
    id: "xforecast", version: XFORECAST_VERSION, defaults: XF_DEFAULTS, run: runXForecast as ModuleEngine["run"],
    params: [
      { key: "horizon", label: "Horizon (bars)", min: 1, max: 60, step: 1, note: "bars ahead the range covers" },
      { key: "lookback", label: "Lookback (bars)", min: 100, max: 1000, step: 50, note: "past bars whose moves form the range" },
    ],
  },
  xscript: {
    id: "xscript", version: XSCRIPT_VERSION, defaults: XS_DEFAULTS, run: runXScriptModule as ModuleEngine["run"],
    params: [{ key: "script", label: "Example script", min: 1, max: XS_SCRIPTS.length, step: 1, note: XS_SCRIPTS.map((n, i) => `${i + 1} ${n}`).join("; ") }],
  },
  xstrategy: {
    id: "xstrategy", version: XSTRATEGY_VERSION, defaults: XST_DEFAULTS, run: runXStrategy as ModuleEngine["run"],
    params: [{ key: "strategy", label: "Strategy", min: 1, max: XST_STRATEGIES.length, step: 1, note: XST_STRATEGIES.map((id, i) => `${i + 1} ${STRATEGY_BY_ID[id]?.name ?? id}`).join("; ") }],
  },
  xquant: {
    id: "xquant", version: XQUANT_VERSION, defaults: XQ_DEFAULTS, run: runXQuant as ModuleEngine["run"],
    params: [
      { key: "window", label: "Window (bars)", min: 60, max: 2000, step: 10, note: "completed bars whose returns are tested" },
      { key: "zLength", label: "Z-score length", min: 10, max: 200, step: 5, note: "bars in the mean the close is compared with" },
    ],
  },
  xcycle: {
    id: "xcycle", version: XCYCLE_VERSION, defaults: XC_DEFAULTS, run: runXCycle as ModuleEngine["run"],
    params: [
      { key: "window", label: "Window (bars)", min: 96, max: 1024, step: 32, note: "completed bars searched for a cycle" },
      { key: "alpha", label: "Significance", min: 0.01, max: 0.1, step: 0.01, note: "largest p-value accepted against red noise" },
    ],
  },
  xmatrix: {
    id: "xmatrix", version: XMATRIX_VERSION, defaults: XM_DEFAULTS, run: runXMatrix as ModuleEngine["run"],
    params: [
      { key: "window", label: "Window (returns)", min: 30, max: 1000, step: 10, note: "aligned daily returns in the correlation" },
      { key: "recent", label: "Recent (returns)", min: 10, max: 120, step: 5, note: "shorter window shown beside it" },
    ],
  },
  xrotation: {
    id: "xrotation", version: XROTATION_VERSION, defaults: XR_DEFAULTS, run: runXRotation as ModuleEngine["run"],
    params: [
      { key: "long", label: "Strength window", min: 20, max: 250, step: 5, note: "bars in the excess return" },
      { key: "short", label: "Momentum window", min: 5, max: 120, step: 5, note: "bars in the change of pace" },
      { key: "trail", label: "Trail (bars)", min: 1, max: 60, step: 1, note: "past points drawn per instrument" },
    ],
  },
  xflow: {
    id: "xflow", version: XFLOW_VERSION, defaults: XFL_DEFAULTS, run: runXFlow as ModuleEngine["run"],
    params: [
      { key: "lookback", label: "Lookback (bars)", min: 5, max: 200, step: 1, note: "bars listed and used for bar volume" },
      { key: "minCoverage", label: "Minimum coverage", min: 0, max: 1, step: 0.05, note: "sided share of volume a bar needs for divergences" },
    ],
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
