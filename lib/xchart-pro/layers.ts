/**
 * Analytical layer architecture (B.03.3): 18 ordered layers. Every rendered object belongs to one layer;
 * the origin class keeps manual drawings, observed market data, model output, AI annotations and frozen
 * snapshots visually distinguishable (legend + style rules in `ORIGIN_STYLE`).
 */
export type Origin = "observed" | "manual" | "model" | "ai" | "frozen";
export type LayerDef = { id: string; order: number; label: string; origin: Origin; clip: "pane"; defaultOpacity: number };

const L = (id: string, label: string, origin: Origin, defaultOpacity = 1): Omit<LayerDef, "order" | "clip"> => ({ id, label, origin, defaultOpacity });
const DEFS = [
  L("price", "Base market-price chart", "observed"),
  L("chart-type", "Candlesticks and alternative chart types", "observed"),
  L("indicators", "Technical indicators", "model"),
  L("manual-drawings", "Manual drawings", "manual"),
  L("auto-drawings", "Automatically generated drawings", "model"),
  L("candle-patterns", "Candlestick patterns", "model"),
  L("chart-patterns", "Chart patterns", "model"),
  L("strategy-signals", "Strategy signals", "model"),
  L("volume-profiles", "Volume profiles", "observed", 0.8),
  L("oi-profiles", "Open Interest profiles", "observed", 0.8),
  L("footprint", "Footprint cells", "observed"),
  L("order-flow", "Order-flow events", "observed"),
  L("liquidity-heatmap", "Liquidity heatmaps", "observed", 0.7),
  L("gamma", "Gamma Exposure overlays", "model", 0.85),
  L("forecasts", "Statistical forecasts", "model", 0.85),
  L("risk", "Risk and position overlays", "manual"),
  L("ai", "AI-generated annotations", "ai"),
  L("frozen", "Frozen analytical snapshots", "frozen"),
];
export const LAYERS: LayerDef[] = DEFS.map((d, i) => ({ ...d, order: i, clip: "pane" }));
export type LayerId = (typeof DEFS)[number]["id"];
export const LAYER_BY_ID: Record<string, LayerDef> = Object.fromEntries(LAYERS.map((l) => [l.id, l]));

/** Style rules that keep origins distinguishable even in greyscale (line dash + label prefix). */
export const ORIGIN_STYLE: Record<Origin, { dash: number[]; prefix: string }> = {
  observed: { dash: [], prefix: "Data · " },
  manual: { dash: [], prefix: "" },
  model: { dash: [5, 3], prefix: "Model · " },
  ai: { dash: [2, 3], prefix: "AI · " },
  frozen: { dash: [8, 4], prefix: "Frozen · " },
};

export type LayerState = { visible: boolean; opacity: number };
/** Per-layer user state, sanitised (unknown ids dropped, opacity clamped). */
export function layerState(raw: unknown): Record<string, LayerState> {
  const o = raw && typeof raw === "object" ? (raw as Record<string, Partial<LayerState>>) : {};
  return Object.fromEntries(LAYERS.map((l) => {
    const r = o[l.id] ?? {};
    const op = typeof r.opacity === "number" && Number.isFinite(r.opacity) ? Math.min(1, Math.max(0, r.opacity)) : l.defaultOpacity;
    return [l.id, { visible: r.visible !== false, opacity: op }];
  }));
}

/** Items sorted bottom → top by layer, then by z within a layer. Unknown layers are rejected. */
export function sortByLayer<T extends { layer: string; z?: number }>(items: T[]): T[] {
  for (const it of items) if (!LAYER_BY_ID[it.layer]) throw new Error(`Unknown layer "${it.layer}"`);
  return [...items].sort((a, b) => LAYER_BY_ID[a.layer].order - LAYER_BY_ID[b.layer].order || (a.z ?? 0) - (b.z ?? 0));
}
