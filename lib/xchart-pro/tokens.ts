/**
 * XChart PRO design tokens (Phase 4.1B.02 §B.02.12). Single source of module colours and financial
 * semantics; components read these instead of hard-coding colours. Light and dark surfaces come from the
 * site CSS variables; these accents are used on tinted backgrounds (see `tint`).
 */
export const MODULE_COLORS = {
  "XChart PRO": "#7C3AED",
  XIndicators: "#2563EB",
  XStrategy: "#16A34A",
  XPattern: "#9333EA",
  XDraw: "#0891B2",
  XVolume: "#EA580C",
  XInterest: "#D97706",
  XFlow: "#DB2777",
  XLiquidity: "#0284C7",
  XTape: "#0D9488",
  "XTrade Intelligence": "#059669",
  XFrame: "#6366F1",
  XReversal: "#BE123C",
  "XMarket Radar": "#2563EB",
  "XVolume Tracker": "#F97316",
  "XFlow Momentum": "#C026D3",
  "XSmart Zones": "#14B8A6",
  XEffort: "#A16207",
  XGamma: "#8B5CF6",
  XForecast: "#DB2777",
  XRisk: "#DC2626",
  "XPortfolio Risk": "#E11D48",
  "XStrategy Builder": "#0D9488",
  XBacktest: "#4F46E5",
  XOptimizer: "#65A30D",
  XReplay: "#0284C7",
  "XChart AI": "#A855F7",
  XTemplates: "#64748B",
  XFreeze: "#475569",
} as const;
export type ModuleName = keyof typeof MODULE_COLORS;

/**
 * Financial semantics. Colours carry meaning only together with a text label or shape: never colour alone
 * (colour-blind accessibility). Gamma has no bullish/bearish colour on purpose.
 */
export const SEMANTIC_COLORS = {
  bullish: "#16A34A",
  bearish: "#DC2626",
  profit: "#16A34A",
  loss: "#DC2626",
  entry: "#2563EB",
  stopLoss: "#DC2626",
  target: "#16A34A",
  breakeven: "#CA8A04",
  oi: "#D97706",
  volume: "#EA580C",
  forecast: "#9333EA",
  unavailable: "#94A3B8",
} as const;
export type Semantic = keyof typeof SEMANTIC_COLORS;

/** Colour-blind-safe alternative (blue/orange) for bullish/bearish pairs, selectable in settings. */
export const COLORBLIND_SEMANTICS: Partial<Record<Semantic, string>> = { bullish: "#2563EB", bearish: "#EA580C", profit: "#2563EB", loss: "#EA580C", target: "#2563EB", stopLoss: "#EA580C" };

export function semanticColor(s: Semantic, colorBlind = false): string {
  return (colorBlind && COLORBLIND_SEMANTICS[s]) || SEMANTIC_COLORS[s];
}

/** `#RRGGBB` → `rgba(r,g,b,a)` for subtle tinted backgrounds. */
export function tint(hex: string, alpha: number): string {
  const m = /^#([0-9a-f]{6})$/i.exec(hex);
  if (!m) throw new Error(`tint: expected #RRGGBB, got ${hex}`);
  const n = parseInt(m[1], 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${Math.max(0, Math.min(1, alpha))})`;
}

/** WCAG relative luminance contrast ratio of two #RRGGBB colours. */
export function contrastRatio(a: string, b: string): number {
  const lum = (hex: string) => {
    const n = parseInt(hex.slice(1), 16);
    const ch = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => {
      const s = v / 255;
      return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * ch[0] + 0.7152 * ch[1] + 0.0722 * ch[2];
  };
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}

/**
 * XChart Suite product colours (XA.02). Brand accents for the 11 products: logos, headers, card edges and tinted
 * surfaces only. They never carry financial meaning — bullish/bearish/entry/warning marks always use
 * FINANCIAL_COLORS below — and a product is never identified by colour alone (its name and logo go with it).
 * Kept separate from MODULE_COLORS, whose values are fixed by the B.02.12 specification.
 */
export const SUITE_COLORS = {
  XPredictor: "#2563EB",
  XWave: "#7C3AED",
  XTrend: "#059669",
  XForecast: "#DB2777",
  XScript: "#4338CA",
  XStrategy: "#16A34A",
  XQuant: "#0F766E",
  XMatrix: "#0891B2",
  XCycle: "#9333EA",
  XFlow: "#DC2626",
  XRotation: "#D97706",
} as const;
export type SuiteProductName = keyof typeof SUITE_COLORS;

/**
 * Financial semantics for XChart Suite: green bullish, red bearish, blue entry, amber warning, grey neutral, purple
 * advanced. The directional values are the existing SEMANTIC_COLORS, so the suite and XChart PRO agree. Always shown
 * with a text label or shape; the colour-blind alternative applies through `semanticColor`.
 */
export const FINANCIAL_COLORS = {
  bullish: SEMANTIC_COLORS.bullish,
  bearish: SEMANTIC_COLORS.bearish,
  entry: SEMANTIC_COLORS.entry,
  warning: "#B45309",
  neutral: "#64748B",
  advanced: "#7C3AED",
} as const;
export type FinancialMeaning = keyof typeof FINANCIAL_COLORS;

/** Opaque mix of `hex` over `base` at weight `w` (0..1), as #RRGGBB — for surfaces that must stay opaque. */
export function mixHex(hex: string, base: string, w: number): string {
  const rgb = (h: string) => {
    const m = /^#([0-9a-f]{6})$/i.exec(h);
    if (!m) throw new Error(`mixHex: expected #RRGGBB, got ${h}`);
    const n = parseInt(m[1], 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  };
  const a = rgb(hex), b = rgb(base), k = Math.max(0, Math.min(1, w));
  return "#" + a.map((v, i) => Math.round(v * k + b[i] * (1 - k)).toString(16).padStart(2, "0")).join("").toUpperCase();
}
