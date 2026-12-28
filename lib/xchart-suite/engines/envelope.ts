/**
 * XChart Suite module engines (XA.06): the common output envelope.
 *
 * Every module engine is a pure function of completed bars and documented parameters. It never imports Next.js,
 * UI state, broker credentials, the AI layer, the database or the network, and it never reads a bar after the one
 * it reports at. Each output carries the metadata the XChart Suite specification requires: instrument, exchange,
 * timeframe, timestamp, data source, engine version, parameters, method, validation status and limitations.
 */
import type { DrawingSpec } from "../../xchart-sdk/drawings/types.ts";
import type { FlowMinute } from "../../xchart-pro/microstructure/tick-flow.ts";

export type Bar = { t: number; o: number; h: number; l: number; c: number; v?: number };

/**
 * validated: evaluated against its own history on this data with the counts shown;
 * historical-only: descriptive (no forward claim is made, so there is nothing to evaluate);
 * insufficient: not enough completed bars or events to evaluate;
 * unavailable: an input the method needs is missing (the reason is in the limitations).
 */
export type Validation = "validated" | "historical-only" | "insufficient" | "unavailable";
export const VALIDATION_LABEL: Record<Validation, string> = {
  validated: "Evaluated on this instrument's history",
  "historical-only": "Descriptive: no forward claim",
  insufficient: "Not enough history to evaluate",
  unavailable: "An input is missing",
};

export type Param = number | string | boolean;
export type OutputMeta = {
  instrument: string; exchange: string; timeframe: string;
  /** Time (seconds) of the last completed bar the output is computed at; null when there were no bars. */
  timestamp: number | null;
  source: string; engine: string; version: string;
  parameters: Record<string, Param>;
  method: string; validation: Validation; limitations: string[];
};
export type Metric = { label: string; value: string; note?: string };
/** A dated observation: the state an object entered at bar time t. History is append-only: nothing is rewritten. */
export type Observation = { t: number; state: string; text: string };
export type Table = { title: string; head: string[]; rows: string[][]; note?: string };
export type ModuleStatus = "ok" | "insufficient" | "unavailable";
/** A two-axis chart beside the price chart (XRotation trails): each series is a path of dated points, oldest first. */
export type ScatterChart = { kind: "scatter"; title: string; xLabel: string; yLabel: string; series: { label: string; points: { t: number; x: number; y: number }[] }[] };
export type ModuleOutput = {
  meta: OutputMeta; status: ModuleStatus;
  /** One sentence: what the engine found at the last completed bar. */
  headline: string;
  metrics: Metric[]; tables: Table[]; observations: Observation[]; drawings: DrawingSpec[];
  chart?: ScatterChart;
};

export type CompareSeries = { symbol: string; bars: readonly Bar[]; source: string; stale?: string | null };
export type ModuleInput = {
  instrument: string; exchange: string; timeframe: string; source: string;
  /** Completed bars only, oldest first. The forming bar must already be removed. */
  bars: readonly Bar[];
  compare?: readonly CompareSeries[];
  /** The owner's recorded broker feed for this instrument (XFlow); absent or null when none is available. */
  flow?: FlowInput | null;
};
export type FlowInput = { minutes: readonly FlowMinute[]; provider: string; source: string; note?: string | null };

export function meta(input: ModuleInput, engine: string, version: string, method: string, parameters: Record<string, Param>, validation: Validation, limitations: readonly string[]): OutputMeta {
  const last = input.bars[input.bars.length - 1];
  return {
    instrument: input.instrument, exchange: input.exchange, timeframe: input.timeframe, timestamp: last ? last.t : null,
    source: input.source, engine, version, parameters: { ...parameters }, method, validation, limitations: [...limitations],
  };
}

export function empty(m: OutputMeta, status: Exclude<ModuleStatus, "ok">, headline: string): ModuleOutput {
  return { meta: m, status, headline, metrics: [], tables: [], observations: [], drawings: [] };
}

/** Problems with an output's envelope; empty when it carries everything the specification requires. */
export function validateOutput(o: ModuleOutput, input: ModuleInput): string[] {
  const m = o.meta, errs: string[] = [];
  for (const k of ["instrument", "exchange", "timeframe", "source", "engine", "version", "method"] as const) if (!m[k]) errs.push(`meta.${k} missing`);
  if (!m.parameters || typeof m.parameters !== "object") errs.push("meta.parameters missing");
  if (!m.limitations.length) errs.push("meta.limitations empty: every method has limitations");
  if (!(m.validation in VALIDATION_LABEL)) errs.push(`meta.validation ${m.validation} unknown`);
  const last = input.bars[input.bars.length - 1];
  if ((last?.t ?? null) !== m.timestamp) errs.push("meta.timestamp is not the last completed bar");
  if (o.status === "ok" && !o.headline) errs.push("no headline");
  for (const ob of o.observations) if (last && ob.t > last.t) errs.push(`observation at ${ob.t} is after the last completed bar`);
  if (o.chart) for (const sr of o.chart.series) for (const p of sr.points) { if (last && p.t > last.t) errs.push(`chart point at ${p.t} is after the last completed bar`); if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) errs.push("chart point is not finite"); }
  for (const d of o.drawings) for (const p of d.points) if (!Number.isFinite(p.price) || !Number.isFinite(p.time)) errs.push(`drawing ${d.type} has a non-finite anchor`);
  if (/probabilit/i.test(o.headline) && !/not a probability|not probabilities/i.test(o.headline)) errs.push("headline speaks of probability");
  return errs;
}

export const pct = (x: number | null | undefined, d = 0) => (x === null || x === undefined || !Number.isFinite(x) ? "—" : `${(x * 100).toFixed(d)}%`);
export const num = (x: number | null | undefined, d = 2) => (x === null || x === undefined || !Number.isFinite(x) ? "—" : x.toLocaleString("en-IN", { maximumFractionDigits: d, minimumFractionDigits: d }));
export const day = (t: number) => new Date(t * 1000).toISOString().slice(0, 10);
export const ci = (c: readonly [number, number] | null | undefined) => (c ? `${pct(c[0])}–${pct(c[1])}` : "—");
