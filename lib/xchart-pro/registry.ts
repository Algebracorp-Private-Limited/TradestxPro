/**
 * Drawing tool registry (B.03.1). One definition per DISTINCT tool, layered over the single SDK drawing engine
 * (lib/xchart-sdk/drawings): render and hit-test come from the engine's TOOLS table; this file adds the
 * metadata the workspace, persistence, alerts and AI contracts need. Aliases and presets are not registered
 * as separate tools.
 */
import { TOOLS, type ToolSpec } from "../xchart-sdk/drawings/tools.ts";
import type { DrawingStyle } from "../xchart-sdk/drawings/types.ts";
import type { DataCapability } from "./contracts/market-data.ts";
import { LINE_TOOLS } from "./tools/lines.ts";
import { CHANNEL_TOOLS } from "./tools/channels.ts";
import { FIB_TOOLS } from "./tools/fib.ts";
import { PITCHFORK_TOOLS } from "./tools/pitchfork.ts";
import { GANN_TOOLS } from "./tools/gann.ts";
import { PATTERN_TOOLS } from "./tools/patterns.ts";
import { ELLIOTT_TOOLS } from "./tools/elliott.ts";
import { FORECAST_TOOLS } from "./tools/forecast.ts";
import { VOLUME_TOOLS } from "./tools/volume.ts";
import { SHAPE_TOOLS } from "./tools/shapes.ts";
import { ANNOTATION_TOOLS } from "./tools/annotations.ts";

/** Every tool the single drawing engine can render: SDK built-ins plus XChart PRO tool packs (registered via registerTool). */
export const PRO_TOOLS: Readonly<Record<string, ToolSpec>> = { ...TOOLS, ...LINE_TOOLS, ...CHANNEL_TOOLS, ...FIB_TOOLS, ...PITCHFORK_TOOLS, ...GANN_TOOLS, ...PATTERN_TOOLS, ...ELLIOTT_TOOLS, ...FORECAST_TOOLS, ...VOLUME_TOOLS, ...SHAPE_TOOLS, ...ANNOTATION_TOOLS };

export type ToolCategory = "lines" | "channels" | "fibonacci" | "pitchfork" | "gann" | "patterns" | "elliott" | "cycles" | "forecasting" | "volume" | "shapes" | "annotations" | "measurement" | "position" | "analytics";

/**
 * How a tool's meaning depends on the price scale:
 *  - "price-time": anchors are prices and times only; identical meaning on linear, log and percent scales.
 *  - "screen-geometry": the drawn shape (circle, arc, angle) is a screen-space construction from price/time anchors;
 *    its visual angle changes with zoom/scale, so it is documented as visual, not analytical.
 *  - "log-aware": computes levels from prices and offers a log calculation option.
 *  - "price-per-bar": uses an explicit stored price-to-time ratio (Gann) so its meaning does not change on zoom.
 */
export type ScaleSemantics = "price-time" | "screen-geometry" | "log-aware" | "price-per-bar";
export type AlertCapability = "cross" | "touch" | "enter-zone" | "exit-zone" | "breakout" | "breakdown" | "retest";

export type ToolDefinition = {
  id: string;
  name: string;
  category: ToolCategory;
  /** Icon id in components/chart/pro/icons.tsx (original artwork). */
  icon: string;
  anchors: number | "multi" | "freehand";
  coordinateSystem: "time-price";
  geometry: string;
  editing: { move: boolean; anchorEdit: boolean; rotate: false | "via-anchors"; text: boolean };
  serialization: { schema: "xchart.drawing"; version: 2 };
  defaultStyle: DrawingStyle;
  styleKeys: (keyof DrawingStyle)[];
  scale: ScaleSemantics;
  supportedScales: ("linear" | "log" | "percent")[];
  requires: DataCapability[];
  alerts: AlertCapability[];
  version: number;
  /** Package that delivered it. */
  package: string;
  render: ToolSpec["render"];
  hitTest: ToolSpec["hit"];
};

type Meta = Omit<ToolDefinition, "id" | "anchors" | "coordinateSystem" | "serialization" | "render" | "hitTest" | "editing" | "version" | "supportedScales" | "styleKeys"> &
  Partial<Pick<ToolDefinition, "editing" | "supportedScales" | "styleKeys" | "version">>;

const LINE_KEYS: (keyof DrawingStyle)[] = ["color", "lineWidth", "lineStyle", "extendLeft", "extendRight", "showLabels", "priceLabels", "timeLabels", "percentChange", "barCount"];
const CHANNEL_KEYS: (keyof DrawingStyle)[] = ["color", "lineWidth", "lineStyle", "fillOpacity", "levels", "extendLeft", "extendRight", "showLabels", "priceLabels"];
const STAT_KEYS: (keyof DrawingStyle)[] = [...CHANNEL_KEYS, "multiplier"];
/** Fibonacci level settings: ratios (add/remove/custom ±), per-level colour, visibility, reverse, labels, alignment, fill, extension, log. */
const FIB_KEYS: (keyof DrawingStyle)[] = ["color", "lineWidth", "lineStyle", "levels", "levelColors", "hiddenLevels", "reverse", "priceLabels", "percentLabels", "labelAlign", "extendLeft", "extendRight", "showLabels", "fillOpacity", "logScale"];
const FIB_GEO_KEYS: (keyof DrawingStyle)[] = ["color", "lineWidth", "lineStyle", "levels", "levelColors", "hiddenLevels", "showLabels"];
/** Pitchfork: levels (median 0, tines ±1, internal / warning lines), per-level colour and visibility, extensions, labels, fill. */
const FORK_KEYS: (keyof DrawingStyle)[] = ["color", "lineWidth", "lineStyle", "levels", "levelColors", "hiddenLevels", "extendLeft", "extendRight", "showLabels", "priceLabels", "fillOpacity"];
/** Gann: stored price-to-time ratio, angle/level list, colours, labels, fill, extension. */
const GANN_KEYS: (keyof DrawingStyle)[] = ["color", "lineWidth", "lineStyle", "levels", "levelColors", "hiddenLevels", "pricePerBar", "showLabels", "priceLabels"];
/** Manual patterns: labels, fill, ratio tolerance against the conventional definition, extension of neckline / boundaries. */
const PATTERN_KEYS: (keyof DrawingStyle)[] = ["color", "lineWidth", "lineStyle", "fillOpacity", "showLabels", "tolerance"];
/** Elliott waves: wave degree (label notation), labels. Cycles: extension and labels. */
const ELLIOTT_KEYS: (keyof DrawingStyle)[] = ["color", "lineWidth", "lineStyle", "showLabels", "fontSize", "degree"];
const CYCLE_KEYS: (keyof DrawingStyle)[] = ["color", "lineWidth", "lineStyle", "showLabels", "extendLeft", "extendRight"];
/** Forecasting: labels; projection ratios; cone horizon (period) and band coverages (levels). */
const FORECAST_KEYS: (keyof DrawingStyle)[] = ["color", "lineWidth", "lineStyle", "showLabels"];
/** Volume profile: rows (period), colours (up = color, down = fillColor), opacity, labels. */
/** Monetary risk settings (B.12) for the position tools and price range. */
const RISK_KEYS: (keyof DrawingStyle)[] = ["accountSize", "riskPercent", "quantity", "lotSize", "tickSize", "costs"];
const PROFILE_KEYS: (keyof DrawingStyle)[] = ["color", "fillColor", "fillOpacity", "lineWidth", "showLabels", "period"];
const SHAPE_KEYS: (keyof DrawingStyle)[] = ["color", "lineWidth", "lineStyle", "fillColor", "fillOpacity"];
const STROKE_KEYS: (keyof DrawingStyle)[] = ["color", "lineWidth", "lineStyle"];
const BRUSH_KEYS: (keyof DrawingStyle)[] = ["color", "lineWidth"];
const MARK_KEYS: (keyof DrawingStyle)[] = ["color", "fontSize"];
const TEXT_KEYS: (keyof DrawingStyle)[] = ["color", "textColor", "fillColor", "fontSize"];
const NOTE_KEYS: (keyof DrawingStyle)[] = ["color", "textColor", "fillColor", "fillOpacity", "fontSize"];
const ALL_SCALES: ToolDefinition["supportedScales"] = ["linear", "log", "percent"];

/** Metadata for the 27 built-in engine tools (B.03 baseline). Later packages add theirs via `defineTools`. */
const BUILTIN_META: Record<string, Meta> = {
  trendline: { name: "Trend line", category: "lines", icon: "trendline", geometry: "segment between two anchors", defaultStyle: { lineWidth: 1.5 }, styleKeys: LINE_KEYS, scale: "price-time", requires: ["ohlcv"], alerts: ["cross", "touch"], package: "SDK" },
  "horizontal-line": { name: "Horizontal line", category: "lines", icon: "horizontal-line", geometry: "constant price across the pane", defaultStyle: {}, styleKeys: LINE_KEYS, scale: "price-time", requires: ["ohlcv"], alerts: ["cross", "touch"], package: "SDK" },
  "vertical-line": { name: "Vertical line", category: "lines", icon: "vertical-line", geometry: "constant time across the pane", defaultStyle: {}, styleKeys: LINE_KEYS, scale: "price-time", requires: ["ohlcv"], alerts: [], package: "SDK" },
  "horizontal-ray": { name: "Horizontal ray", category: "lines", icon: "horizontal-ray", geometry: "constant price from an anchor to the right", defaultStyle: {}, styleKeys: LINE_KEYS, scale: "price-time", requires: ["ohlcv"], alerts: ["cross", "touch"], package: "SDK" },
  ray: { name: "Ray", category: "lines", icon: "ray", geometry: "half-line through two anchors", defaultStyle: {}, styleKeys: LINE_KEYS, scale: "price-time", requires: ["ohlcv"], alerts: ["cross", "touch"], package: "SDK" },
  "extended-line": { name: "Extended line", category: "lines", icon: "extended-line", geometry: "infinite line through two anchors", defaultStyle: {}, styleKeys: LINE_KEYS, scale: "price-time", requires: ["ohlcv"], alerts: ["cross", "touch"], package: "SDK" },
  arrow: { name: "Arrow", category: "annotations", icon: "arrow", geometry: "segment with arrow head", defaultStyle: {}, styleKeys: LINE_KEYS, scale: "price-time", requires: ["ohlcv"], alerts: [], package: "SDK" },
  "parallel-channel": { name: "Parallel channel", category: "channels", icon: "parallel-channel", geometry: "base segment plus parallel offset through a third anchor", defaultStyle: { fillOpacity: 0.08 }, styleKeys: CHANNEL_KEYS, scale: "price-time", requires: ["ohlcv"], alerts: ["breakout", "breakdown", "enter-zone", "exit-zone"], package: "SDK" },
  "regression-channel": { name: "Regression channel", category: "channels", icon: "regression-channel", geometry: "OLS fit of closes between anchors ± k population standard deviations of residuals (k = multiplier, default 2)", defaultStyle: { fillOpacity: 0.08 }, styleKeys: STAT_KEYS, scale: "price-time", requires: ["ohlcv"], alerts: ["breakout", "breakdown"], package: "SDK" },
  pitchfork: { name: "Andrews pitchfork", category: "pitchfork", icon: "pitchfork", geometry: "median from A through the midpoint of B–C with parallels through B and C, in bar–price space", defaultStyle: {}, styleKeys: FORK_KEYS, scale: "price-time", requires: ["ohlcv"], alerts: ["cross", "breakout", "breakdown"], package: "SDK" },
  "fib-retracement": { name: "Fib retracement", category: "fibonacci", icon: "fib-retracement", geometry: "price levels b − (b − a)·r", defaultStyle: {}, styleKeys: FIB_KEYS, scale: "log-aware", requires: ["ohlcv"], alerts: ["cross", "touch"], package: "SDK" },
  "fib-extension": { name: "Trend-based Fib extension", category: "fibonacci", icon: "fib-extension", geometry: "levels c + (b − a)·r from three anchors", defaultStyle: {}, styleKeys: FIB_KEYS.filter((k) => k !== "reverse"), scale: "log-aware", requires: ["ohlcv"], alerts: ["cross", "touch"], package: "SDK" },
  "fib-timezones": { name: "Fib time zones", category: "fibonacci", icon: "fib-timezones", geometry: "vertical lines at Fibonacci bar counts from an anchor", defaultStyle: {}, styleKeys: LINE_KEYS, scale: "price-time", requires: ["ohlcv"], alerts: [], package: "SDK" },
  "fib-fan": { name: "Fib speed resistance fan", category: "fibonacci", icon: "fib-fan", geometry: "rays from an anchor through Fibonacci price fractions at the second anchor's time", defaultStyle: {}, styleKeys: [...FIB_GEO_KEYS, "reverse", "percentLabels"], scale: "price-time", requires: ["ohlcv"], alerts: ["cross"], package: "SDK" },
  "fib-channel": { name: "Fib channel", category: "fibonacci", icon: "fib-channel", geometry: "base segment with parallels at Fibonacci multiples of the third anchor's offset", defaultStyle: {}, styleKeys: [...FIB_GEO_KEYS, "reverse", "percentLabels", "extendLeft", "extendRight"], scale: "price-time", requires: ["ohlcv"], alerts: ["cross"], package: "SDK" },
  rectangle: { name: "Rectangle", category: "shapes", icon: "rectangle", geometry: "time-price box", defaultStyle: { fillOpacity: 0.12 }, styleKeys: SHAPE_KEYS, scale: "price-time", requires: ["ohlcv"], alerts: ["enter-zone", "exit-zone"], package: "SDK" },
  ellipse: { name: "Ellipse", category: "shapes", icon: "ellipse", geometry: "ellipse inscribed in a time-price box", defaultStyle: { fillOpacity: 0.12 }, styleKeys: SHAPE_KEYS, scale: "screen-geometry", requires: ["ohlcv"], alerts: [], package: "SDK" },
  triangle: { name: "Triangle", category: "shapes", icon: "triangle", geometry: "three-anchor polygon", defaultStyle: { fillOpacity: 0.12 }, styleKeys: SHAPE_KEYS, scale: "price-time", requires: ["ohlcv"], alerts: [], package: "SDK" },
  polygon: { name: "Polygon", category: "shapes", icon: "polygon", geometry: "3–64 anchor polygon", defaultStyle: { fillOpacity: 0.12 }, styleKeys: SHAPE_KEYS, scale: "price-time", requires: ["ohlcv"], alerts: [], package: "SDK" },
  text: { name: "Text", category: "annotations", icon: "text", geometry: "text at an anchor", defaultStyle: {}, styleKeys: TEXT_KEYS, scale: "price-time", requires: ["ohlcv"], alerts: [], package: "SDK", editing: { move: true, anchorEdit: true, rotate: false, text: true } },
  "price-label": { name: "Price label", category: "annotations", icon: "price-label", geometry: "boxed price at an anchor", defaultStyle: {}, styleKeys: TEXT_KEYS, scale: "price-time", requires: ["ohlcv"], alerts: [], package: "SDK" },
  callout: { name: "Callout", category: "annotations", icon: "callout", geometry: "text box with a pointer", defaultStyle: {}, styleKeys: TEXT_KEYS, scale: "price-time", requires: ["ohlcv"], alerts: [], package: "SDK", editing: { move: true, anchorEdit: true, rotate: false, text: true } },
  "price-range": { name: "Price range", category: "measurement", icon: "price-range", geometry: "price difference and percent between anchors, in ticks and money for a quantity when set", defaultStyle: { fillOpacity: 0.1 }, styleKeys: [...SHAPE_KEYS, "quantity", "tickSize"], scale: "price-time", requires: ["ohlcv"], alerts: [], package: "SDK" },
  "date-range": { name: "Date range", category: "measurement", icon: "date-range", geometry: "bar count and duration between anchors", defaultStyle: { fillOpacity: 0.1 }, styleKeys: SHAPE_KEYS, scale: "price-time", requires: ["ohlcv"], alerts: [], package: "SDK" },
  "date-price-range": { name: "Date and price range", category: "measurement", icon: "date-price-range", geometry: "price and time difference between anchors", defaultStyle: { fillOpacity: 0.1 }, styleKeys: SHAPE_KEYS, scale: "price-time", requires: ["ohlcv"], alerts: [], package: "SDK" },
  "long-position": { name: "Long position", category: "position", icon: "long-position", geometry: "entry, target and stop with risk/reward; optional sizing from account size and risk % (lots, tick size, costs) and the outcome on bars after entry (target, stop, gap fills, ambiguous bars) (illustration; no orders)", defaultStyle: {}, styleKeys: [...SHAPE_KEYS, ...RISK_KEYS], scale: "price-time", requires: ["ohlcv"], alerts: ["cross"], package: "SDK" },
  "short-position": { name: "Short position", category: "position", icon: "short-position", geometry: "entry, target and stop with risk/reward; optional sizing from account size and risk % (lots, tick size, costs) and the outcome on bars after entry (target, stop, gap fills, ambiguous bars) (illustration; no orders)", defaultStyle: {}, styleKeys: [...SHAPE_KEYS, ...RISK_KEYS], scale: "price-time", requires: ["ohlcv"], alerts: ["cross"], package: "SDK" },
};

/** B.04 trendline tool pack. */
const PRO_META: Record<string, Meta> = {
  xabcd: { name: "XABCD pattern", category: "patterns", icon: "xabcd", geometry: "five alternating anchors; AB/XA, BC/AB, CD/BC, AD/XA compared with the Gartley, Bat, Butterfly, Crab and Deep Crab ratio definitions", defaultStyle: { fillOpacity: 0.1 }, styleKeys: PATTERN_KEYS, scale: "price-time", requires: ["ohlcv"], alerts: [], package: "B.08" },
  cypher: { name: "Cypher pattern", category: "patterns", icon: "cypher", geometry: "five anchors; AB/XA, XC/XA (C beyond A) and D's retracement of XC compared with the Cypher definition", defaultStyle: { fillOpacity: 0.1 }, styleKeys: PATTERN_KEYS, scale: "price-time", requires: ["ohlcv"], alerts: [], package: "B.08" },
  abcd: { name: "ABCD pattern", category: "patterns", icon: "abcd", geometry: "four alternating anchors; BC/AB, CD/BC, price and time CD/AB (AB=CD and 1.272 / 1.618 alternates)", defaultStyle: {}, styleKeys: PATTERN_KEYS, scale: "price-time", requires: ["ohlcv"], alerts: [], package: "B.08" },
  "three-drives": { name: "Three drives pattern", category: "patterns", icon: "three-drives", geometry: "six alternating anchors; corrections as retracements of the prior drive, drives as extensions of the prior correction, time symmetry", defaultStyle: {}, styleKeys: PATTERN_KEYS, scale: "price-time", requires: ["ohlcv"], alerts: [], package: "B.08" },
  "head-shoulders": { name: "Head and shoulders", category: "patterns", icon: "head-shoulders", geometry: "seven anchors; bar–price neckline through the two neckline points, height at the head, conventional measured move from the neckline", defaultStyle: { fillOpacity: 0.08 }, styleKeys: [...PATTERN_KEYS, "extendLeft", "extendRight"], scale: "price-time", requires: ["ohlcv"], alerts: ["cross"], package: "B.08" },
  "triangle-pattern": { name: "Triangle pattern", category: "patterns", icon: "triangle-pattern", geometry: "four alternating anchors; bar–price upper and lower boundaries, classification (ascending, descending, symmetrical, wedges, expanding) and apex", defaultStyle: { fillOpacity: 0.08 }, styleKeys: [...PATTERN_KEYS, "extendLeft", "extendRight"], scale: "price-time", requires: ["ohlcv"], alerts: ["breakout", "breakdown"], package: "B.08" },
  "elliott-impulse": { name: "Elliott impulse wave", category: "elliott", icon: "elliott-impulse", geometry: "six anchors 0–5; checks the impulse rules (wave 2 within wave 1, wave 3 not shortest and beyond wave 1, no wave 4 overlap) and reports wave ratios and the extended wave", defaultStyle: {}, styleKeys: ELLIOTT_KEYS, scale: "price-time", requires: ["ohlcv"], alerts: [], package: "B.09" },
  "elliott-correction": { name: "Elliott correction wave (ABC)", category: "elliott", icon: "elliott-correction", geometry: "four anchors 0–A–B–C; B's retracement of A and C's extent classify zigzag, regular / expanded / running flat with documented thresholds", defaultStyle: {}, styleKeys: ELLIOTT_KEYS, scale: "price-time", requires: ["ohlcv"], alerts: [], package: "B.09" },
  "elliott-triangle": { name: "Elliott triangle wave (ABCDE)", category: "elliott", icon: "elliott-triangle", geometry: "six anchors 0–A–B–C–D–E; A–C and B–D boundaries, contracting / expanding / barrier, wave-length progression and E inside A–C", defaultStyle: {}, styleKeys: ELLIOTT_KEYS, scale: "price-time", requires: ["ohlcv"], alerts: [], package: "B.09" },
  "elliott-double-combo": { name: "Elliott double combination (WXY)", category: "elliott", icon: "elliott-double-combo", geometry: "four anchors 0–W–X–Y; X retracement of W, Y/W and net progress", defaultStyle: {}, styleKeys: ELLIOTT_KEYS, scale: "price-time", requires: ["ohlcv"], alerts: [], package: "B.09" },
  "elliott-triple-combo": { name: "Elliott triple combination (WXYXZ)", category: "elliott", icon: "elliott-triple-combo", geometry: "six anchors 0–W–X–Y–X–Z; X retracements, Y/W and Z/W and net progress", defaultStyle: {}, styleKeys: ELLIOTT_KEYS, scale: "price-time", requires: ["ohlcv"], alerts: [], package: "B.09" },
  "cyclic-lines": { name: "Cyclic lines", category: "cycles", icon: "cyclic-lines", geometry: "vertical lines every |bars anchor 1→2| trading bars from anchor 1 (whole bars), to the right edge or one period", defaultStyle: {}, styleKeys: CYCLE_KEYS, scale: "price-time", requires: ["ohlcv"], alerts: [], package: "B.09" },
  "time-cycles": { name: "Time cycles", category: "cycles", icon: "time-cycles", geometry: "arcs between successive cycle times (period = bars anchor 1→2) on anchor 1's price; arc height is visual", defaultStyle: {}, styleKeys: CYCLE_KEYS, scale: "screen-geometry", requires: ["ohlcv"], alerts: [], package: "B.09" },
  "sine-line": { name: "Sine line", category: "cycles", icon: "sine-line", geometry: "price-space sine through two extremes: mid + amp·cos(π·bars/h), half period h = bars anchor 1→2", defaultStyle: {}, styleKeys: CYCLE_KEYS, scale: "price-time", requires: ["ohlcv"], alerts: [], package: "B.09" },
  forecast: { name: "Forecast", category: "forecasting", icon: "forecast", geometry: "source bar to a target price and time; evaluated on bars printed after the source: reached (high/low touches the target), not reached by the target time, or pending; max adverse move", defaultStyle: {}, styleKeys: FORECAST_KEYS, scale: "price-time", requires: ["ohlcv"], alerts: [], package: "B.10" },
  projection: { name: "Projection", category: "forecasting", icon: "projection", geometry: "measured move C + r·(B − A) in price and bars, r from the level list (default 1); a convention, not a forecast", defaultStyle: {}, styleKeys: [...FORECAST_KEYS, "levels"], scale: "price-time", requires: ["ohlcv"], alerts: [], package: "B.10" },
  "bar-pattern": { name: "Bar pattern", category: "forecasting", icon: "bar-pattern", geometry: "hypothetical copy of the real bars between anchors 1 and 2, placed at anchor 3 and scaled multiplicatively (keeps % moves); labelled as not market data", defaultStyle: {}, styleKeys: FORECAST_KEYS, scale: "price-time", requires: ["ohlcv"], alerts: [], package: "B.10" },
  "scenario-path": { name: "Scenario path", category: "forecasting", icon: "scenario-path", geometry: "hypothetical path through 3–64 points with per-leg % change; labelled as not market data", defaultStyle: {}, styleKeys: FORECAST_KEYS, scale: "price-time", requires: ["ohlcv"], alerts: [], package: "B.10" },
  "volatility-cone": { name: "Volatility cone", category: "forecasting", icon: "volatility-cone", geometry: "empirical quantiles of 1…h-bar log returns over the 500 bars up to the anchor, applied to the anchor close; bands at the level coverages (default 50/80/95%)", defaultStyle: { fillOpacity: 0.08 }, styleKeys: [...FORECAST_KEYS, "period", "levels", "fillOpacity"], scale: "price-time", requires: ["ohlcv"], alerts: [], package: "B.10" },
  "fixed-range-profile": { name: "Fixed range volume profile", category: "volume", icon: "fixed-range-profile", geometry: "volume by price rows between two anchors, each bar's volume spread uniformly over its high–low range (OHLCV approximation); POC, 70% value area (VAH/VAL), up/down split by bar direction", defaultStyle: {}, styleKeys: PROFILE_KEYS, scale: "price-time", requires: ["ohlcv", "volume"], alerts: [], package: "B.11" },
  "anchored-profile": { name: "Anchored volume profile", category: "volume", icon: "anchored-profile", geometry: "the fixed range profile from the anchor to the last loaded bar (a preset, not counted separately)", defaultStyle: {}, styleKeys: PROFILE_KEYS, scale: "price-time", requires: ["ohlcv", "volume"], alerts: [], package: "B.11" },
  "anchored-vwap": { name: "Anchored VWAP", category: "volume", icon: "anchored-vwap", geometry: "VWAP of typical price from the anchor to the last loaded bar ± k volume-weighted σ (the B.05 VWAP channel calculation; not counted separately)", defaultStyle: { multiplier: 1, fillOpacity: 0.05 }, styleKeys: [...STAT_KEYS], scale: "price-time", requires: ["ohlcv", "volume"], alerts: [], package: "B.11" },
  "rotated-rectangle": { name: "Rotated rectangle", category: "shapes", icon: "rotated-rectangle", geometry: "parallelogram A, B, C, D = A + C − B in bar–price space (a rectangle on screen when the sides are drawn perpendicular)", defaultStyle: { fillOpacity: 0.12 }, styleKeys: SHAPE_KEYS, scale: "price-time", requires: ["ohlcv"], alerts: [], package: "B.13" },
  circle: { name: "Circle", category: "shapes", icon: "circle", geometry: "centre anchor and a point on the circumference; radius is the screen distance (screen geometry)", defaultStyle: { fillOpacity: 0.12 }, styleKeys: SHAPE_KEYS, scale: "screen-geometry", requires: ["ohlcv"], alerts: [], package: "B.13" },
  polyline: { name: "Polyline", category: "shapes", icon: "polyline", geometry: "open chain of 3–64 bar–price anchors (double click to finish)", defaultStyle: {}, styleKeys: STROKE_KEYS, scale: "price-time", requires: ["ohlcv"], alerts: [], package: "B.13" },
  path: { name: "Path", category: "shapes", icon: "path", geometry: "polyline with an arrow head on the last segment (a variant, not counted separately)", defaultStyle: {}, styleKeys: STROKE_KEYS, scale: "price-time", requires: ["ohlcv"], alerts: [], package: "B.13" },
  arc: { name: "Arc", category: "shapes", icon: "arc", geometry: "circular arc from start to end through a third anchor (screen geometry; straight segment when collinear)", defaultStyle: {}, styleKeys: STROKE_KEYS, scale: "screen-geometry", requires: ["ohlcv"], alerts: [], package: "B.13" },
  curve: { name: "Curve", category: "shapes", icon: "curve", geometry: "quadratic Bézier: start, end, control (bar–price space)", defaultStyle: {}, styleKeys: STROKE_KEYS, scale: "price-time", requires: ["ohlcv"], alerts: [], package: "B.13" },
  "double-curve": { name: "Double curve", category: "shapes", icon: "double-curve", geometry: "cubic Bézier: start, control 1, control 2, end (bar–price space)", defaultStyle: {}, styleKeys: STROKE_KEYS, scale: "price-time", requires: ["ohlcv"], alerts: [], package: "B.13" },
  brush: { name: "Brush", category: "shapes", icon: "brush", geometry: "freehand stroke sampled at ≥1.5 px, simplified (Ramer–Douglas–Peucker) to ≤512 bar–price points", defaultStyle: {}, styleKeys: BRUSH_KEYS, scale: "price-time", requires: ["ohlcv"], alerts: [], package: "B.13" },
  highlighter: { name: "Highlighter", category: "shapes", icon: "highlighter", geometry: "brush stroke, wide and translucent (a preset, not counted separately)", defaultStyle: { color: "#facc15", lineWidth: 2 }, styleKeys: BRUSH_KEYS, scale: "price-time", requires: ["ohlcv"], alerts: [], package: "B.13" },
  "arrow-marker": { name: "Arrow marker", category: "shapes", icon: "arrow-marker", geometry: "filled arrow from tail to tip anchor (screen geometry)", defaultStyle: { fillOpacity: 0.85 }, styleKeys: ["color", "fillColor", "fillOpacity", "lineWidth"], scale: "screen-geometry", requires: ["ohlcv"], alerts: [], package: "B.13" },
  "arrow-up": { name: "Arrow mark up", category: "shapes", icon: "arrow-up", geometry: "one-anchor upward arrow whose tip touches the anchor price", defaultStyle: { color: "#16a34a" }, styleKeys: MARK_KEYS, scale: "screen-geometry", requires: ["ohlcv"], alerts: [], package: "B.13" },
  "arrow-down": { name: "Arrow mark down", category: "shapes", icon: "arrow-down", geometry: "one-anchor downward arrow (the up mark mirrored; not counted separately)", defaultStyle: { color: "#dc2626" }, styleKeys: MARK_KEYS, scale: "screen-geometry", requires: ["ohlcv"], alerts: [], package: "B.13" },
  note: { name: "Note", category: "annotations", icon: "note", geometry: "pin at the anchor with a word-wrapped text box (≤ 8 lines, ellipsis when cut)", defaultStyle: {}, styleKeys: NOTE_KEYS, scale: "price-time", requires: ["ohlcv"], alerts: [], editing: { move: true, anchorEdit: true, rotate: false, text: true }, package: "B.14" },
  "price-note": { name: "Price note", category: "annotations", icon: "price-note", geometry: "leader line from a price anchor to a label showing that anchor's price and optional text", defaultStyle: {}, styleKeys: NOTE_KEYS, scale: "price-time", requires: ["ohlcv"], alerts: [], editing: { move: true, anchorEdit: true, rotate: false, text: true }, package: "B.14" },
  comment: { name: "Comment", category: "annotations", icon: "comment", geometry: "speech bubble whose tail points at the anchor", defaultStyle: {}, styleKeys: NOTE_KEYS, scale: "price-time", requires: ["ohlcv"], alerts: [], editing: { move: true, anchorEdit: true, rotate: false, text: true }, package: "B.14" },
  signpost: { name: "Signpost", category: "annotations", icon: "signpost", geometry: "post from the anchor bar's high (anchor at or above the bar midpoint) or low, 40 px to a sign with text", defaultStyle: {}, styleKeys: NOTE_KEYS, scale: "price-time", requires: ["ohlcv"], alerts: [], editing: { move: true, anchorEdit: true, rotate: false, text: true }, package: "B.14" },
  flag: { name: "Flag mark", category: "annotations", icon: "flag", geometry: "pole on the anchor with a pennant; optional text", defaultStyle: {}, styleKeys: MARK_KEYS, scale: "screen-geometry", requires: ["ohlcv"], alerts: [], editing: { move: true, anchorEdit: true, rotate: false, text: true }, package: "B.14" },
  icon: { name: "Icon", category: "annotations", icon: "icon", geometry: "one icon from an original 24-icon set at the anchor (icon choices are not counted separately)", defaultStyle: { icon: "star" }, styleKeys: ["color", "fontSize", "icon"], scale: "screen-geometry", requires: ["ohlcv"], alerts: [], editing: { move: true, anchorEdit: true, rotate: false, text: true }, package: "B.14" },
  emoji: { name: "Emoji", category: "annotations", icon: "emoji", geometry: "one Unicode emoji at the anchor, drawn by the system emoji font", defaultStyle: {}, styleKeys: ["fontSize"], scale: "screen-geometry", requires: ["ohlcv"], alerts: [], editing: { move: true, anchorEdit: true, rotate: false, text: true }, package: "B.14" },
  "schiff-pitchfork": { name: "Schiff pitchfork", category: "pitchfork", icon: "schiff-pitchfork", geometry: "median from the price midpoint of A–B (at A's bar) through the midpoint of B–C; tines through B and C", defaultStyle: {}, styleKeys: FORK_KEYS, scale: "price-time", requires: ["ohlcv"], alerts: ["cross", "breakout", "breakdown"], package: "B.07" },
  "modified-schiff-pitchfork": { name: "Modified Schiff pitchfork", category: "pitchfork", icon: "modified-schiff-pitchfork", geometry: "median from the midpoint of A–B (bar and price) through the midpoint of B–C; tines through B and C", defaultStyle: {}, styleKeys: FORK_KEYS, scale: "price-time", requires: ["ohlcv"], alerts: ["cross", "breakout", "breakdown"], package: "B.07" },
  "inside-pitchfork": { name: "Inside pitchfork", category: "pitchfork", icon: "inside-pitchfork", geometry: "the Andrews fork (same slope and width) translated to start at the midpoint of A–B", defaultStyle: {}, styleKeys: FORK_KEYS, scale: "price-time", requires: ["ohlcv"], alerts: ["cross", "breakout", "breakdown"], package: "B.07" },
  "gann-box": { name: "Gann box", category: "gann", icon: "gann-box", geometry: "box between two anchors divided at the same ratios in time and price, with diagonals", defaultStyle: {}, styleKeys: [...GANN_KEYS, "timeLabels", "fillOpacity"], scale: "price-time", requires: ["ohlcv"], alerts: [], package: "B.07" },
  "gann-square-fixed": { name: "Gann square fixed", category: "gann", icon: "gann-square-fixed", geometry: "n bars × n·(price per bar) square from anchor 1, in eighths, with diagonals (stored ratio)", defaultStyle: {}, styleKeys: GANN_KEYS, scale: "price-per-bar", requires: ["ohlcv"], alerts: [], package: "B.07" },
  "gann-square": { name: "Gann square", category: "gann", icon: "gann-square", geometry: "square between two anchors whose diagonal is the 1×1; angle fan from anchor 1 clipped to the square, quarter lines", defaultStyle: {}, styleKeys: [...GANN_KEYS, "fillOpacity"], scale: "price-time", requires: ["ohlcv"], alerts: [], package: "B.07" },
  "gann-fan": { name: "Gann fan", category: "gann", icon: "gann-fan", geometry: "rays from anchor 1 at a·(price per bar) per bar, a = 1×8 … 8×1 (stored or anchor ratio)", defaultStyle: {}, styleKeys: [...GANN_KEYS, "extendRight"], scale: "price-per-bar", requires: ["ohlcv"], alerts: [], package: "B.07" },
  "gann-grid": { name: "Gann grid", category: "gann", icon: "gann-grid", geometry: "lattice of ±1×1 lines through anchor 1's price every n bars", defaultStyle: {}, styleKeys: ["color", "lineWidth", "lineStyle", "pricePerBar", "period"], scale: "price-per-bar", requires: ["ohlcv"], alerts: [], package: "B.07" },
  "gann-time-projection": { name: "Gann time projection", category: "gann", icon: "gann-time-projection", geometry: "vertical lines at B + k·|bars A→B|, and the bar where time squares the price range (stored ratio)", defaultStyle: {}, styleKeys: GANN_KEYS, scale: "price-per-bar", requires: ["ohlcv"], alerts: [], package: "B.07" },
  "gann-price-projection": { name: "Gann price projection", category: "gann", icon: "gann-price-projection", geometry: "levels A + k·(B − A) in eighths and projections, and the price that squares the elapsed time (stored ratio)", defaultStyle: {}, styleKeys: [...GANN_KEYS, "extendRight"], scale: "price-per-bar", requires: ["ohlcv"], alerts: [], package: "B.07" },
  "gann-square-of-nine": { name: "Gann Square of Nine", category: "gann", icon: "gann-square-of-nine", geometry: "horizontal levels (√P ± deg/180)² for each rotation in degrees", defaultStyle: {}, styleKeys: ["color", "lineWidth", "lineStyle", "levels", "levelColors", "hiddenLevels", "showLabels", "priceLabels"], scale: "price-time", requires: ["ohlcv"], alerts: [], package: "B.07" },
  "fib-trend-time": { name: "Trend-based Fib time", category: "fibonacci", icon: "fib-trend-time", geometry: "vertical lines at C + r·|bars(A→B)| (trading-bar count; session gaps skipped)", defaultStyle: {}, styleKeys: FIB_GEO_KEYS, scale: "price-time", requires: ["ohlcv"], alerts: [], package: "B.06" },
  "fib-circles": { name: "Fib circles", category: "fibonacci", icon: "fib-circles", geometry: "ellipses centred on anchor 1 in bar–price units; level 1 passes through anchor 2", defaultStyle: {}, styleKeys: FIB_GEO_KEYS, scale: "price-time", requires: ["ohlcv"], alerts: [], package: "B.06" },
  "fib-spiral": { name: "Fib spiral", category: "fibonacci", icon: "fib-spiral", geometry: "golden logarithmic spiral (×φ per quarter turn) centred on anchor 1 through anchor 2, in bar–price units", defaultStyle: {}, styleKeys: ["color", "lineWidth", "lineStyle", "reverse"], scale: "price-time", requires: ["ohlcv"], alerts: [], package: "B.06" },
  "fib-arcs": { name: "Fib speed resistance arcs", category: "fibonacci", icon: "fib-arcs", geometry: "half-ellipses forward in time centred on anchor 2, radius r·|anchor 1→2| in bar–price units", defaultStyle: {}, styleKeys: FIB_GEO_KEYS, scale: "price-time", requires: ["ohlcv"], alerts: [], package: "B.06" },
  "fib-wedge": { name: "Fib wedge", category: "fibonacci", icon: "fib-wedge", geometry: "apex anchor 1, edges through anchors 2 and 3, arcs at r·|apex→anchor 2| in bar–price units", defaultStyle: {}, styleKeys: FIB_GEO_KEYS, scale: "price-time", requires: ["ohlcv"], alerts: [], package: "B.06" },
  "fib-pitchfan": { name: "Pitchfan", category: "fibonacci", icon: "fib-pitchfan", geometry: "rays from the pivot through B + r·(C − B) in bar–price space (0.5 = median line)", defaultStyle: {}, styleKeys: FIB_GEO_KEYS, scale: "price-time", requires: ["ohlcv"], alerts: [], package: "B.06" },
  "flat-channel": { name: "Flat top/bottom channel", category: "channels", icon: "flat-channel", geometry: "sloped boundary through anchors 1–2 and a horizontal boundary at anchor 3", defaultStyle: { fillOpacity: 0.08 }, styleKeys: CHANNEL_KEYS, scale: "price-time", requires: ["ohlcv"], alerts: ["breakout", "breakdown"], package: "B.05" },
  "disjoint-channel": { name: "Disjoint channel", category: "channels", icon: "disjoint-channel", geometry: "two independent boundaries (anchors 1–2 and 3–4) over their common span", defaultStyle: { fillOpacity: 0.08 }, styleKeys: CHANNEL_KEYS, scale: "price-time", requires: ["ohlcv"], alerts: ["breakout", "breakdown"], package: "B.05" },
  "atr-channel": { name: "ATR channel", category: "channels", icon: "atr-channel", geometry: "OLS of closes in the anchored range ± k·ATR(n) at its last bar", defaultStyle: { fillOpacity: 0.08 }, styleKeys: [...STAT_KEYS, "period"], scale: "price-time", requires: ["ohlcv"], alerts: ["breakout", "breakdown"], package: "B.05" },
  "stdev-channel": { name: "Standard deviation channel", category: "channels", icon: "stdev-channel", geometry: "mean of closes in the anchored range ± k sample standard deviations", defaultStyle: { fillOpacity: 0.08 }, styleKeys: STAT_KEYS, scale: "price-time", requires: ["ohlcv"], alerts: ["breakout", "breakdown"], package: "B.05" },
  "quantile-channel": { name: "Quantile regression channel", category: "channels", icon: "quantile-channel", geometry: "exact linear quantile regressions of closes at τ, 0.5 and 1 − τ", defaultStyle: { fillOpacity: 0.08 }, styleKeys: [...CHANNEL_KEYS, "quantile"], scale: "price-time", requires: ["ohlcv"], alerts: ["breakout", "breakdown"], package: "B.05" },
  "adaptive-channel": { name: "Adaptive trend channel", category: "channels", icon: "adaptive-channel", geometry: "exponentially weighted LS (half-life from the efficiency ratio) ± k weighted σ", defaultStyle: { fillOpacity: 0.08 }, styleKeys: [...STAT_KEYS, "period"], scale: "price-time", requires: ["ohlcv"], alerts: ["breakout", "breakdown"], package: "B.05" },
  "volume-channel": { name: "Volume-weighted channel", category: "channels", icon: "volume-channel", geometry: "volume-weighted LS of typical price ± k volume-weighted σ", defaultStyle: { fillOpacity: 0.08 }, styleKeys: STAT_KEYS, scale: "price-time", requires: ["ohlcv", "volume"], alerts: ["breakout", "breakdown"], package: "B.05" },
  "vwap-channel": { name: "VWAP deviation channel", category: "channels", icon: "vwap-channel", geometry: "VWAP anchored at the first anchor ± k cumulative volume-weighted σ", defaultStyle: { fillOpacity: 0.08 }, styleKeys: STAT_KEYS, scale: "price-time", requires: ["ohlcv", "volume"], alerts: ["breakout", "breakdown"], package: "B.05" },
  "keltner-channel": { name: "Keltner channel drawing", category: "channels", icon: "keltner-channel", geometry: "anchored EMA(n) of closes ± k·ATR(10), computed from the anchored range only", defaultStyle: { fillOpacity: 0.08 }, styleKeys: [...STAT_KEYS, "period"], scale: "price-time", requires: ["ohlcv"], alerts: ["breakout", "breakdown"], package: "B.05" },
  "donchian-channel": { name: "Donchian range drawing", category: "channels", icon: "donchian-channel", geometry: "highest high and lowest low of the anchored range, with midpoint", defaultStyle: { fillOpacity: 0.08 }, styleKeys: CHANNEL_KEYS, scale: "price-time", requires: ["ohlcv"], alerts: ["breakout", "breakdown"], package: "B.05" },
  "volatility-channel": { name: "Volatility-adjusted channel", category: "channels", icon: "volatility-channel", geometry: "OLS centre ± k·EWMA(λ 0.94) σ of log returns ·√n · centre, varying bar by bar", defaultStyle: { fillOpacity: 0.08 }, styleKeys: [...STAT_KEYS, "period"], scale: "price-time", requires: ["ohlcv"], alerts: ["breakout", "breakdown"], package: "B.05" },
  "info-line": { name: "Information line", category: "lines", icon: "info-line", geometry: "segment labelled with price change, %, bars, duration and screen angle", defaultStyle: {}, styleKeys: ["color", "lineWidth", "lineStyle", "priceLabels", "timeLabels"], scale: "price-time", requires: ["ohlcv"], alerts: ["cross"], package: "B.04" },
  "trend-angle": { name: "Trend angle", category: "lines", icon: "trend-angle", geometry: "segment with screen angle plus scale-invariant slope (price/bar, compounded %/bar)", defaultStyle: {}, styleKeys: ["color", "lineWidth", "lineStyle"], scale: "screen-geometry", requires: ["ohlcv"], alerts: ["cross"], package: "B.04" },
  "cross-line": { name: "Cross line", category: "lines", icon: "cross-line", geometry: "horizontal and vertical line through one anchor", defaultStyle: {}, styleKeys: ["color", "lineWidth", "lineStyle", "showLabels"], scale: "price-time", requires: ["ohlcv"], alerts: ["cross"], package: "B.04" },
  "price-zone": { name: "Price zone", category: "lines", icon: "price-zone", geometry: "time-anchored price band (support, resistance, supply or demand), extended right", defaultStyle: { fillOpacity: 0.14, extendRight: true }, styleKeys: ["color", "lineWidth", "fillOpacity", "extendRight", "showLabels"], scale: "price-time", requires: ["ohlcv"], alerts: ["enter-zone", "exit-zone", "breakout", "breakdown"], package: "B.04", editing: { move: true, anchorEdit: true, rotate: false, text: true } },
};

const DEFAULT_EDITING: ToolDefinition["editing"] = { move: true, anchorEdit: true, rotate: "via-anchors", text: false };

export function defineTool(id: string, spec: ToolSpec, meta: Meta): ToolDefinition {
  return {
    id, anchors: spec.anchors, coordinateSystem: "time-price", serialization: { schema: "xchart.drawing", version: 2 }, render: spec.render, hitTest: spec.hit,
    editing: meta.editing ?? DEFAULT_EDITING, supportedScales: meta.supportedScales ?? ALL_SCALES, styleKeys: meta.styleKeys ?? LINE_KEYS, version: meta.version ?? 1, ...meta,
  };
}

/** Registry of every tool the engine can render. Throws at load time if a tool lacks metadata (or vice versa). */
export function buildRegistry(tools: Readonly<Record<string, ToolSpec>> = PRO_TOOLS, meta: Record<string, Meta> = { ...BUILTIN_META, ...PRO_META }): Record<string, ToolDefinition> {
  const out: Record<string, ToolDefinition> = {};
  for (const id of Object.keys(tools)) {
    const m = meta[id];
    if (!m) throw new Error(`Drawing tool "${id}" has no registry metadata`);
    out[id] = defineTool(id, tools[id], m);
  }
  for (const id of Object.keys(meta)) if (!tools[id]) throw new Error(`Registry metadata for "${id}" has no engine tool`);
  return out;
}

export const REGISTRY_META = { ...BUILTIN_META, ...PRO_META };
/** Ids of tools registered on top of the SDK built-ins (the drawing manager must registerTool these). */
export const EXTENSION_TOOL_IDS = Object.keys(PRO_META);
export const TOOL_REGISTRY: Readonly<Record<string, ToolDefinition>> = buildRegistry();
export const REGISTERED_TOOL_IDS: ReadonlySet<string> = new Set(Object.keys(TOOL_REGISTRY));

/** True when the combination is unsupported and must be refused or flagged (B.03.4). */
export function unsupportedScale(def: ToolDefinition, scale: "linear" | "log" | "percent"): string | null {
  if (!def.supportedScales.includes(scale)) return `${def.name} is not supported on a ${scale} price scale`;
  if (def.scale === "screen-geometry" && scale !== "linear") return `${def.name} is a screen-space construction; its shape on a ${scale} scale is visual only`;
  return null;
}
