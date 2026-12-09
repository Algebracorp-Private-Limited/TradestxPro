/** Public drawing types. Points are time/price (never pixels or bar indexes), so drawings stay aligned. */
/**
 * Anchor of a drawing. `time` is a market timestamp (UTC seconds); `price` is a value on the
 * drawing's pane/scale. On price-based (derived) charts drawings use the LOGICAL domain: `logical`
 * is the derived point index and `time` records the source candle time for reference.
 */
export type DrawingPoint = { time: number; price: number; logical?: number };
/** Coordinate domain of a drawing's anchors: market time, or logical index of a derived chart. */
export type DrawingDomain = "time" | "logical";

export const DRAWING_TYPES = [
  // lines & channels
  "trendline", "horizontal-line", "vertical-line", "horizontal-ray", "ray", "extended-line", "parallel-channel", "regression-channel", "pitchfork",
  // fibonacci
  "fib-retracement", "fib-extension", "fib-timezones", "fib-fan", "fib-channel",
  // shapes & annotations
  "rectangle", "ellipse", "triangle", "polygon", "arrow", "text", "price-label", "callout",
  // measurement & trading illustrations
  "price-range", "date-range", "date-price-range", "long-position", "short-position",
] as const;
export type DrawingType = (typeof DRAWING_TYPES)[number];

export type DrawingStyle = {
  color?: string;
  lineWidth?: number;
  lineStyle?: "solid" | "dashed" | "dotted";
  fillColor?: string;
  /** 0–1 */
  fillOpacity?: number;
  textColor?: string;
  fontSize?: number;
  /** Fibonacci levels override (fractions, e.g. 0.618). */
  levels?: number[];
  extendLeft?: boolean;
  extendRight?: boolean;
  showLabels?: boolean;
  /** Line-tool statistics labels (B.04): anchor prices, anchor times, % change and bar count. */
  priceLabels?: boolean;
  timeLabels?: boolean;
  percentChange?: boolean;
  barCount?: boolean;
  /** Channel band width multiplier (σ, ATR or EWMA-σ units, by tool). */
  multiplier?: number;
  /** Quantile-channel lower quantile τ (upper = 1 − τ), in (0, 0.5). */
  quantile?: number;
  /** Fibonacci: colour per level (same order as `levels`). */
  levelColors?: string[];
  /** Fibonacci: ratios that stay defined but are not drawn. */
  hiddenLevels?: number[];
  /** Fibonacci: measure from the other anchor (0% and 100% swap). */
  reverse?: boolean;
  /** Fibonacci: show the ratio label (default true; prices follow `priceLabels`, default true for Fibonacci tools). */
  percentLabels?: boolean;
  /** Fibonacci: label position along each level. */
  labelAlign?: "left" | "center" | "right";
  /** Fibonacci: logarithmic level calculation (equal ratios = equal percentage moves; positive prices only). */
  logScale?: boolean;
  /**
   * Gann: stored price-to-time ratio, in price units per bar (the 1×1 angle rises this much per bar). Stored with the
   * drawing so angles keep their meaning on zoom, resize and scale changes; when unset, tools derive it from their anchors.
   */
  pricePerBar?: number;
  /** Look-back length in bars for tools with an internal average (ATR, EMA, efficiency ratio). */
  period?: number;
  /** Relative tolerance (0–0.5) when comparing measured ratios with a pattern's conventional definition (B.08). */
  tolerance?: number;
  /** Elliott wave degree (B.09); selects the label notation. */
  degree?: ElliottDegree;
  /** Icon name for the icon annotation (B.14); unknown names draw a neutral placeholder. */
  icon?: string;
  /** Monetary risk (B.12, position and price range tools). Illustrations only: no orders are placed. */
  accountSize?: number;
  riskPercent?: number;
  quantity?: number;
  lotSize?: number;
  tickSize?: number;
  /** Round-trip costs of the whole position in account currency, entered by the user. */
  costs?: number;
};

export type ElliottDegree = "supercycle" | "cycle" | "primary" | "intermediate" | "minor" | "minute" | "minuette";

export type DrawingSpec = {
  id?: string;
  /** Default "time". "logical" drawings belong to price-based (derived) chart types. */
  domain?: DrawingDomain;
  /** Pane the drawing lives on (default "main"). Prices are values of that pane's scale. */
  paneId?: string;
  /** Price scale of the pane the anchors refer to (default the pane's right scale). */
  scaleId?: string;
  /** A built-in tool or a tool registered on the chart (plugins). */
  type: DrawingType | (string & {});
  points: DrawingPoint[];
  style?: DrawingStyle;
  text?: string;
  locked?: boolean;
  visible?: boolean;
};

/** Serialised drawing (JSON-safe). */
export type DrawingData = Required<Pick<DrawingSpec, "id" | "type" | "points" | "locked" | "visible">> & { style: DrawingStyle; text?: string; domain?: DrawingDomain; paneId?: string; scaleId?: string };
/** Rendering/hit-testing environment given to drawing tools (see tools.ts). */
export type { ToolEnv, ToolSpec } from "./tools.ts";

export interface DrawingApi {
  readonly id: string;
  readonly type: DrawingType | (string & {});
  data(): DrawingData;
  /** Moves anchors and/or changes the text. */
  update(patch: { points?: DrawingPoint[]; text?: string }): void;
  applyOptions(style: Partial<DrawingStyle>): void;
  setVisible(v: boolean): void;
  setLocked(v: boolean): void;
  remove(): void;
}

export type DrawingEvent =
  | { type: "create"; drawing: DrawingData }
  | { type: "update"; drawing: DrawingData }
  | { type: "remove"; id: string }
  | { type: "select"; id: string | null }
  | { type: "tool"; tool: DrawingType | null };
