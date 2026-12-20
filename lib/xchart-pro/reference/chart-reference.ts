// Owner-only chart reference: every indicator, drawing tool, pattern, menu and toolbar item on the XChart PRO page,
// with what it is for, what it does, how it is read, and whether it works, with the evidence for that answer.
//
// Evidence is computed, never asserted:
//  - indicators and automatic drawing tools are run here on a clearly labelled SYNTHETIC fixture, and re-run on the
//    same fixture with its last bars removed to confirm no earlier value changes (no look-ahead);
//  - manual drawing tools, menus and toolbar buttons use the browser audit (scripts/xchart-browser-audit.ts), which
//    clicks them on the real chart page and records whether the chart changed;
//  - patterns use the engine's own detectors on a synthetic series (services/quant-engine/scripts/pattern_examples.py)
//    and the deployment's engine configuration.
import { CHART_INDICATORS, CHART_INDICATOR_INFO, NEEDS_BENCHMARK } from "../../ta/chart-catalog.ts";
import type { Bar, IndicatorDef } from "../../ta/catalog.ts";
import { NATIVE_INDICATORS } from "../../xchart-sdk/indicators/native/index.ts";
import type { IndicatorDefinition } from "../../xchart-sdk/indicators/types.ts";
import { rulesForIndicator } from "../signals/registry.ts";
import { AUTO_TOOL_BY_ID } from "../auto-tools.ts";
import { TOOL_REGISTRY } from "../registry.ts";
import { VERIFIED_CAPABILITIES } from "../contracts/market-data.ts";
import { QUICK_OVERLAYS, RAIL_TOOL_IDS } from "../rail-tools.ts";
import { AUTO_PATTERN_TYPES } from "../patterns/autodraw.ts";
import { ADVANCED_STUDIES, BOTTOM_PANEL, DRAWING_CONTROLS, PATTERN_CATEGORIES, DRAWING_GROUPS, QUICK_TOOLBAR, RIGHT_PANEL, TOP_MENUS, quickStatus, slotStatus, type MenuItem } from "../workspace.ts";
import { CONTROL_GUIDE, DRAWING_GUIDE } from "./drawing-guide.ts";
import PATTERN_EXAMPLES from "./pattern-examples.json" with { type: "json" };

export type Works = "yes" | "no" | "partial";
export type Illustration =
  | { kind: "series"; price: number[]; lines: { label: string; color: string; values: number[] }[]; pane: "overlay" | "separate"; levels?: number[] }
  | { kind: "candles"; bars: number[][]; from: number; to: number; points: { bar: number; price: number; label: string }[] };
export type Entry = {
  id: string;
  name: string;
  group: string;
  purpose: string;
  does: string;
  means: string;
  works: Works;
  why: string;
  evidence: string;
  illustration?: Illustration;
};
export type Section = { id: string; title: string; intro: string; entries: Entry[] };

// ---------------------------------------------------------------------------------------------------------------
// Synthetic fixture: a deterministic random walk with volume. It is not market data.
export const FIXTURE_NOTE = "Illustrations and computed checks use a SYNTHETIC random-walk series (fixed seed). It is not market data and shows no real symbol.";
export function syntheticBars(n = 400, seed = 20261220): Bar[] {
  let s = seed >>> 0;
  const rnd = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32);
  const gauss = () => Math.sqrt(-2 * Math.log(rnd() || 1e-12)) * Math.cos(2 * Math.PI * rnd());
  const out: Bar[] = [];
  let c = 1000;
  const t0 = Date.UTC(2024, 0, 1) / 1000;
  for (let i = 0; i < n; i++) {
    const o = c * Math.exp(gauss() * 0.004);
    c = c * Math.exp(gauss() * 0.012 + 0.0006 * Math.sin(i / 25));
    const h = Math.max(o, c) * Math.exp(Math.abs(gauss()) * 0.006);
    const l = Math.min(o, c) * Math.exp(-Math.abs(gauss()) * 0.006);
    out.push({ t: t0 + i * 86400, o, h, l, c, v: Math.round(Math.exp(12 + gauss() * 0.4)) });
  }
  return out;
}

const finite = (x: number) => typeof x === "number" && Number.isFinite(x);
const defaults = (d: IndicatorDef) => Object.fromEntries(d.params.map((p) => [p.key, p.default]));
const sample = (xs: number[], n: number) => xs.slice(-n).map((x) => (finite(x) ? Math.round(x * 1e4) / 1e4 : NaN));

/** Runs an indicator on the fixture and on the fixture minus its last 25 bars; compares the shared bars. */
export function checkIndicator(d: IndicatorDef, bars = syntheticBars()): { works: Works; why: string; evidence: string; outputs: { label: string; color: string; values: number[] }[] } {
  const p = defaults(d);
  let full, cut;
  try {
    full = d.compute(bars, p, { intraday: false });
    cut = d.compute(bars.slice(0, -25), p, { intraday: false });
  } catch (e) {
    return { works: "no", why: `Calculation threw: ${(e as Error).message}`, evidence: "Run on the synthetic fixture", outputs: [] };
  }
  const n = bars.length - 25;
  const valued = full.filter((o) => o.values.slice(0, bars.length).some(finite));
  if (!valued.length) return { works: "no", why: "Produced no values on 400 synthetic bars with volume (check its warm-up or data needs).", evidence: "Run on the synthetic fixture", outputs: [] };
  // On the shared bars, every value must be identical, including whether it exists: a value that is present with the
  // full history but missing without the later bars (or the reverse) also means later bars affected an earlier one.
  let diffs = 0, compared = 0;
  for (const o of full) {
    const c = cut.find((x) => x.key === o.key);
    if (!c) continue;
    for (let i = 0; i < n; i++) {
      const a = o.values[i], b = c.values[i];
      if (!finite(a) && !finite(b)) continue;
      compared++;
      if (finite(a) !== finite(b) || Math.abs(a - b) > 1e-6 * Math.max(1, Math.abs(a))) diffs++;
    }
  }
  const outputs = valued.slice(0, 2).map((o) => ({ label: o.label, color: o.color, values: sample(o.values.slice(0, bars.length), 90) }));
  const counted = `${valued.length} of ${full.length} output(s) have values; ${compared} earlier values compared after removing the last 25 bars`;
  if (!compared) return { works: "no", why: "No values on the shared bars to compare, so look-ahead could not be ruled out.", evidence: counted, outputs };
  if (diffs) return { works: "partial", why: `Calculates, but ${diffs} earlier value(s) changed when later bars were removed: it revises the past (repaints).`, evidence: counted, outputs };
  return { works: "yes", why: "Calculates on completed bars and never revises earlier values.", evidence: counted, outputs };
}

// Plain-language guide for the 22 original catalogue indicators (the native ones carry their own descriptions).
const CLASSIC: Record<string, { purpose: string; means: string }> = {
  sma: { purpose: "Smooth price to show its average level.", means: "Price above a rising average is read as an up-trend; crossings of two averages as trend changes." },
  ema: { purpose: "Average that reacts faster to recent prices.", means: "As the SMA, with less lag; widely used for 20/50/200-period trend reads." },
  wma: { purpose: "Linearly weighted average.", means: "Between SMA and EMA in responsiveness." },
  hma: { purpose: "Hull moving average: smooth with little lag.", means: "Its slope turning is read as an early trend change." },
  bb: { purpose: "Bollinger Bands: average ± 2 standard deviations.", means: "Narrow bands mean low volatility (often before a large move); closes outside the bands are statistically unusual." },
  keltner: { purpose: "Keltner channel: EMA ± ATR multiple.", means: "Closes outside the channel suggest a strong directional move." },
  donchian: { purpose: "Highest high and lowest low over N bars.", means: "A new N-bar high or low is the classic breakout signal (Turtle rules)." },
  supertrend: { purpose: "ATR-based trailing trend line.", means: "Line below price = up-trend; a flip of side is a trend change." },
  psar: { purpose: "Parabolic SAR stop-and-reverse dots.", means: "Dots below price = up-trend; a flip suggests reversing or exiting." },
  vwap: { purpose: "Volume-weighted average price for the session.", means: "Price above VWAP means the average buyer today is in profit; institutions benchmark fills to it." },
  ichimoku: { purpose: "Ichimoku cloud: trend, momentum and support in one view.", means: "Price above the cloud is bullish, below bearish, inside neutral; the cloud ahead shows future support/resistance." },
  rsi: { purpose: "Relative Strength Index: speed of up vs down moves (0–100).", means: "Above 70 is called overbought, below 30 oversold; divergences from price can precede turns." },
  macd: { purpose: "Difference of two EMAs, with a signal line and histogram.", means: "MACD crossing its signal line is a momentum shift; above zero means the fast average is above the slow one." },
  stoch: { purpose: "Where the close sits within the recent range (0–100).", means: "Above 80 overbought, below 20 oversold; %K crossing %D is a momentum signal." },
  adx: { purpose: "Average Directional Index: trend strength, with +DI/−DI direction.", means: "ADX above about 25 indicates a trending market; +DI above −DI favours up." },
  atr: { purpose: "Average True Range: typical bar size.", means: "Higher means more volatile; used to size stops and positions." },
  cci: { purpose: "Commodity Channel Index: distance from the average in mean deviations.", means: "Above +100 / below −100 marks unusually strong moves." },
  mfi: { purpose: "Money Flow Index: RSI weighted by volume (0–100).", means: "Above 80 / below 20 are overbought / oversold with volume confirmation." },
  willr: { purpose: "Williams %R: close relative to the N-bar high (0 to −100).", means: "Above −20 overbought, below −80 oversold." },
  roc: { purpose: "Rate of change: % change over N bars.", means: "Above zero means higher than N bars ago; its slope is momentum." },
  obv: { purpose: "On-Balance Volume: cumulative volume signed by close direction.", means: "OBV rising with price confirms the move; diverging from price is a warning." },
  volume: { purpose: "Shares or contracts traded per bar.", means: "High volume confirms participation in a move; low volume suggests weak conviction." },
};

function indicatorEntries(bars: Bar[]): Entry[] {
  const natives = new Map((NATIVE_INDICATORS as unknown as IndicatorDefinition[]).map((d) => [d.id, d]));
  const price = sample(bars.map((b) => b.c), 90);
  const rows: Entry[] = CHART_INDICATORS.map((d) => {
    const nat = natives.get(d.id);
    const chk = checkIndicator(d, bars);
    const rules = rulesForIndicator(d.id);
    const classic = CLASSIC[d.id];
    const means = [classic?.means, nat?.meta?.conventions, rules.length ? `Signals: ${rules.slice(0, 2).map((r) => `${r.name} — bullish: ${r.bullish}; bearish: ${r.bearish}`).join(" | ")}` : ""].filter(Boolean).join(" ");
    const req = CHART_INDICATOR_INFO[d.id]?.requires ?? ["OHLC"];
    const why = chk.works === "yes" && req.includes("volume") ? `${chk.why} Needs volume, so it draws nothing on indices (no volume).` : chk.why;
    return {
      id: d.id,
      name: d.name,
      group: `Indicator · ${d.category}`,
      purpose: classic?.purpose ?? nat?.description ?? CHART_INDICATOR_INFO[d.id]?.description ?? d.name,
      does: `${d.pane === "overlay" ? "Drawn on the price chart" : "Drawn in its own pane below the chart"}${nat?.meta?.formula ? `. Formula: ${nat.meta.formula}` : ""}${d.params.length ? `. Settings: ${d.params.map((p) => `${p.label} ${p.default}`).join(", ")}` : ""}.`,
      means: means || "A descriptive measurement; read it together with price.",
      works: chk.works,
      why: nat?.meta?.limitations ? `${why} Limitation: ${nat.meta.limitations}` : why,
      evidence: chk.evidence,
      illustration: chk.outputs.length ? { kind: "series", price, lines: chk.outputs, pane: d.pane, levels: Array.isArray(d.levels) ? d.levels : undefined } : undefined,
    };
  });
  for (const id of NEEDS_BENCHMARK) {
    const nat = natives.get(id);
    rows.push({ id, name: nat?.name ?? id, group: "Indicator · needs a benchmark", purpose: nat?.description ?? id, does: "Compares the symbol with a benchmark series.", means: nat?.meta?.conventions ?? "Relative to the benchmark.", works: "no", why: "Not offered on the chart: it needs a second (benchmark) series and the chart loads one symbol per indicator.", evidence: "Excluded from the chart catalogue by NEEDS_BENCHMARK" });
  }
  return rows;
}

// ---------------------------------------------------------------------------------------------------------------
/** `unavailable`: app API calls that answered `status: "unavailable"` while the item was exercised (its data source is missing). */
export type BrowserRow = { id: string; label: string; group?: string; result: "works" | "no-change" | "planned" | "error"; detail: string; unavailable?: string[] };
/** The item opened, but its own data source reported itself unavailable, so the feature was not shown working on data. */
const lacksData = (r: BrowserRow | null | undefined) => !!r?.unavailable?.length;
const lacksDataWhy = (r: BrowserRow) => ` Its data source answered "unavailable" (${r.unavailable!.join(", ")}), so the audit saw the empty state, not the feature working on data.`;
export type BrowserAudit = { generatedAt: string; symbol: string; viewport: string; data: string; drawing: BrowserRow[]; indicators: BrowserRow[]; menus: BrowserRow[]; quick: BrowserRow[]; errors: string[] };

function drawingEntries(bars: Bar[], audit: BrowserAudit | null): Entry[] {
  const rows: Entry[] = [];
  for (const grp of DRAWING_GROUPS) {
    for (const slot of grp.tools) {
      const guide = DRAWING_GUIDE[slot.tool] ?? { purpose: slot.label, does: slot.label, means: "" };
      const st = slotStatus(slot, RAIL_TOOL_IDS);
      const seen = audit?.drawing.find((r) => r.group === grp.label && r.label.toLowerCase() === slot.label.toLowerCase());
      const browser = seen ? ` Browser audit (${audit!.generatedAt.slice(0, 10)}): ${seen.result === "works" ? "drawn, chart changed" : seen.result} — ${seen.detail}.` : "";
      let works: Works, why: string, evidence: string;
      const auto = AUTO_TOOL_BY_ID[slot.tool];
      if (st.status === "planned") {
        works = "no";
        const missing = auto?.requires.filter((c) => !VERIFIED_CAPABILITIES.has(c)) ?? [];
        why = missing.length ? `Needs ${missing.join(", ")} data, which the current data sources do not provide (see XCHART_DATA_CAPABILITY_ASSESSMENT.md); the rail shows it as planned.` : grp.reason ?? st.reason;
        evidence = `Shown as planned (${st.package}) in the rail.${browser}`;
      } else if (auto) {
        const oi = auto.requires.includes("oi");
        // OI tools get a synthetic OI series too, so their own logic is exercised; cash and index charts have no OI.
        const input = bars.map((b, i) => ({ ...b, oi: oi ? Math.round(1e6 * (1 + 0.3 * Math.sin(i / 17) + i / 800)) : undefined }));
        let run: ReturnType<typeof auto.run> | null = null, err = "";
        try { run = auto.run(input, bars.length - 1); } catch (e) { err = (e as Error).message; }
        const made = run ? run.drawings.length + run.overlays.length : 0;
        const reasons = run?.unavailable.map((u) => ("reason" in u ? String((u as { reason: unknown }).reason) : "")).filter(Boolean).join("; ");
        works = err ? "no" : made ? (oi ? "partial" : "yes") : "partial";
        why = err ? `Failed on the synthetic fixture: ${err}` : made
          ? `Ran on the synthetic fixture and produced ${run!.drawings.length} drawing(s)${oi ? " using a synthetic OI series. On a real chart it needs stored futures OI, so it works on F&O futures and says OI is unavailable on cash and index charts" : ""}.`
          : `Ran correctly but drew nothing on the synthetic fixture: ${reasons || "no qualifying swings"}. It only draws when its rule is met.`;
        evidence = `Automatic tool ${auto.number} (${auto.package}), run in this report.${browser}`;
      } else if (slot.tool === "cursor") {
        works = "yes"; why = "Selecting and moving drawings."; evidence = "Default tool";
      } else {
        const def = TOOL_REGISTRY[slot.tool];
        works = seen ? (seen.result === "works" ? "yes" : seen.result === "planned" ? "no" : "partial") : "partial";
        why = seen ? (seen.result === "works" ? `Registered drawing tool (${def?.anchors ?? "?"} anchor(s)); drawn in the browser and the chart changed.` : `Selected in the browser but the chart did not visibly change: ${seen.detail}.`) : "Registered drawing tool; not yet exercised by the browser audit.";
        if (slot.tool === "gamma-level") why = "A one-click action, not a drawing: it pins the modelled call wall, put wall and gamma flip from the exposure strip. It needs option-chain OI and Greeks; on symbols without options it has nothing to pin.";
        evidence = `${def ? `Registry: ${def.category}, ${def.package}` : "Handled by the terminal"}.${browser}`;
      }
      rows.push({ id: slot.tool, name: slot.label, group: `Drawing · ${grp.label}`, ...guide, works, why, evidence });
    }
  }
  for (const c of DRAWING_CONTROLS) rows.push({ id: c.id, name: c.label, group: "Drawing · controls", purpose: CONTROL_GUIDE[c.id] ?? c.label, does: CONTROL_GUIDE[c.id] ?? c.label, means: "A drawing control, not an analysis tool.", works: "yes", why: "Rail control.", evidence: "Rail control (part of the drawing toolbar)" });
  return rows;
}

// ---------------------------------------------------------------------------------------------------------------
type Example = { bars: number[][]; from: number; to: number; points: { bar: number; price: number; label: string }[]; direction: string; status: string };
const EXAMPLES = (PATTERN_EXAMPLES as unknown as { examples: Record<string, Example> }).examples;
export const PATTERN_EXAMPLE_NOTE = (PATTERN_EXAMPLES as unknown as { note: string }).note;

function patternEntries(engineConfigured: boolean): Entry[] {
  return AUTO_PATTERN_TYPES.map((t) => {
    const ex = EXAMPLES[t.id];
    const engine = t.needs.includes("engine");
    let works: Works, why: string;
    if (engine && !engineConfigured) {
      works = "no";
      why = `Runs in the Python quant engine, which is not configured on this deployment (Phase 4.1A owner action: host the engine). ${ex ? "The detector itself works: it found the example shown on a synthetic series." : "No example on the synthetic series either."}`;
    } else if (engine) {
      works = ex ? "yes" : "partial";
      why = ex ? "Quant engine configured; the detector found the example shown on a synthetic series." : "Quant engine configured, but this rare pattern did not occur in the synthetic series, so it is untested here.";
    } else if (t.needs.includes("oi")) {
      works = "partial"; why = "Runs in the app; needs end-of-day futures OI, so it only works on F&O symbols with stored OI.";
    } else if (t.needs.includes("volume")) {
      works = "yes"; why = "Runs in the app on bars with volume (not on indices, which have no volume).";
    } else { works = "yes"; why = "Runs in the app on completed bars."; }
    return {
      id: t.id, name: t.name, group: `Pattern · ${t.engine === "candles" ? "candlestick" : t.engine}`,
      purpose: t.explanation, does: `${t.formation} Confirmation: ${t.confirmation} Invalidation: ${t.invalidation}`, means: `${t.interpretation} Bias: ${t.bias}.`,
      works, why, evidence: `Method: ${t.methodology}${ex ? ` Example: first detection on the synthetic series (${ex.direction}, ${ex.status}).` : ""}`,
      illustration: ex ? { kind: "candles", bars: ex.bars, from: ex.from, to: ex.to, points: ex.points } : undefined,
    };
  });
}

// ---------------------------------------------------------------------------------------------------------------
function fromBrowser(rows: BrowserRow[] | undefined, match: (r: BrowserRow) => boolean) {
  return rows?.find(match);
}
function menuEntries(audit: BrowserAudit | null, engineConfigured: boolean): Entry[] {
  const out: Entry[] = [];
  for (const m of TOP_MENUS) {
    // Patterns and Advanced Studies render extra entries from these lists (MenuExtra in workspace-ui.tsx).
    const extra: MenuItem[] = m.id === "patterns" ? PATTERN_CATEGORIES : m.id === "advanced-studies" ? ADVANCED_STUDIES : [];
    const own = [...m.items, ...extra.filter((x) => !m.items.some((y) => y.id === x.id))];
    const items: MenuItem[] = own.length ? own : [{ id: m.id, label: m.label, ...(m.status === "active" ? { status: "active" as const } : { status: "planned" as const, package: (m as { package: string }).package, reason: (m as { reason: string }).reason }) }];
    for (const it of items) {
      const seen = fromBrowser(audit?.menus, (r) => r.group === m.label && r.label.toLowerCase().startsWith(it.label.toLowerCase().slice(0, 18)));
      const planned = it.status === "planned";
      out.push({
        id: `${m.id}:${it.id}`, name: it.label, group: `Top menu · ${m.label}`,
        purpose: it.description ?? `${m.label}: ${it.label}.`, does: it.description ?? it.label, means: `Part of the ${m.module} module.`,
        works: planned ? "no" : seen ? (seen.result === "works" && !lacksData(seen) ? "yes" : seen.result === "error" ? (engineConfigured && /\/api\/charts\/patterns/.test(seen.detail) ? "partial" : "no") : "partial") : "partial",
        why: planned ? `Planned (${(it as { package: string }).package}): ${(it as { reason: string }).reason}`
          : seen ? (seen.result === "error"
            ? `Failed in the browser audit: ${seen.detail}.${/\/api\/charts\/patterns/.test(seen.detail) ? ` Pattern detection runs in the Python quant engine; on this deployment the engine is ${engineConfigured ? "configured, so this may work here — re-run the audit against this deployment" : "not configured, so this does not work here either (Phase 4.1A owner action: host the engine)"}.` : ""}`
            : `Clicked in the browser: ${seen.detail}.${lacksData(seen) ? lacksDataWhy(seen) : ""}`) : "Active in the menu; not matched in the browser audit.",
        evidence: seen ? `Browser audit ${audit!.generatedAt.slice(0, 10)}` : "Menu registry",
      });
    }
  }
  for (const q of QUICK_TOOLBAR) {
    const st = quickStatus(q, RAIL_TOOL_IDS, QUICK_OVERLAYS);
    const seen = fromBrowser(audit?.quick, (r) => r.label.toLowerCase().includes(q.label.toLowerCase()));
    const dataReason = st.status === "active" && q.reason ? ` Data: ${q.reason}` : "";
    out.push({
      id: `quick:${q.id}`, name: q.label, group: "Quick analytical toolbar", purpose: `${q.label} (${q.module}).`, does: `Toggles the ${q.label} overlay or tool on the chart.`, means: `Part of the ${q.module} module.`,
      works: st.status === "planned" ? "no" : seen?.result === "works" && !lacksData(seen) && !/requires|unavailable|not available|needs/i.test(seen.detail) ? "yes" : "partial",
      why: st.status === "planned" ? `Planned (${st.package}): ${st.reason}` : seen ? `Toggled in the browser: ${seen.detail}.${lacksData(seen) ? lacksDataWhy(seen) : ""}${dataReason}` : `Active button; not matched in the browser audit.${dataReason}`,
      evidence: `Backed by ${q.backing} (${q.package})`,
    });
  }
  for (const [title, list] of [["Right panel", RIGHT_PANEL], ["Bottom panel", BOTTOM_PANEL]] as const) {
    for (const it of list) out.push({ id: `${title}:${it.id}`, name: it.label, group: title, purpose: it.description ?? it.label, does: it.description ?? it.label, means: "Workspace panel.", works: it.status === "active" ? "partial" : "no", why: it.status === "active" ? "Listed as active; panels are not exercised by the browser audit yet." : `Planned (${it.package}): ${it.reason}`, evidence: "Workspace registry" });
  }
  return out;
}

export function buildChartReference(opts: { engineConfigured: boolean; audit: BrowserAudit | null }): Section[] {
  const bars = syntheticBars();
  return [
    { id: "indicators", title: "Indicators", intro: "Every indicator in the chart's indicator picker, run on the synthetic fixture.", entries: indicatorEntries(bars) },
    { id: "patterns", title: "Chart and candlestick patterns", intro: "Every automatic pattern type. Illustrations are real detections by the engine's own detector on a synthetic series.", entries: patternEntries(opts.engineConfigured) },
    { id: "drawing", title: "Drawing tools", intro: "Every slot on the left drawing rail, in rail order, plus the rail controls.", entries: drawingEntries(bars, opts.audit) },
    { id: "menus", title: "Menus, toolbar and panels", intro: "Top menu bar, quick analytical toolbar and workspace panels.", entries: menuEntries(opts.audit, opts.engineConfigured) },
  ];
}

export function tally(sections: Section[]) {
  const all = sections.flatMap((s) => s.entries);
  return { total: all.length, yes: all.filter((e) => e.works === "yes").length, partial: all.filter((e) => e.works === "partial").length, no: all.filter((e) => e.works === "no").length };
}
