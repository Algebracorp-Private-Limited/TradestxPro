/**
 * XChart Suite product marks (XA.02). Original geometric vector marks drawn for this platform on a 24×24 grid: a
 * rounded tile in the product colour with a white line glyph describing what the product does. They are not
 * derived from any third-party logo. Pure data, so the React component, server-rendered pages and any later SDK
 * share one source.
 */
import { SUITE_COLORS, type SuiteProductName } from "../xchart-pro/tokens.ts";

export type GlyphPart = { d: string; fill?: boolean; opacity?: number; width?: number };
export type ProductMark = { name: SuiteProductName; meaning: string; glyph: readonly GlyphPart[] };

const sq = (x: number, y: number, s: number) => `M${x} ${y}h${s}v${s}h-${s}z`;

export const PRODUCT_MARKS: Readonly<Record<SuiteProductName, ProductMark>> = {
  XPredictor: { name: "XPredictor", meaning: "A projection line meeting a target zone", glyph: [
    { d: "M10 10a4 4 0 1 0 8 0a4 4 0 1 0 -8 0" },
    { d: "M13 10a1 1 0 1 0 2 0a1 1 0 1 0 -2 0", fill: true },
    { d: "M5 19L10.5 13.5" },
    { d: "M5 15h3", opacity: 0.7 },
  ] },
  XWave: { name: "XWave", meaning: "A five-swing wave structure", glyph: [
    { d: "M4 17L7 11.5L9.5 14L13.5 6.5L16 10.5L20 4.5" },
    { d: "M4 20h16", opacity: 0.5, width: 1.2 },
  ] },
  XTrend: { name: "XTrend", meaning: "Trend read across stacked timeframes", glyph: [
    { d: "M5 6h3M5 9h2", opacity: 0.7 },
    { d: "M5 18L10 13L13 15L19 8" },
    { d: "M15.5 8H19V11.5" },
  ] },
  XForecast: { name: "XForecast", meaning: "A path that widens into a forecast range", glyph: [
    { d: "M4 15L8.5 12L12 13" },
    { d: "M12 13L20 13" },
    { d: "M12 13L20 7.5M12 13L20 18.5", opacity: 0.65 },
  ] },
  XScript: { name: "XScript", meaning: "Braces around a line of script", glyph: [
    { d: "M9 6C7.5 6 7 6.8 7 8.5V10.5C7 11.4 6.3 12 5 12C6.3 12 7 12.6 7 13.5V15.5C7 17.2 7.5 18 9 18" },
    { d: "M15 6C16.5 6 17 6.8 17 8.5V10.5C17 11.4 17.7 12 19 12C17.7 12 17 12.6 17 13.5V15.5C17 17.2 16.5 18 15 18" },
    { d: "M10.5 14.5h3" },
  ] },
  XStrategy: { name: "XStrategy", meaning: "A rule that branches into two outcomes", glyph: [
    { d: sq(4.5, 10, 4) },
    { d: sq(15.5, 5, 4) },
    { d: sq(15.5, 15, 4) },
    { d: "M8.5 12H12V7H15.5M12 12V17H15.5" },
  ] },
  XQuant: { name: "XQuant", meaning: "A distribution over an axis", glyph: [
    { d: "M4 18.5h16", width: 1.4 },
    { d: "M5 17.5C8 17.5 9 7 12 7C15 7 16 17.5 19 17.5" },
    { d: "M12 9.5v9", opacity: 0.55, width: 1.4 },
  ] },
  XMatrix: { name: "XMatrix", meaning: "A grid of pairwise relationships", glyph:
    [1, 0.55, 0.3, 0.55, 1, 0.55, 0.3, 0.55, 1].map((o, k) => ({ d: sq(5 + (k % 3) * 5, 5 + Math.floor(k / 3) * 5, 4), fill: true, opacity: o })) },
  XCycle: { name: "XCycle", meaning: "A cycle with marked turning windows", glyph: [
    { d: "M4 12C6.5 5 9.5 5 12 12C14.5 19 17.5 19 20 12" },
    { d: "M8 3.8v2M16 18.2v2", opacity: 0.7, width: 1.4 },
  ] },
  XFlow: { name: "XFlow", meaning: "Volume stacked either side of price", glyph: [
    { d: "M12 4.5v15", opacity: 0.6, width: 1.2 },
    { d: "M12 7h5M12 11h7M12 15h3.5", width: 2.2 },
    { d: "M12 9H7M12 13H9M12 17H6", width: 2.2, opacity: 0.75 },
  ] },
  XRotation: { name: "XRotation", meaning: "Rotation through four quadrants", glyph: [
    { d: "M12 4.5v15M4.5 12h15", opacity: 0.45, width: 1.2 },
    { d: "M16.6 7.4A6.5 6.5 0 1 0 18.5 12" },
    { d: "M16 12h2.5V9.5" },
  ] },
};

/** The mark as a standalone SVG string (for server rendering, documentation and screenshots). */
export function logoSvg(name: SuiteProductName, size = 48, title: string = name): string {
  const m = PRODUCT_MARKS[name];
  const parts = m.glyph.map((g) => g.fill
    ? `<path d="${g.d}" fill="#FFFFFF"${g.opacity !== undefined ? ` fill-opacity="${g.opacity}"` : ""}/>`
    : `<path d="${g.d}" fill="none" stroke="#FFFFFF" stroke-width="${g.width ?? 1.8}" stroke-linecap="round" stroke-linejoin="round"${g.opacity !== undefined ? ` stroke-opacity="${g.opacity}"` : ""}/>`).join("");
  const esc = title.replace(/[<>&"]/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;" })[c]!);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 24 24" role="img" aria-label="${esc}"><title>${esc}</title><rect width="24" height="24" rx="6" fill="${SUITE_COLORS[name]}"/>${parts}</svg>`;
}
