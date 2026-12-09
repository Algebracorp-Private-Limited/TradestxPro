// Chart-terminal indicator list: the 22 catalogue indicators plus the XChart native indicators.
//
// The native indicators are not re-implemented here: each wraps the XChart definition's own `calculate`, the
// same function the XChart SDK, the quant router and the cross-validation suite use. Only the parameter and
// output shapes are translated to the terminal's catalogue format.
import { INDICATORS, type Bar, type ComputeContext, type IndicatorDef, type Output, type ParamDef } from "./catalog.ts";
import { NATIVE_INDICATORS } from "../xchart-sdk/indicators/native/index.ts";
import { INDICATOR_SOURCES, type IndicatorDefinition, type IndicatorInput, type IndicatorParams } from "../xchart-sdk/indicators/types.ts";

export type ChartCategory = IndicatorDef["category"];
export const CHART_CATEGORIES: ChartCategory[] = ["Trend", "Momentum", "Volatility", "Volume", "Statistics", "Structure"];

/** Indicators that need a benchmark series (beta, capture, relative strength, ...): the terminal has none. */
export const NEEDS_BENCHMARK = NATIVE_INDICATORS.filter((d) => (d.requires ?? []).includes("benchmark")).map((d) => d.id);

const SOURCE_LABELS: Record<string, string> = { open: "Open", high: "High", low: "Low", close: "Close", volume: "Volume", hl2: "(H + L)/2", hlc3: "(H + L + C)/3", ohlc4: "(O + H + L + C)/4" };

const HIST_LABELS: Record<string, string[]> = { trend: ["Positive, rising", "Positive, falling", "Negative, falling", "Negative, rising"], candle: ["Up bar", "Down bar"], sign: ["Positive", "Negative"] };

function category(c: string | undefined): ChartCategory {
  return (CHART_CATEGORIES as string[]).includes(c ?? "") ? (c as ChartCategory) : "Trend";
}

function toParam(p: IndicatorDefinition["params"][number]): ParamDef {
  switch (p.type) {
    case "source":
      return { key: p.key, label: p.label, kind: "select", options: INDICATOR_SOURCES.map((s) => SOURCE_LABELS[s] ?? s), default: Math.max(0, INDICATOR_SOURCES.indexOf(p.default as never)), min: 0, max: INDICATOR_SOURCES.length - 1 };
    case "select": {
      const options = p.options ?? [];
      return { key: p.key, label: p.label, kind: "select", options, default: Math.max(0, options.indexOf(String(p.default))), min: 0, max: Math.max(0, options.length - 1) };
    }
    case "boolean":
      return { key: p.key, label: p.label, kind: "bool", default: p.default ? 1 : 0, min: 0, max: 1 };
    default:
      return { key: p.key, label: p.label, default: Number(p.default), min: p.min ?? 0, max: p.max ?? 1000, step: p.step ?? (p.type === "integer" ? 1 : undefined) };
  }
}

/** Terminal parameters (all numbers) back to the definition's typed parameters. */
function fromParams(def: IndicatorDefinition, p: Record<string, number>): IndicatorParams {
  const out: IndicatorParams = {};
  for (const s of def.params) {
    const v = p[s.key];
    if (s.type === "source") out[s.key] = INDICATOR_SOURCES[v] ?? (s.default as string);
    else if (s.type === "select") out[s.key] = s.options?.[v] ?? (s.default as string);
    else if (s.type === "boolean") out[s.key] = v === undefined ? Boolean(s.default) : v !== 0;
    else out[s.key] = v ?? (s.default as number);
  }
  return out;
}

function input(bars: Bar[], ctx: ComputeContext): IndicatorInput {
  return {
    time: bars.map((b) => b.t),
    open: bars.map((b) => b.o),
    high: bars.map((b) => b.h),
    low: bars.map((b) => b.l),
    close: bars.map((b) => b.c),
    volume: bars.map((b) => b.v),
    intraday: ctx.intraday,
  };
}

export function adaptNative(def: IndicatorDefinition): IndicatorDef {
  // `requires` names real volume dependencies; `inputs` lists every price field for all native definitions.
  const needsVolume = (def.requires ?? []).includes("volume");
  return {
    id: def.id,
    name: def.name,
    short: def.display?.shortName ?? def.id.toUpperCase(),
    pane: def.pane,
    category: category(def.category),
    params: def.params.map(toParam),
    levels: typeof def.levels === "function" ? (p) => (def.levels as (q: IndicatorParams) => number[])(fromParams(def, p)) : def.levels,
    range: def.range,
    compute: (bars, p, ctx) => {
      const n = bars.length;
      // Index data has no volume: a volume indicator would draw a meaningless flat line, so it draws nothing.
      const noVolume = needsVolume && !bars.some((b) => b.v > 0);
      const res = noVolume ? {} : def.calculate(input(bars, ctx), fromParams(def, p));
      // Entries past the last bar are a forward projection (as with Ichimoku); the chart draws them as future values.
      const series = (key: string) => res[key] ?? new Array<number>(n).fill(Number.NaN);
      return def.outputs.map(
        (o): Output => ({
          key: o.key,
          label: o.label,
          values: series(o.key),
          color: o.color,
          style: o.type,
          width: o.width,
          hist: o.hist ? { mode: o.hist.mode, colors: o.hist.colors, labels: HIST_LABELS[o.hist.mode] } : undefined,
          fills: o.fills?.map((f) => ({ id: f.id, label: f.label, other: typeof f.with === "number" ? f.with : series(f.with), up: f.up, down: f.down, opacity: f.opacity, only: f.only })),
        }),
      );
    },
  };
}

const NATIVE = NATIVE_INDICATORS.filter((d) => !NEEDS_BENCHMARK.includes(d.id)).map((d) => adaptNative(d as IndicatorDefinition));

export const CHART_INDICATORS: IndicatorDef[] = [...INDICATORS, ...NATIVE];
export const CHART_INDICATOR_BY_ID: Record<string, IndicatorDef> = Object.fromEntries(CHART_INDICATORS.map((d) => [d.id, d]));

/** Description and data requirements per chart indicator (indicator menu, B.02.3). */
export type IndicatorInfo = { description: string; requires: string[] };
const VOLUME_IDS = new Set(INDICATORS.filter((d) => /volume|obv|vwap|mfi|ad\b|cmf|vwma|force|eom|pvt|nvi|pvi/i.test(`${d.id} ${d.name}`)).map((d) => d.id));
export const CHART_INDICATOR_INFO: Record<string, IndicatorInfo> = Object.fromEntries([
  ...INDICATORS.map((d) => [d.id, { description: `${d.name} (${d.category.toLowerCase()} indicator, ${d.pane === "overlay" ? "drawn on the price chart" : "drawn in its own pane"}).`, requires: VOLUME_IDS.has(d.id) ? ["OHLC", "volume"] : ["OHLC"] }] as const),
  ...NATIVE_INDICATORS.filter((d) => !NEEDS_BENCHMARK.includes(d.id)).map((d) => [d.id, { description: (d as IndicatorDefinition).description, requires: (d.requires ?? []).includes("volume") ? ["OHLC", "volume"] : ["OHLC"] }] as const),
]);
