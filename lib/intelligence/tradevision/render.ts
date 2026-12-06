// Draws a validated TradeVision chart spec on an XChart chart (4.1A.4.7). Pure TypeScript (no React), so the same
// code runs in the TradeVision page and in the browser tests against the real XChart engine.
//
// Every element kind in the contract is consumed: levels (price lines), zones (rectangles), markers, registry
// indicators (computed by XChart itself) and precomputed series (line series on the main pane or their own pane).
// Nothing in a spec is evaluated as code; values were checked by validateChartSpec before they reach here.
import type { ChartApi, IndicatorApi, PriceLineApi, SeriesApi } from "../../xchart-sdk/index.ts";
import type { Element } from "./spec.ts";

export type Layer = { key: string; label: string; match: (e: Element) => boolean; color: string };

/** Layer groups the workspace can toggle. */
export const LAYERS: Layer[] = [
  { key: "sr", label: "Support / resistance", match: (e) => e.kind === "level" && (e.role === "support" || e.role === "resistance"), color: "#94a3b8" },
  { key: "zones", label: "Demand / supply zones", match: (e) => e.kind === "zone" && (e.role === "demand" || e.role === "supply"), color: "#22c55e" },
  { key: "range", label: "Volatility range", match: (e) => e.kind === "zone" && e.role === "expected-move", color: "#38bdf8" },
  { key: "plan", label: "Trade plan", match: (e) => e.id.startsWith("plan-"), color: "#f59e0b" },
  { key: "patterns", label: "Chart patterns (engine)", match: (e) => e.id.startsWith("pat-"), color: "#a78bfa" },
  { key: "stat", label: "Statistical levels", match: (e) => e.kind === "level" && e.role === "statistical", color: "#2dd4bf" },
  { key: "ai", label: "AI levels", match: (e) => e.source === "ai", color: "#c084fc" },
  { key: "last", label: "Last close", match: (e) => e.kind === "level" && e.role === "last-close", color: "#e2e8f0" },
  { key: "ind", label: "Indicators", match: (e) => e.kind === "indicator" || e.kind === "series", color: "#f472b6" },
];
export const ROLE_COLOR: Record<string, string> = {
  support: "#22c55e", resistance: "#ef4444", stop: "#ef4444", target: "#22c55e", entry: "#f59e0b", demand: "#22c55e", supply: "#ef4444",
  "expected-move": "#38bdf8", "last-close": "#e2e8f0", confirmation: "#a78bfa", invalidation: "#ef4444", pattern: "#a78bfa", statistical: "#2dd4bf",
};

export type Drawn = { lines: PriceLineApi[]; indicators: IndicatorApi[]; series: SeriesApi<"line">[]; skipped: { id: string; reason: string }[] };

/** Removes what a previous drawSpec call added. */
export function clearSpec(chart: ChartApi, candles: SeriesApi<"candlestick">, d: Drawn | null) {
  if (!d) return;
  for (const l of d.lines) candles.removePriceLine(l);
  for (const i of d.indicators) chart.removeIndicator(i);
  for (const s of d.series) s.remove();
  chart.clearDrawings();
  candles.setMarkers([]);
}

export function drawSpec(chart: ChartApi, candles: SeriesApi<"candlestick">, elements: Element[], visible: Record<string, boolean>, lastTime: number): Drawn {
  const d: Drawn = { lines: [], indicators: [], series: [], skipped: [] };
  const shown = elements.filter((e) => LAYERS.some((L) => L.match(e) && visible[L.key] !== false));
  for (const e of shown) {
    const color = e.source === "ai" ? "#c084fc" : ROLE_COLOR["role" in e ? e.role : ""] ?? "#94a3b8";
    if (e.kind === "level") {
      const dashed = ["support", "resistance", "confirmation", "invalidation", "statistical"].includes(e.role);
      d.lines.push(candles.createPriceLine({ price: e.price, title: e.label.slice(0, 32), color, lineStyle: dashed ? "dashed" : "solid", axisLabelVisible: true }));
    } else if (e.kind === "indicator") {
      // Only registry ids pass the spec validator; a failing indicator must not break the chart.
      try { d.indicators.push(chart.addIndicator(e.indicator, { ...e.params })); } catch (err) { d.skipped.push({ id: e.id, reason: (err as Error).message }); }
    } else if (e.kind === "series") {
      try {
        const s = chart.addLineSeries({ color: "#f472b6", lineWidth: 2, pane: e.pane, title: e.label.slice(0, 24), lastValueVisible: true });
        s.setData(e.points.filter((p): p is [number, number] => p[1] !== null).map(([time, value]) => ({ time, value })));
        d.series.push(s);
      } catch (err) {
        d.skipped.push({ id: e.id, reason: (err as Error).message });
      }
    } else if (e.kind === "zone") {
      chart.addDrawing({ type: "rectangle", points: [{ time: e.from, price: e.high }, { time: e.to ?? lastTime, price: e.low }], style: { color, fillColor: color, fillOpacity: 0.12, lineWidth: 1, extendRight: e.to === null }, text: e.label.slice(0, 40), locked: true });
    }
  }
  candles.setMarkers(shown.flatMap((e) => (e.kind === "marker" ? [{ time: e.time, position: e.position, shape: e.shape, text: e.label.slice(0, 12) }] : [])));
  return d;
}
