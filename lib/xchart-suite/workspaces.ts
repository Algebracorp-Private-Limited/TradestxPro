/**
 * XChart Suite workspaces (XA.04): what each of the eleven workspaces runs, built only from engines that already
 * exist (automatic analytical tools, indicator signal rules, the strategy engine). Pure: no UI state, broker
 * credentials, AI, database or network. Every result is computed on completed bars only (the forming bar is
 * excluded), so nothing uses a bar that has not closed.
 *
 * The workspaces' own new engines (reversal zones, wave counts, correlation matrix, rotation chart, …) arrive in
 * XA.06; until then each workspace lists them as planned.
 */
import { AUTO_TOOL_BY_ID, type AutoRun } from "../xchart-pro/auto-tools.ts";
import { currentState } from "../xchart-pro/contracts/overlay.ts";
import { evaluateSignals, type Signal } from "../xchart-pro/signals/evaluate.ts";
import { SIGNAL_RULES } from "../xchart-pro/signals/registry.ts";
import type { DataCapability } from "../xchart-pro/contracts/market-data.ts";
import type { DrawingSpec } from "../xchart-sdk/drawings/types.ts";
import { SUITE_VERSION, type SuiteProduct } from "./products.ts";

export const WORKSPACE_VERSION = "xa04-1";
/** Fewer completed bars than this and a workspace shows an insufficient-history state instead of results. */
export const MIN_BARS = 60;
export const MAX_COMPARE = 4;
export const HISTORY_LIMIT = 30;

export type Bar = { t: number; o: number; h: number; l: number; c: number; v?: number };
type SignalRuleRef = (typeof SIGNAL_RULES)[number];
const RULE_BY_ID: Record<string, SignalRuleRef> = Object.fromEntries(SIGNAL_RULES.map((r) => [r.id, r]));

/** The twenty workspace elements the XChart Suite specification lists, in its order. */
export const WORKSPACE_ELEMENTS = [
  ["identity", "Product name and logo"],
  ["theme", "Product colour"],
  ["search", "Instrument search"],
  ["exchange", "Exchange and asset class"],
  ["timeframe", "Timeframe"],
  ["chart", "XChart engine"],
  ["tools", "Analytical tools"],
  ["parameters", "Parameter settings"],
  ["results", "Numerical results"],
  ["explanations", "Explanation of results"],
  ["info", "Information on each calculation"],
  ["overlays", "Chart overlay controls"],
  ["history", "Signal or observation history"],
  ["backtest", "Backtesting"],
  ["alerts", "Alerts"],
  ["save", "Save workspace and templates"],
  ["source", "Data source and timestamp"],
  ["missing", "Missing-data and short-history states"],
  ["export", "Export"],
  ["access", "Plan-aware access"],
] as const;
export type ElementKey = (typeof WORKSPACE_ELEMENTS)[number][0];
/** here: in this workspace; pro: in XChart PRO, linked from here; planned: arrives with the module (XA.06); na: does not apply. */
export type ElementState = "here" | "pro" | "planned" | "na";
export type ElementEntry = { state: ElementState; note?: string };

export type Panel = "analyses" | "signals" | "strategy" | "xscript" | "compare";

export type WorkspaceDef = {
  id: SuiteProduct["id"];
  /** Automatic analytical tools (lib/xchart-pro/auto-tools.ts) run at the last completed bar. */
  analyses: readonly string[];
  /** Indicators added to the chart when the workspace opens (ids in the chart indicator catalogue). */
  indicators: readonly string[];
  /** Indicator signal rules whose history the workspace lists. */
  signals: readonly string[];
  panels: readonly Panel[];
  /** Strategies offered first in the backtest panel (XStrategy), ids in the strategy registry. */
  strategies?: readonly string[];
  /** Instruments compared with the main one (XMatrix, XRotation). */
  compare?: readonly string[];
  /** Overrides of the default element states. */
  elements?: Partial<Record<ElementKey, ElementEntry>>;
  /** What the module adds in XA.06, shown as planned. */
  planned: readonly string[];
};

const BASE: Record<ElementKey, ElementEntry> = {
  identity: { state: "here" }, theme: { state: "here" }, search: { state: "here" }, exchange: { state: "here", note: "The search covers every exchange and asset class the platform has data for" },
  timeframe: { state: "here" }, chart: { state: "here" }, tools: { state: "here" },
  parameters: { state: "here", note: "Indicator settings; automatic tools use their documented defaults" },
  results: { state: "here" }, explanations: { state: "here" }, info: { state: "here" }, overlays: { state: "here" }, history: { state: "here" },
  backtest: { state: "pro", note: "Strategy tester in XChart PRO" }, alerts: { state: "pro", note: "Price, drawing and signal alerts in XChart PRO" },
  save: { state: "here" }, source: { state: "here" }, missing: { state: "here" },
  export: { state: "here", note: "Calculated results only; raw prices are not exported" }, access: { state: "here" },
};

export const WORKSPACES: readonly WorkspaceDef[] = [
  {
    id: "xpredictor", panels: ["analyses", "signals"],
    analyses: ["auto-fib-retracement", "auto-fib-extension", "auto-fib-cluster", "auto-pitchfork", "auto-gann-matrix", "auto-gann-fib", "auto-support-zone", "auto-resistance-zone"],
    indicators: ["atr", "pivots"], signals: ["supertrend.flip", "chandelier.stop_cross"],
    planned: ["A reversal-zone engine combining price and time projections", "A historical check of how often each projection's targets were reached"],
  },
  {
    id: "xwave", panels: ["analyses", "signals"],
    analyses: ["auto-swing-trendline", "auto-multi-touch", "auto-fib-lifecycle", "auto-trend-exhaustion"],
    indicators: ["zigzag", "swings"], signals: ["rsi.divergence", "macd.divergence"],
    elements: { tools: { state: "here", note: "Manual Elliott wave tools are in XChart PRO" } },
    planned: ["Candidate wave counts with ranked alternatives", "Forming, confirmed and invalidated states for each count", "Break-of-structure and change-of-character marks"],
  },
  {
    id: "xtrend", panels: ["analyses", "signals"],
    analyses: ["auto-trend-strength", "auto-regression-trendline", "auto-adaptive-trendline", "auto-mtf-trendline", "auto-mtf-channel"],
    indicators: ["adx", "supertrend", "ema"], signals: ["adx.dmi_cross", "supertrend.flip", "ichimoku.cloud_break", "ema.fast_slow_cross"],
    planned: ["Independent multi-timeframe evidence groups with a neutral outcome"],
  },
  {
    id: "xforecast", panels: ["analyses"],
    analyses: ["auto-volatility-cone", "auto-regression-trendline", "auto-quantile-trendline", "auto-pitchfork-volatility"],
    indicators: ["lrchannel", "hv"], signals: [],
    elements: { history: { state: "planned", note: "Forecast error history arrives with the module" } },
    planned: ["Range and regression forecast panels with out-of-sample error tracking", "ARIMA and GARCH models through the quant service (not hosted yet)"],
  },
  {
    id: "xscript", panels: ["xscript", "signals"],
    analyses: [], indicators: [], signals: [],
    elements: { tools: { state: "here", note: "XScript Lab" }, parameters: { state: "here", note: "Script inputs" }, overlays: { state: "here", note: "Applied scripts draw on the chart" }, history: { state: "planned", note: "Script signal history arrives with the module" }, info: { state: "here", note: "Function reference in XScript Lab" } },
    planned: ["A full script editor with diagnostics, versions and a saved-scripts library", "Sending script signals to the strategy tester"],
  },
  {
    id: "xstrategy", panels: ["strategy"],
    analyses: [], indicators: [], signals: [],
    strategies: ["macd-signal-cross", "donchian-breakout", "supertrend-trail", "bb-mean-reversion", "ema-cross", "rsi-pullback"],
    elements: { backtest: { state: "here", note: "Runs the platform's strategy engine on this chart's completed bars" }, history: { state: "here", note: "Simulated trade list" }, parameters: { state: "here", note: "Strategy parameters" }, alerts: { state: "pro", note: "Strategy alerts in XChart PRO" } },
    planned: ["Side-by-side comparison and optimisation in this workspace (both are in XChart PRO today)"],
  },
  {
    id: "xquant", panels: ["analyses"],
    analyses: ["auto-regression-trendline", "auto-volatility-cone", "auto-dominant-cycle"],
    indicators: ["zscore", "hurst", "sharpe", "maxdd"], signals: ["zscore.level_exit"],
    planned: ["Stationarity, cointegration, regression, volatility and regime models through the quant service (not hosted yet)", "Any simulated result labelled as such"],
  },
  {
    id: "xmatrix", panels: ["compare"],
    analyses: [], indicators: [], signals: [], compare: ["NSEIDX:NIFTY BANK", "NSE:RELIANCE", "NSE:INFY"],
    elements: { tools: { state: "here", note: "Date alignment and staleness checks" }, overlays: { state: "here", note: "Compared instruments drawn on the chart, rebased to the main one" }, history: { state: "na" }, backtest: { state: "na" }, alerts: { state: "na" } },
    planned: ["A correlation and relationship matrix computed only on aligned, fresh data"],
  },
  {
    id: "xcycle", panels: ["analyses"],
    analyses: ["auto-dominant-cycle", "auto-gann-matrix"],
    indicators: ["dpo", "ebsw", "cybercycle"], signals: ["ebsw.level_exit", "cybercycle.line_cross"],
    planned: ["Seasonality and expiry-cycle studies", "A history of how past turning windows worked out"],
  },
  {
    id: "xflow", panels: ["analyses", "signals"],
    analyses: ["auto-volume-trendline", "auto-vwap-trendline", "auto-fib-volume", "auto-pitchfork-volume", "auto-orderflow-trendline", "auto-liquidity-trendline"],
    indicators: ["volume", "obv", "cmf", "mfi"], signals: ["obv.ma_cross", "cmf.zero_cross", "mfi.level_exit"],
    planned: ["Footprint, tape and order-flow views once trade-level data is available (nothing is simulated)"],
  },
  {
    id: "xrotation", panels: ["compare"],
    analyses: [], indicators: ["roc"], signals: [], compare: ["NSEIDX:NIFTY BANK", "NSEIDX:NIFTY IT", "NSEIDX:NIFTY AUTO"],
    elements: { tools: { state: "here", note: "Aligned period returns" }, overlays: { state: "na" }, history: { state: "planned", note: "Rotation trails arrive with the module" }, backtest: { state: "na" }, alerts: { state: "na" } },
    planned: ["A relative-strength and momentum rotation chart with trails, using documented original formulas"],
  },
];
export const WORKSPACE_BY_ID: Readonly<Record<string, WorkspaceDef>> = Object.fromEntries(WORKSPACES.map((w) => [w.id, w]));

export function elementsOf(w: WorkspaceDef): Record<ElementKey, ElementEntry> {
  const out = { ...BASE, ...(w.elements ?? {}) } as Record<ElementKey, ElementEntry>;
  if (!w.panels.includes("signals") && !w.elements?.history) out.history = { state: "planned", note: "Arrives with the module" };
  return out;
}

// ---------------------------------------------------------------------------------------------------------------
// Results

export type ResultValue = { key: string; value: string };
export type AnalysisResult = {
  id: string; name: string; requires: readonly DataCapability[];
  status: "ok" | "unavailable";
  /** Numbers the tool reported, one row per key (a tool can report several items, e.g. support and resistance). */
  rows: ResultValue[][];
  evidence: { label: string; value: string }[];
  state: string | null;
  methodology: string | null;
  calculationVersion: string | null;
  invalidation: string | null;
  reasons: string[];
  drawings: DrawingSpec[];
};

/** "side: support, touches: 2" → [{key:"side",value:"support"}, …]; text without "key: value" pairs is one row. */
export function parseSummary(line: string): ResultValue[] {
  const parts = line.split(/,\s*(?=[A-Za-z][\w%]*:\s)/);
  const pairs = parts.map((p) => /^([A-Za-z][\w%]*):\s*(.*)$/.exec(p.trim())).filter((m): m is RegExpExecArray => !!m);
  if (pairs.length !== parts.length) return [{ key: "note", value: line }];
  // Long decimals are shown to 4 places (display only; nothing is recalculated).
  return pairs.map((m) => ({ key: m[1], value: /^-?\d+\.\d{5,}$/.test(m[2]) ? String(Math.round(Number(m[2]) * 1e4) / 1e4) : m[2] }));
}

const fmt = (v: number | string) => (typeof v === "number" ? (Number.isFinite(v) ? String(Math.round(v * 1e4) / 1e4) : "—") : v);

/** Runs one automatic tool at the last completed bar. Unknown ids are reported, never guessed. */
export function runAnalysis(id: string, bars: readonly Bar[], completed: number): AnalysisResult {
  const tool = AUTO_TOOL_BY_ID[id];
  if (!tool) return { id, name: id, requires: [], status: "unavailable", rows: [], evidence: [], state: null, methodology: null, calculationVersion: null, invalidation: null, reasons: [`Unknown tool ${id}`], drawings: [] };
  if (completed < MIN_BARS) return { id, name: tool.name, requires: tool.requires, status: "unavailable", rows: [], evidence: [], state: null, methodology: null, calculationVersion: null, invalidation: null, reasons: [`Needs at least ${MIN_BARS} completed bars; this chart has ${completed}`], drawings: [] };
  const used = bars.slice(0, completed);
  let r: AutoRun;
  try {
    r = tool.run(used as never, used.length - 1);
  } catch (e) {
    return { id, name: tool.name, requires: tool.requires, status: "unavailable", rows: [], evidence: [], state: null, methodology: null, calculationVersion: null, invalidation: null, reasons: [`Calculation failed: ${(e as Error).message}`], drawings: [] };
  }
  const o = r.overlays[0];
  const reasons = r.unavailable.map((u) => `${u.reason}${u.missing.length ? ` (needs ${u.missing.join(", ")})` : ""}`);
  const ok = r.overlays.length > 0 || r.drawings.length > 0;
  return {
    id, name: tool.name, requires: tool.requires, status: ok ? "ok" : "unavailable",
    rows: ok ? r.summary.map(parseSummary) : [],
    evidence: r.overlays.flatMap((x) => x.evidence.map((e) => ({ label: e.label, value: String(fmt(e.value)) }))).slice(0, 12),
    state: o ? currentState(o) : null,
    methodology: o?.methodology ?? null,
    calculationVersion: o?.calculationVersion ?? null,
    invalidation: o?.invalidation?.rule ?? null,
    reasons: ok ? reasons : reasons.length ? reasons : ["No result on this data"],
    drawings: r.drawings,
  };
}

export type SignalEvent = { ruleId: string; rule: string; indicator: string; direction: string; time: number; referencePrice: number; meaning: string };
export type SignalHistory = { events: SignalEvent[]; perRule: { ruleId: string; rule: string; count: number; status: "ok" | "unavailable"; reason?: string }[] };

/** Signal history of the given rules on completed bars, newest first. */
export function signalHistory(ruleIds: readonly string[], bars: readonly Bar[], completed: number, limit = HISTORY_LIMIT): SignalHistory {
  const used = bars.slice(0, completed);
  const events: SignalEvent[] = [];
  const perRule: SignalHistory["perRule"] = [];
  for (const id of ruleIds) {
    const rule = RULE_BY_ID[id];
    if (!rule) { perRule.push({ ruleId: id, rule: id, count: 0, status: "unavailable", reason: "Unknown rule" }); continue; }
    const r = evaluateSignals(rule, used as never);
    if (r.status !== "ok") { perRule.push({ ruleId: id, rule: rule.name, count: 0, status: "unavailable", reason: r.reason }); continue; }
    perRule.push({ ruleId: id, rule: rule.name, count: r.value.signals.length, status: "ok" });
    for (const s of r.value.signals as Signal[]) events.push({ ruleId: id, rule: rule.name, indicator: rule.indicator, direction: s.direction, time: s.time, referencePrice: s.referencePrice, meaning: s.direction === "bullish" ? rule.bullish : s.direction === "bearish" ? rule.bearish : "" });
  }
  events.sort((a, b) => b.time - a.time);
  return { events: events.slice(0, limit), perRule };
}

// ---------------------------------------------------------------------------------------------------------------
// Multi-instrument comparison (XMatrix, XRotation): alignment before any cross-instrument number.

export type SeriesIn = { symbol: string; bars: readonly Bar[] };
export type AlignmentReport = {
  /** Bar times present in every series. */
  common: number;
  firstCommon: number | null;
  lastCommon: number | null;
  series: { symbol: string; bars: number; first: number | null; last: number | null; stale: boolean; behindBars: number; missingInCommonRange: number }[];
  /** Simple price returns over the last N common bars, only when no series is stale. */
  returns: { window: number; values: { symbol: string; pct: number | null }[] }[];
  ok: boolean;
  reasons: string[];
};
export const RETURN_WINDOWS = [20, 60, 120] as const;

/**
 * Aligns daily series on identical bar times. A series is stale when its last bar is older than the newest last bar
 * across the series; then no cross-instrument number is reported (only the alignment table).
 */
export function alignSeries(input: readonly SeriesIn[]): AlignmentReport {
  const reasons: string[] = [];
  const sets = input.map((s) => new Set(s.bars.map((b) => b.t)));
  const lastMax = Math.max(...input.map((s) => s.bars[s.bars.length - 1]?.t ?? -Infinity));
  const common = input.length ? [...sets[0]].filter((t) => sets.every((x) => x.has(t))).sort((a, b) => a - b) : [];
  const firstCommon = common[0] ?? null, lastCommon = common[common.length - 1] ?? null;
  const series = input.map((s, i) => {
    const last = s.bars[s.bars.length - 1]?.t ?? null;
    const behindBars = last === null ? 0 : input.reduce((n, o, j) => (j === i ? n : Math.max(n, o.bars.filter((b) => b.t > last).length)), 0);
    const inRange = firstCommon === null ? 0 : s.bars.filter((b) => b.t >= firstCommon && b.t <= (lastCommon ?? 0)).length;
    return { symbol: s.symbol, bars: s.bars.length, first: s.bars[0]?.t ?? null, last, stale: last === null || last < lastMax, behindBars, missingInCommonRange: inRange - common.length };
  });
  for (const s of series) {
    if (s.bars === 0) reasons.push(`${s.symbol}: no price history`);
    else if (s.stale) reasons.push(`${s.symbol}: last bar is ${s.behindBars} bar(s) behind the newest series`);
  }
  if (common.length < MIN_BARS) reasons.push(`Only ${common.length} common bars; at least ${MIN_BARS} are needed`);
  const ok = input.length >= 2 && reasons.length === 0;
  const byTime = input.map((s) => new Map(s.bars.map((b) => [b.t, b.c])));
  const returns = RETURN_WINDOWS.map((w) => ({
    window: w,
    values: input.map((s, i) => {
      if (!ok || common.length <= w) return { symbol: s.symbol, pct: null };
      const a = byTime[i].get(common[common.length - 1 - w])!, b = byTime[i].get(common[common.length - 1])!;
      return { symbol: s.symbol, pct: a > 0 ? Math.round((b / a - 1) * 1e4) / 100 : null };
    }),
  }));
  return { common: common.length, firstCommon, lastCommon, series, returns, ok, reasons };
}

// ---------------------------------------------------------------------------------------------------------------
// Export and provenance

export type ExportMeta = { product: string; instrument: string; exchange: string; timeframe: string; source: string; lastBarTime: number | null; completedBars: number; generatedAt: string };

/** Export of calculated results with their provenance. Raw prices are not included (data rights). */
export function exportPayload(meta: ExportMeta, analyses: readonly AnalysisResult[], history: SignalHistory | null, extra: Record<string, unknown> = {}) {
  return {
    format: "txp.xchart-suite.results", suiteVersion: SUITE_VERSION, workspaceVersion: WORKSPACE_VERSION, ...meta,
    note: "Calculated results only, on completed bars. Historical observations, not forecasts or advice.",
    analyses: analyses.map((a) => ({ ...a, drawings: undefined })),
    signals: history?.events ?? [],
    ...extra,
  };
}

export function toCsv(analyses: readonly AnalysisResult[]): string {
  const esc = (s: string) => (/[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
  const lines = ["tool,item,key,value,state,calculation_version"];
  for (const a of analyses) a.rows.forEach((row, i) => row.forEach((v) => lines.push([a.name, String(i + 1), v.key, v.value, a.state ?? "", a.calculationVersion ?? ""].map(esc).join(","))));
  return lines.join("\n") + "\n";
}

/** Exchange and asset class shown for a symbol id ("NSE:RELIANCE" → NSE, Equity). */
export function exchangeOf(symbol: string): { exchange: string; assetClass: string } {
  const p = symbol.includes(":") ? symbol.slice(0, symbol.indexOf(":")) : "";
  const map: Record<string, [string, string]> = { NSE: ["NSE", "Equity"], BSE: ["BSE", "Equity"], NSEIDX: ["NSE", "Index"], BSEIDX: ["BSE", "Index"], NFO: ["NSE F&O", "Derivative"], BFO: ["BSE F&O", "Derivative"], DELTA: ["Delta Exchange", "Crypto"] };
  const [exchange, assetClass] = map[p] ?? [p || "—", "—"];
  return { exchange, assetClass };
}
