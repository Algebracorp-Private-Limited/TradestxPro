/**
 * XChart PRO pitchfork variants (B.07 standard tools 2–4), on the single SDK drawing engine. The Andrews pitchfork is
 * the SDK built-in `pitchfork`; all four share `pitchforkModel` (bar–price geometry) and the SDK `pitchforkTool`
 * renderer, so median, tines, internal and warning levels, extensions, labels, colours and fill behave identically.
 * Methodology: docs/project/XCHART_PITCHFORK_GANN_METHODOLOGY.md §2.
 */
import { PITCHFORK_LEVELS, pitchforkTool, type ToolSpec } from "../../xchart-sdk/drawings/tools.ts";
import type { PitchforkVariant } from "../../xchart-sdk/drawings/geometry.ts";

export const PITCHFORK_TOOLS: Readonly<Record<string, ToolSpec>> = {
  "schiff-pitchfork": pitchforkTool("schiff"),
  "modified-schiff-pitchfork": pitchforkTool("modified-schiff"),
  "inside-pitchfork": pitchforkTool("inside"),
};

/** Drawing type → pitchfork variant (used by alerts and the automatic tools). */
export const PITCHFORK_VARIANT_OF: Readonly<Record<string, PitchforkVariant>> = {
  pitchfork: "andrews",
  "schiff-pitchfork": "schiff",
  "modified-schiff-pitchfork": "modified-schiff",
  "inside-pitchfork": "inside",
};

/** Level presets for the properties panel (parameter presets, not separate tools). */
export const PITCHFORK_PRESETS: readonly { id: string; label: string; levels: readonly number[] }[] = [
  { id: "standard", label: "Median and tines", levels: PITCHFORK_LEVELS },
  { id: "internal", label: "Internal ratios (±0.25, ±0.5, ±0.75)", levels: [-1, -0.75, -0.5, -0.25, 0, 0.25, 0.5, 0.75, 1] },
  { id: "warning", label: "Warning lines (±2, ±3)", levels: [-3, -2, -1, 0, 1, 2, 3] },
  { id: "fibonacci", label: "Fibonacci parallels", levels: [-1.618, -1, -0.618, -0.382, 0, 0.382, 0.618, 1, 1.618] },
];
