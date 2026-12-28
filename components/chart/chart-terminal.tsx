"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { PriceChart, type ActiveIndicator, type ChartStyle } from "./price-chart";
import { useBars } from "./use-bars";
import { SymbolSearch } from "./symbol-search";
import { IndicatorPicker } from "./indicator-picker";
import { XScriptLab, useAppliedScripts } from "./xscript-lab";
import type { ChartEngine, CrosshairInfo, Marker } from "./engine";
import { fmtPrice } from "./engine";
import { newIndicator } from "@/lib/ta/indicator-settings";
import { CHART_INDICATOR_BY_ID } from "@/lib/ta/chart-catalog";
import { runXScript, XScriptError, type XInput, type XResult } from "@/lib/xscript/xscript";
import { LAYOUT_PRESETS, TOOL_SHORTCUTS, type WorkspaceAction } from "@/lib/xchart-pro/workspace";
import { MODULE_COLORS, tint } from "@/lib/xchart-pro/tokens";
import { RECENT_KEY, pushRecent, sanitizeRecent } from "@/lib/xchart-suite/context";
import { BottomPanel, DrawingRail, QuickToolbar, SidePanel, TopMenuBar, type DrawingControlState } from "./pro/workspace-ui";
import { ThemeToggle } from "../theme-toggle";
import { useChartDrawings } from "./pro/use-chart-drawings";
import { DrawingAlerts, DrawingObjectTree, DrawingProperties } from "./pro/drawing-panels";
import { useDrawingSync } from "./pro/use-drawing-sync";
import { useChartPatterns } from "./pro/use-chart-patterns";
import { useChartStrategy } from "./pro/use-chart-strategy";
import { DEFAULT_XVOLUME, useChartXVolume, type XVolumeSettings } from "./pro/use-chart-xvolume";
import type { ProfilePeriod } from "@/lib/xchart-pro/analytics/xvolume";
import { XVolumeDetails, XVolumeStrip } from "./pro/xvolume-panel";
import { DEFAULT_SWEEPS, SweepStrip, useChartSweeps, type SweepSettings } from "./pro/use-chart-sweeps";
import { DEFAULT_GEX, GexStrip, isGexLabelLayer, useChartGex, type GexSettings } from "./pro/use-chart-gex";
import { XGammaChainPanel } from "./pro/xgamma-chain-panel";
import { XGammaPrimePanel } from "./pro/xgamma-prime-panel";
import { XGammaInstitutionalPanel } from "./pro/xgamma-institutional-panel";
import { XPortfolioRiskPanel } from "./pro/xportfolio-risk-panel";
import { XFreezePanel } from "./pro/xfreeze-panel";
import { DEFAULT_XREVERSAL, XReversalStrip, useChartXReversal, type XReversalSettings } from "./pro/use-chart-xreversal";
import { DEFAULT_XVTRACKER, XVTrackerStrip, useChartXVTracker, type XVTrackerSettings } from "./pro/use-chart-xvtracker";
import { DEFAULT_XFRAME, XFrameStrip, useChartXFrame, type XFrameSettings } from "./pro/use-chart-xframe";
import { DEFAULT_XEFFORT, XEffortStrip, useChartXEffort, type XEffortSettings } from "./pro/use-chart-xeffort";
import { PatternBuilder, usePatternRun, useUserPatterns } from "./pro/pattern-builder";
import { AutoPatternsPanel } from "./pro/auto-patterns-panel";
import { AutoDrawPanel, type ModuleState, type ScopeAction } from "./pro/auto-draw-panel";
import { HandoffPanel, type SourceChoices } from "./pro/handoff-panel";
import { signalConfigDiff, sourcePatternTypes, sourceSpec, type HandoffSource } from "@/lib/xchart-pro/handoff/source";
import { effectiveParams as signalParams } from "@/lib/xchart-pro/signals/settings";
import { ExplainPanel } from "./pro/explain-panel";
import { aiSignalsLine, BROKER_SIGNALS_NOTE, EOD_FILES_SOURCE, MAX_AI_SIGNAL_RULES } from "@/lib/xchart-pro/signals/ai-context";
import { SIGNAL_RULES } from "@/lib/xchart-pro/signals/registry";
import { AUTO_PATTERN_TYPES, customType } from "@/lib/xchart-pro/patterns/autodraw";
import { useAutoDraw } from "./pro/use-auto-draw";
import { editableCopies } from "@/lib/xchart-pro/autodraw/host";
import { AUTO_DRAW_BY_ID, AUTO_DRAW_ITEMS, moduleDiff, type AutoDrawModule } from "@/lib/xchart-pro/autodraw/catalog";
import { AUTO_DRAW_KEY, EMPTY_STORE, applyToAll, keepForSymbol, restoreDefaults, sanitizeStore, saveEdit, settingsFor, followShared, type AutoDrawSettings, type AutoDrawStore } from "@/lib/xchart-pro/autodraw/settings";
import { useAutoPatterns } from "./pro/use-auto-patterns";
import { XSignalConsensusPanel } from "./pro/xsignal-consensus-panel";
import { consensusPatternTypes, useXSignalConsensus } from "./pro/use-xsignal-consensus";
import { loadConsensus, persistConsensus } from "@/lib/xchart-pro/consensus/builder";
import type { ConsensusSpec } from "@/lib/xchart-pro/consensus/spec";
import { DEFAULT_AUTO_SETTINGS, EMPTY_SELECTION, effectiveSettings, servedDetectTf, sanitizeSelection, sanitizeSettings, settingAvailability, type AutoDetection, type AutoSelection, type AutoSettings } from "@/lib/xchart-pro/patterns/autodraw-run";
import type { PatternSpec } from "@/lib/xchart-pro/patterns/xpattern";
import { DEFAULT_XSMARTZONES, XSmartZonesStrip, useChartXSmartZones, type XSmartZonesSettings } from "./pro/use-chart-xsmartzones";
import type { SnapshotFactor } from "@/lib/xchart-pro/studies/xsmartzones";
import { DEFAULT_XINTEREST, useChartXInterest, type XInterestSettings } from "./pro/use-chart-xinterest";
import { XInterestDetails, XInterestStrip } from "./pro/xinterest-panel";
import { ChartTypeStrip, CompareStrip, type CompareItem } from "./pro/chart-type-panel";
import { TERMINAL_CHART_TYPES, isPriceStyle, isTerminalStyle, rebaseCompare } from "@/lib/xchart-pro/chart-types";
import type { DerivedKind } from "@/lib/xchart-sdk/derived/types";
import type { DrawingSpec } from "@/lib/xchart-sdk/drawings/types";
import { levelDrawings } from "@/lib/xchart-pro/gamma/levels";
import type { CompareSeries, DerivedInfo } from "./price-chart";
import { XRiskStrip } from "./pro/xrisk-panel";
import { OptionVisionStrip, TradeVisionStrip } from "./pro/vision-panel";
import { useChartConsensus, useChartOptionVision, useChartTradeVision } from "./pro/use-chart-vision";
import { XIntelOverlayPanel, overlayLayer, useXIntelOverlays } from "./pro/xintel-overlays";
import { anyOverlayOn, barEndAt, cutForReplay, replayCursorAt, sanitizeWorkspace } from "@/lib/xchart-pro/xintel-overlays";
import { ConsensusStrip } from "./pro/consensus-panel";
import { DEFAULT_OPTIONVISION_LAYERS, optionVisionAvailability, tradeVisionAvailability, type OptionVisionLayers } from "@/lib/xchart-pro/vision";
import { ReplayStrip, useReplayView } from "./pro/replay-panel";
import { XReplayTrade, type TicketInput } from "./pro/xreplay-trade";
import { DEFAULT_SIM, MAX_ORDERS, exportSession, fillMarkers, rewind, simulate, type Cancels, type SimOrder, type SimSettings } from "@/lib/xchart-pro/replay/xreplay-pro";
import { REPLAY_SPEEDS, clampCursor, defaultStart, hiddenDrawingIds, oiCutoff } from "@/lib/xchart-pro/replay";
import type { PositionLevels } from "@/lib/xchart-pro/risk/xrisk";
import { useUserStrategies } from "./pro/use-user-strategies";
import { StrategyBuilder } from "./pro/strategy-builder";
import { StrategyTester } from "./pro/strategy-tester";
import { blankStrategy, copyStrategy } from "@/lib/xchart-pro/strategy/builder";
import type { StrategySpec } from "@/lib/xchart-pro/strategy/spec";
import { STRATEGIES, STRATEGY_BY_ID } from "@/lib/xchart-pro/strategy/registry";
import { ChartCell, toActive, toCell } from "./pro/chart-cell";
import { XTemplatesPanel } from "./pro/xtemplates-panel";
import { useCrossSync } from "./pro/cross-sync";
import { MTF_TEMPLATE, createCrossBus, resolveTemplate, type Applied, type Link, type TplIndicator, type WorkspaceState } from "@/lib/xchart-pro/templates/xtemplates";
import { readStyleTemplates, replaceStyleTemplates } from "@/lib/xchart-pro/style-templates";
import { sanitizeQuickPrefs } from "@/lib/xchart-pro/workspace";
import { ChartsMenu } from "./pro/charts-menu";
import { useSavedCharts } from "./pro/use-saved-charts";
import { addChart, cellPlacement, checkSetup, gridTemplate, removeChart, setGrid, type ChartCellConfig, type ChartSetup, type GridId } from "@/lib/xchart-pro/chart-grid";

/** Registry strategies grouped by category, in registry order. */
const STRATEGY_GROUPS = [...new Set(STRATEGIES.map((s) => s.category))].map((c) => [c, STRATEGIES.filter((s) => s.category === c)] as const);
import { FILTER_LABELS, FILTERS_BY_KIND, toPolylineSpec, type PatternFilter, type PatternKind } from "@/lib/xchart-pro/pattern-markers";
import { REGISTERED_TOOL_IDS, TOOL_REGISTRY } from "@/lib/xchart-pro/registry";
import { AUTO_TOOL_BY_ID, type AutoRun } from "@/lib/xchart-pro/auto-tools";

import { RAIL_TOOL_IDS as RAIL_TOOLS, QUICK_OVERLAYS } from "@/lib/xchart-pro/rail-tools";
import { evaluateAlert } from "@/lib/xchart-pro/alerts";
import { timeAxis } from "@/lib/xchart-pro/time-axis";
import { DataCapabilityPanel } from "./pro/data-capability-panel";
import { SignalsPanel, type SignalAlert } from "./pro/signals-panel";
import { useChartSignals } from "./pro/use-chart-signals";
import { addSignal, alertKey, applyModes, baselineAlerts, modeShows, applyToLayout, labelWord, newAlerts, portableConfigs, sanitizeConfigs, syncParams, type SignalConfig } from "@/lib/xchart-pro/signals/settings";
import { tfSeconds } from "@/lib/xchart-pro/pattern-markers";
import { RadarPanel } from "./pro/radar-panel";
import { TapePanel } from "./pro/tape-panel";
import { DomPanel } from "./pro/dom-panel";
import { FootprintPanel, type FootprintView } from "./pro/footprint-panel";
import { AnalysisEnginesPanel } from "./pro/analysis-engines-panel";
import { useAnalysisEngines } from "./pro/use-analysis-engines";
import * as AE from "@/lib/xchart-suite/analysis-engines";
import { chartTypeBlock } from "@/lib/xchart-pro/contracts/engines";
import { exportDrawings, importDrawings, isLegacyDrawing, migrateLegacy, toDrawingData, validateInstance, type DrawingInstance, type InstanceContext } from "@/lib/xchart-pro/instance";

const EOD_TFS = ["1D", "1W", "1M"];
const LIVE_TFS = ["1m", "5m", "15m", "30m", "1h", "4h", "1D", "1W"];
const COMPARE_COLORS = ["#38bdf8", "#f472b6", "#facc15"];
const MAX_COMPARE = 3;

/** Drawings are v2 instances rendered by the single SDK drawing engine (B.03); legacy saves are migrated on load. */
/** `signals` (S.02) is optional so layouts saved before it load unchanged. */
type Layout = { indicators: ActiveIndicator[]; drawings: DrawingInstance[]; style: ChartStyle; typeSettings?: Partial<Record<DerivedKind, Record<string, unknown>>>; signals?: SignalConfig[]; paneSizes?: Record<string, number> };
/**
 * Saved pane heights: positive finite numbers by pane id, at most 40 entries. Ids are whatever PriceChart emits
 * ("main", an indicator uid, or `xs-<script title>`, which can contain spaces), so any printable id up to 160
 * characters is kept; control characters and prototype keys are not.
 */
function sanitizePaneSizes(raw: unknown): Record<string, number> | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>).slice(0, 40)) if (PANE_ID.test(k) && !PROTO_KEYS.has(k) && typeof v === "number" && Number.isFinite(v) && v > 0 && v < 100_000) out[k] = Math.round(v);
  return Object.keys(out).length ? out : undefined;
}
const PANE_ID = /^[^\u0000-\u001f\u007f]{1,160}$/;
const PROTO_KEYS = new Set(["__proto__", "constructor", "prototype"]);
const CHART_HEIGHT_KEY = "txp.chart.height.v1";
/** Chart heights from 320 px to 2400 px; anything else falls back to the default. */
const clampChartHeight = (h: number) => Math.round(Math.min(2400, Math.max(320, h)));
function readChartHeight(): number | null {
  try { const v = Number(localStorage.getItem(CHART_HEIGHT_KEY)); return Number.isFinite(v) && v > 0 ? clampChartHeight(v) : null; } catch { return null; }
}
const EMPTY_SIGNALS: SignalConfig[] = [];
/** A signal configuration the chart evaluates (markers or alerts on), as useChartSignals decides. */
const aiModeOn = (m: SignalConfig["mode"]) => { const v = modeShows(m); return v.markers || v.alerts; };
const EMPTY_MARKERS: Marker[] = [];
const EMPTY_TYPES: string[] = [];
const SIGNALS_DEFAULT_KEY = "txp.xpro.signals.default";
const AUTO_PATTERNS_KEY = "txp.xpro.autopatterns.v1";
const SIGNAL_ALERTS_KEY = "txp.xpro.signal-alerts.v1";
/** An indicator added for a signal: the user's saved defaults for that indicator, then the signal's parameters. */
const signalIndicator = (id: string, uid: string, params: Record<string, number> = {}): ActiveIndicator => {
  const base = newIndicator(CHART_INDICATOR_BY_ID[id]);
  return { ...base, uid, params: { ...base.params, ...params } };
};
const CHART_ID = "charts-main";
const instrumentOf = (symbol: string) => ({ exchange: symbol.split(":")[0], symbol: symbol.split(":").slice(1).join(":") || symbol });
/** Local (browser) drawings are owned by the local workspace; server ownership arrives with B.16/B.67 sync. */
const ctxOf = (symbol: string): InstanceContext => ({ owner: "local", instrument: instrumentOf(symbol), chartId: CHART_ID });

/** Saved drawings → v2 instances: v2 kept when valid, legacy {kind,a,b} migrated, anything else dropped. */
export function restoreDrawings(raw: unknown, symbol: string, now = Math.floor(Date.now() / 1000)): DrawingInstance[] {
  if (!Array.isArray(raw)) return [];
  const ctx = ctxOf(symbol);
  const out: DrawingInstance[] = [];
  raw.slice(0, 500).forEach((d, i) => {
    const inst = isLegacyDrawing(d) ? migrateLegacy(d, i, ctx, now) : (d as DrawingInstance);
    if (!validateInstance(inst).length && !out.some((x) => x.id === inst.id)) out.push(inst);
  });
  return out;
}
const DEFAULT_LAYOUT: Layout = {
  indicators: [
    { uid: "d1", id: "ema", params: { length: 20 } },
    { uid: "d2", id: "ema", params: { length: 50 } },
    { uid: "d3", id: "volume", params: { length: 20 } },
    { uid: "d4", id: "rsi", params: { length: 14 } },
  ],
  drawings: [],
  style: "candles",
};

function loadLayout(symbol: string): Layout {
  try {
    const raw = localStorage.getItem(`txp.layout.${symbol}`) ?? localStorage.getItem("txp.layout.default");
    const own = !!localStorage.getItem(`txp.layout.${symbol}`);
    let out: Layout = DEFAULT_LAYOUT;
    if (raw) {
      const l = JSON.parse(raw) as Partial<Layout>;
      out = { indicators: l.indicators ?? DEFAULT_LAYOUT.indicators, drawings: own ? restoreDrawings(l.drawings, symbol) : [], style: isTerminalStyle(l.style) ? l.style : "candles", typeSettings: l.typeSettings && typeof l.typeSettings === "object" ? l.typeSettings : undefined, signals: sanitizeConfigs(l.signals), paneSizes: sanitizePaneSizes(l.paneSizes) };
    }
    // A chart opened for the first time gets the signals saved with "Use for new charts", re-linked to its indicators.
    if (!own) {
      const defs = sanitizeConfigs(JSON.parse(localStorage.getItem(SIGNALS_DEFAULT_KEY) ?? "[]"));
      if (defs.length) out = { ...out, ...applyToLayout(out, defs, [], signalIndicator, `d${Date.now()}`) };
    }
    return out;
  } catch {}
  return DEFAULT_LAYOUT;
}

type Template = { name: string; indicators: { id: string; params: Record<string, number> }[] };
const TEMPLATES_KEY = "txp.xpro.templates";
function readTemplates(): Template[] {
  try {
    const t = JSON.parse(localStorage.getItem(TEMPLATES_KEY) ?? "[]");
    return Array.isArray(t) ? t.filter((x) => x && typeof x.name === "string" && Array.isArray(x.indicators)).slice(0, 50) : [];
  } catch {
    return [];
  }
}

const SIM_KEY = "txp.xpro.replaysim.v1";

function download(name: string, href: string) {
  const a = document.createElement("a");
  a.href = href;
  a.download = name;
  a.click();
}

export function ChartTerminal({ engineLocks = {} }: { engineLocks?: Readonly<Record<string, string>> } = {}) {
  const router = useRouter();
  const params = useSearchParams();
  const symbol = params.get("symbol") || "NSEIDX:NIFTY 50";
  const isLive = symbol.startsWith("DELTA:");
  const tf = params.get("tf") ?? (isLive ? "1h" : "1D");
  const loaded = useBars(symbol, tf);
  // XReplay (B.27): one cut of the series; every consumer below reads `data`, so nothing sees bars after the cursor.
  const [replayRaw, setReplay] = useState<{ key: string; cursor: number; playing: boolean; speed: number; anchor: number; pre: string[] } | null>(null);
  const replay = replayRaw && replayRaw.key === `${symbol}|${tf}` && loaded.bars.length ? replayRaw : null;
  const replayCursor = replay ? clampCursor(replay.cursor, loaded.bars.length) : null;
  const data = useReplayView(loaded, replayCursor);
  const loadedTimes = useMemo(() => loaded.bars.map((b) => b.t), [loaded.bars]);
  // XI.03: owner-only XIntelligence overlays, OFF by default and saved per workspace (`ws`); hidden during replay
  // (positions after the cursor would leak the future). Nothing here starts or stops agent research.
  const overlayWs = sanitizeWorkspace(params.get("ws"));
  // XI.20: `rec` = a recommendation opened from the archive (its original levels are drawn when Historical is on).
  const focusRec = /^\d{1,15}$/.test(params.get("rec") ?? "") ? Number(params.get("rec")) : null;
  const xio = useXIntelOverlays({ symbol, ws: overlayWs, times: loadedTimes, tf, rec: focusRec });
  const [xioOpen, setXioOpen] = useState(focusRec !== null);
  // During replay only archived recommendations and decisions recorded before the cursor's bar closed are drawn.
  const xioCut = replayCursor !== null && loadedTimes.length ? barEndAt(loadedTimes, replayCursor, tf) : null;
  const xioReplayLayer = useMemo(
    () => (xioCut !== null && xio.available && xio.result && anyOverlayOn(xio.prefs) ? overlayLayer(cutForReplay(xio.result, xioCut), loadedTimes, tf) : null),
    [xioCut, xio.available, xio.result, xio.prefs, loadedTimes, tf],
  );
  const replayPlaying = !!replay?.playing, replaySpeed = replay?.speed ?? 1, replayN = loaded.bars.length;
  useEffect(() => {
    if (!replayPlaying) return;
    const id = setInterval(() => setReplay((r) => {
      if (!r) return r;
      const next = Math.min(replayN - 1, r.cursor + 1);
      return { ...r, cursor: next, playing: next < replayN - 1 };
    }), 1000 / replaySpeed);
    return () => clearInterval(id);
  }, [replayPlaying, replaySpeed, replayN]);
  const [sim, setSim] = useState<{ key: string; firstT: number; orders: SimOrder[]; cancels: Cancels; settings: SimSettings }>(() => {
    try {
      const v = JSON.parse(localStorage.getItem(SIM_KEY) ?? "null");
      if (v && typeof v.key === "string" && typeof v.firstT === "number" && Array.isArray(v.orders) && v.cancels && typeof v.cancels === "object" && v.settings) return { key: v.key, firstT: v.firstT, orders: v.orders.slice(0, MAX_ORDERS), cancels: v.cancels, settings: { ...DEFAULT_SIM, ...v.settings } };
    } catch {}
    return { key: "", firstT: 0, orders: [], cancels: {}, settings: DEFAULT_SIM };
  });
  const [simOpen, setSimOpen] = useState(false);
  const simKey = `${symbol}|${tf}`, simFirstT = loaded.bars[0]?.t ?? 0;
  const simMatches = sim.key === simKey && sim.firstT === simFirstT;
  const tfs = data.tfs.length ? data.tfs : isLive ? LIVE_TFS : EOD_TFS;

  const [layout, setLayout] = useState<Layout>(DEFAULT_LAYOUT);
  const [loadedFor, setLoadedFor] = useState<string | null>(null);
  const [picker, setPicker] = useState(false);
  const [lab, setLab] = useState(false);
  const [applied, setApplied] = useAppliedScripts();
  const [savedNote, setSavedNote] = useState<string | null>(null);
  const [dialog, setDialog] = useState<null | "presets" | "templates" | "settings">(null);
  const [panel, setPanel] = useState(false);
  const [panelTab, setPanelTab] = useState("object-tree");
  const [bottom, setBottom] = useState(false);
  const [cross, setCross] = useState<CrosshairInfo>(null);
  const [colorBlind, setColorBlind] = useState(false);
  const [patternsOn, setPatternsOn] = useState(false);
  const [patternFilter, setPatternFilter] = useState<PatternFilter>("all");
  const [patternKind, setPatternKind] = useState<PatternKind>("candles");
  const [strategyOn, setStrategyOn] = useState(false);
  const [strategyId, setStrategyId] = useState(STRATEGIES[0].id);
  const [strategyParams, setStrategyParams] = useState<Record<string, number>>({});
  const [builderSpec, setBuilderSpec] = useState<StrategySpec | null>(null);
  const [testerOn, setTesterOn] = useState(false);
  const [testerTab, setTesterTab] = useState<"report" | "compare">("report");
  const [xvOn, setXvOn] = useState(false);
  const [xv, setXv] = useState<XVolumeSettings>(DEFAULT_XVOLUME);
  const [xiOn, setXiOn] = useState(false);
  const [derivedInfo, setDerivedInfo] = useState<DerivedInfo>(null);
  const [compareOn, setCompareOn] = useState(false);
  const [compareSyms, setCompareSyms] = useState<{ symbol: string; color: string }[]>([]);
  const [compareData, setCompareData] = useState<Record<string, { status: "loading" | "ok" | "error"; bars?: { t: number; c: number }[]; note?: string }>>({});
  const [xi, setXi] = useState<XInterestSettings>(DEFAULT_XINTEREST);
  const [xrOn, setXrOn] = useState(false);
  const [ovOn, setOvOn] = useState(false);
  const [ovExpiry, setOvExpiry] = useState<{ u: string; e: string } | null>(null);
  const [ovLayers, setOvLayers] = useState<OptionVisionLayers>(DEFAULT_OPTIONVISION_LAYERS);
  const [tvOn, setTvOn] = useState(false);
  const [tvHorizon, setTvHorizon] = useState("swing");
  const [tvAnnotate, setTvAnnotate] = useState<string | null>(null);
  const [tvVisible, setTvVisible] = useState<Record<string, boolean>>({});
  const [maOn, setMaOn] = useState(false);
  const [dataCapOn, setDataCapOn] = useState(false);
  const [radarOn, setRadarOn] = useState(false);
  const [footView, setFootView] = useState<FootprintView | null>(null);
  const [tapeOn, setTapeOn] = useState<false | "tape" | "big" | "classify">(false);
  const [domOn, setDomOn] = useState<false | "ladder" | "heatmap" | "analysis">(false);
  const [sweepOn, setSweepOn] = useState(false);
  const [xrevOn, setXrevOn] = useState(false);
  const [xrevSet, setXrevSet] = useState<XReversalSettings>(DEFAULT_XREVERSAL);
  const [xvtOn, setXvtOn] = useState(false);
  const [xvtSet, setXvtSet] = useState<XVTrackerSettings>(DEFAULT_XVTRACKER);
  const [xszOn, setXszOn] = useState(false);
  const [xfOn, setXfOn] = useState(false);
  const [xfSet, setXfSet] = useState<XFrameSettings>(DEFAULT_XFRAME);
  const [xeOn, setXeOn] = useState(false);
  const [signalsOn, setSignalsOn] = useState(false);
  const [signalNote, setSignalNote] = useState<string | null>(null);
  const [signalAlerts, setSignalAlerts] = useState<SignalAlert[]>([]);
  const [pbOpen, setPbOpen] = useState<false | "build" | "backtest">(false);
  // XPattern AutoDraw (S.03): selection, favourites, templates and settings, kept in this browser for every chart.
  const [autoOn, setAutoOn] = useState(false);
  const [autoSel, setAutoSelRaw] = useState<AutoSelection>(EMPTY_SELECTION);
  const [autoSet, setAutoSetRaw] = useState<AutoSettings>(DEFAULT_AUTO_SETTINGS);
  useEffect(() => {
    let raw: { selection?: unknown; settings?: unknown } = {};
    try { raw = JSON.parse(localStorage.getItem(AUTO_PATTERNS_KEY) ?? "{}") ?? {}; } catch {}
    Promise.resolve().then(() => { setAutoSelRaw(sanitizeSelection(raw.selection)); setAutoSetRaw(sanitizeSettings(raw.settings)); });
  }, []);
  const persistAuto = (selection: AutoSelection, settings: AutoSettings) => { try { localStorage.setItem(AUTO_PATTERNS_KEY, JSON.stringify({ selection, settings })); } catch {} };
  const setAutoSel = (x: AutoSelection) => { const v = sanitizeSelection(x); setAutoSelRaw(v); persistAuto(v, autoSet); };
  const setAutoSet = (x: AutoSettings) => { const v = sanitizeSettings(x); setAutoSetRaw(v); persistAuto(autoSel, v); };
  /** A template sets selection and settings together, saved as one record. */
  const applyAutoTemplate = (sel: AutoSelection, set: AutoSettings) => { const a = sanitizeSelection(sel), b = sanitizeSettings(set); setAutoSelRaw(a); setAutoSetRaw(b); persistAuto(a, b); };
  // Auto Draw (S.05): automatic analytical drawings; one configuration for all instruments plus per-instrument overrides.
  const [adOpen, setAdOpen] = useState(false);
  // Analysis Engines (XA.05): the eleven XChart Suite engines on this chart. Plan locks come from the server.
  const [aeOpen, setAeOpen] = useState(false);
  const [aeStoreRaw, setAeStoreRaw] = useState<AE.EngineStore>(AE.EMPTY_STORE);
  useEffect(() => {
    let raw: unknown = null;
    try { raw = JSON.parse(localStorage.getItem(AE.ENGINES_KEY) ?? "null"); } catch {}
    Promise.resolve().then(() => setAeStoreRaw(AE.sanitizeStore(raw)));
  }, []);
  const aeStore = useMemo(() => AE.withoutLocked(aeStoreRaw, engineLocks), [aeStoreRaw, engineLocks]);
  const setAeStore = (next: AE.EngineStore) => { const v = AE.sanitizeStore(next); setAeStoreRaw(v); try { localStorage.setItem(AE.ENGINES_KEY, JSON.stringify(v)); } catch {} };
  // Send to (S.06): one source (signal rule, pattern detector or consensus rule) handed to the other XChart tools.
  const [hoOpen, setHoOpen] = useState(false);
  const [hoSource, setHoSource] = useState<HandoffSource | null>(null);
  const [adStore, setAdStoreRaw] = useState<AutoDrawStore>(EMPTY_STORE);
  useEffect(() => {
    let raw: unknown = null;
    try { raw = JSON.parse(localStorage.getItem(AUTO_DRAW_KEY) ?? "null"); } catch {}
    Promise.resolve().then(() => setAdStoreRaw(sanitizeStore(raw)));
  }, []);
  const setAdStore = (next: AutoDrawStore) => { const v = sanitizeStore(next); setAdStoreRaw(v); try { localStorage.setItem(AUTO_DRAW_KEY, JSON.stringify(v)); } catch {} };
  const [xgcOpen, setXgcOpen] = useState(false);
  const [xgpOpen, setXgpOpen] = useState(false);
  const [xgiOpen, setXgiOpen] = useState(false);
  const [xprOpen, setXprOpen] = useState<false | "risk" | "journal">(false);
  const [xfzOpen, setXfzOpen] = useState(false);
  const [quickKey, setQuickKey] = useState(0);
  const [pbShown, setPbShown] = useState<PatternSpec | null>(null);
  const [xeSet, setXeSet] = useState<XEffortSettings>(DEFAULT_XEFFORT);
  const [xszSet, setXszSet] = useState<XSmartZonesSettings>(DEFAULT_XSMARTZONES);
  const [gexOn, setGexOn] = useState(false);
  const [gexSet, setGexSet] = useState<GexSettings>(DEFAULT_GEX);
  // GEX / DEX buttons: open the exposure strip on that Greek, or close it when it already shows that Greek.
  const openGreek = useCallback((k: GexSettings["greek"]) => {
    if (gexOn && gexSet.view === "exposure" && gexSet.greek === k) { setGexOn(false); return; }
    setGexSet((s) => ({ ...s, greek: k, view: "exposure" })); setGexOn(true);
  }, [gexOn, gexSet.greek, gexSet.view]);
  // Options flow (B.45): the same strip in its flow view (observed volume, estimated premium), or close it when already showing flow.
  const openFlow = useCallback(() => {
    if (gexOn && gexSet.view === "flow") { setGexOn(false); return; }
    setGexSet((s) => ({ ...s, view: "flow" })); setGexOn(true);
  }, [gexOn, gexSet.view]);
  const [sweepSet, setSweepSet] = useState<SweepSettings>(DEFAULT_SWEEPS);
  const [maRun, setMaRun] = useState<string | null>(null);
  const userStrategies = useUserStrategies();
  const savedCharts = useSavedCharts();
  // Multi-chart layout: cell 0 is this terminal's main chart; `extra` holds the other charts (B.31 owner request).
  const [extra, setExtra] = useState<ChartCellConfig[]>([]);
  const [gridId, setGridId] = useState<GridId>("1");
  const [currentChart, setCurrentChart] = useState<{ id: string; name: string } | null>(null);
  const pendingMain = useRef<ChartCellConfig | null>(null);
  // Chart linking (B.67): extra charts follow the main symbol and/or show the main chart's crosshair time.
  const [link, setLink] = useState<Link>({ symbol: false, crosshair: false });
  const crossBus = useMemo(() => createCrossBus(), []);
  const engineRef = useRef<ChartEngine | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  // Chart height (px) chosen by dragging the handle under the chart; null keeps the default (fills the viewport).
  const chartBoxRef = useRef<HTMLDivElement>(null);
  const [chartHeight, setChartHeight] = useState<number | null>(null);
  useEffect(() => {
    Promise.resolve().then(() => { const v = readChartHeight(); if (v !== null) setChartHeight(v); });
  }, []);
  const saveChartHeight = useCallback((h: number | null) => {
    const v = h === null ? null : clampChartHeight(h);
    setChartHeight(v);
    try { if (v === null) localStorage.removeItem(CHART_HEIGHT_KEY); else localStorage.setItem(CHART_HEIGHT_KEY, String(v)); } catch {}
  }, []);
  const startChartResize = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    const box = chartBoxRef.current;
    if (!box) return;
    e.preventDefault();
    const y0 = e.clientY, h0 = box.getBoundingClientRect().height;
    const move = (ev: PointerEvent) => setChartHeight(clampChartHeight(h0 + ev.clientY - y0));
    const up = (ev: PointerEvent) => { window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up); saveChartHeight(h0 + ev.clientY - y0); };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  }, [saveChartHeight]);
  const fileRef = useRef<HTMLInputElement>(null);

  // XChart Suite landing page: recent instruments (this browser only).
  useEffect(() => {
    try { localStorage.setItem(RECENT_KEY, JSON.stringify(pushRecent(sanitizeRecent(JSON.parse(localStorage.getItem(RECENT_KEY) ?? "[]")), symbol, tf, Date.now()))); } catch { /* storage unavailable */ }
  }, [symbol, tf]);
  useEffect(() => {
    const l = loadLayout(symbol);
    let labOpen = false, panelOpen = false, cb = false;
    try {
      localStorage.setItem("txp.chart.last", symbol);
      labOpen = localStorage.getItem("txp.lab.open") === "1";
      panelOpen = localStorage.getItem("txp.xpro.panel") === "1";
      cb = localStorage.getItem("txp.xpro.colorblind") === "1";
    } catch {}
    const pm = pendingMain.current;
    const restored = pm && pm.symbol === symbol ? { ...l, style: (isTerminalStyle(pm.style) ? pm.style : l.style) as ChartStyle, indicators: toActive(pm.indicators, `m${Date.now()}`) } : l;
    if (pm && pm.symbol === symbol) pendingMain.current = null;
    Promise.resolve().then(() => {
      setLayout(restored);
      setLoadedFor(symbol);
      setLab(labOpen);
      setPanel(panelOpen && window.innerWidth >= 768);
      setColorBlind(cb);
    });
  }, [symbol]);

  useEffect(() => {
    if (loadedFor !== symbol) return;
    try { localStorage.setItem(`txp.layout.${symbol}`, JSON.stringify(layout)); } catch {}
  }, [layout, symbol, loadedFor]);

  // The unsaved multi-chart arrangement survives a reload in this browser.
  useEffect(() => {
    try {
      const raw = JSON.parse(localStorage.getItem("txp.xpro.grid.v1") ?? "null") as { grid?: unknown; extra?: unknown; current?: { id?: unknown; name?: unknown }; link?: { symbol?: unknown; crosshair?: unknown } } | null;
      if (!raw || !Array.isArray(raw.extra)) return;
      const c = checkSetup({ v: 1, grid: raw.grid, cells: [{ symbol: "NSEIDX:NIFTY 50", tf: "1D", style: "candles", indicators: [] }, ...raw.extra] });
      if (!c.ok) return;
      const cur = raw.current && typeof raw.current.id === "string" && typeof raw.current.name === "string" ? { id: raw.current.id, name: raw.current.name } : null;
      const lk = { symbol: raw.link?.symbol === true, crosshair: raw.link?.crosshair === true };
      Promise.resolve().then(() => { setExtra(c.setup.cells.slice(1)); setGridId(c.setup.grid); setCurrentChart(cur); setLink(lk); });
    } catch {}
  }, []);
  useEffect(() => {
    try { localStorage.setItem("txp.xpro.grid.v1", JSON.stringify({ grid: gridId, extra, current: currentChart, link })); } catch {}
  }, [gridId, extra, currentChart, link]);
  // Symbol link: every extra chart shows the main instrument (its own timeframe, type and indicators stay).
  useEffect(() => {
    if (!link.symbol) return;
    const live = symbol.startsWith("DELTA:");
    if (extra.every((c) => c.symbol === symbol)) return;
    Promise.resolve().then(() => setExtra((x) => (x.every((c) => c.symbol === symbol) ? x : x.map((c) => (c.symbol === symbol ? c : { ...c, symbol, tf: c.symbol.startsWith("DELTA:") === live ? c.tf : live ? "1h" : "1D" })))));
    // `extra` is a dependency so a replaced arrangement (opened saved chart, applied template) is re-linked too.
  }, [symbol, link.symbol, extra]);

  const note = (s: string) => {
    setSavedNote(s);
    setTimeout(() => setSavedNote(null), 2500);
  };
  // XSignal Consensus (S.04): saved rules (no instrument or timeframe), kept in this browser; enabled rules run on every chart.
  const [csOpen, setCsOpen] = useState(false);
  const [csSpecs, setCsSpecsRaw] = useState<ConsensusSpec[]>([]);
  useEffect(() => { Promise.resolve().then(() => setCsSpecsRaw(loadConsensus(typeof localStorage === "undefined" ? null : localStorage))); }, []);
  const setCsSpecs = (list: ConsensusSpec[]) => { setCsSpecsRaw(list); if (!persistConsensus(typeof localStorage === "undefined" ? null : localStorage, list)) note("Consensus rules could not be saved in this browser"); };
  // The rule being edited also asks for detections, so a pattern condition added to it shows up before it is saved.
  const [csDraft, setCsDraft] = useState<ConsensusSpec | null>(null);
  const csPatternTypes = useMemo(() => consensusPatternTypes(csOpen && csDraft ? [...csSpecs, { ...csDraft, enabled: true }] : csSpecs), [csSpecs, csOpen, csDraft]);
  // XReplay PRO: stepping back before an order was placed removes it (and undoes later cancels); the user is now
  // before it happened. Play only moves forward, so every backward move goes through here or the replay toggle.
  const simRewind = (cursor: number) => {
    if (!simMatches) return;
    const r = rewind(sim.orders, sim.cancels, cursor);
    if (!r.dropped && Object.keys(r.cancels).length === Object.keys(sim.cancels).length) return;
    setSim({ ...sim, orders: r.orders, cancels: r.cancels });
    if (r.dropped) note(`Replay moved back: ${r.dropped} simulated order(s) placed after this bar were removed.`);
  };
  // XI.20 archive evidence: `replayAt` (unix seconds) opens replay on the last bar that had closed when the
  // recommendation was made, so the chart shows what the agent could see; stepping forward shows what happened next.
  const replayAt = /^\d{9,11}$/.test(params.get("replayAt") ?? "") ? Number(params.get("replayAt")) : null;
  const replayAtApplied = useRef<string | null>(null);
  useEffect(() => {
    if (replayAt === null || loadedFor !== symbol || !loaded.bars.length) return;
    const k = `${symbol}|${tf}|${replayAt}`;
    if (replayAtApplied.current === k) return;
    replayAtApplied.current = k;
    const c = replayCursorAt(loaded.bars.map((b) => b.t), replayAt, tf);
    // Deferred like the other one-shot restores in this file (state is set after the effect, not during it).
    Promise.resolve().then(() => {
      if (c < 0) { note("This chart has no bars before the recommendation time, so replay was not started."); return; }
      setReplay({ key: `${symbol}|${tf}`, cursor: c, playing: false, speed: REPLAY_SPEEDS[0], anchor: c, pre: layout.drawings.map((d) => d.id) });
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- applied once per symbol/timeframe/time; layout and note are read at that moment
  }, [replayAt, loadedFor, symbol, tf, loaded.bars]);
  const replayTo = (i: number) => {
    const c = clampCursor(i, loaded.bars.length);
    simRewind(c);
    setReplay((r) => (r ? { ...r, cursor: c, anchor: c, playing: false } : r));
  };


  const nav = (next: { symbol?: string; tf?: string }) => {
    const q = new URLSearchParams({ symbol: next.symbol ?? symbol, tf: next.tf ?? tf });
    if (next.symbol && next.symbol.startsWith("DELTA:") !== isLive) q.delete("tf");
    // Keep the workspace the chart was opened from (XI.03 overlay preferences are saved per workspace).
    if (params.get("ws")) q.set("ws", overlayWs);
    router.replace(`/charts?${q}`);
  };

  const mainCell: ChartCellConfig = { symbol, tf, style: layout.style, indicators: toCell(layout.indicators) };
  const setup: ChartSetup = { v: 1, grid: gridId, cells: [mainCell, ...extra] };
  /** Applies a whole setup: the main chart navigates (its indicators and type follow), the rest become extra charts. */
  const applySetup = (next: ChartSetup) => {
    const [m, ...rest] = next.cells;
    setExtra(rest);
    setGridId(next.grid);
    if (m.symbol !== symbol || m.tf !== tf) {
      // Only a symbol change reloads the layout; a stale pending main would otherwise apply on a later visit.
      pendingMain.current = m.symbol !== symbol ? m : null;
      nav({ symbol: m.symbol, tf: m.tf });
    }
    if (m.symbol === symbol) setLayout((l) => ({ ...l, style: (isTerminalStyle(m.style) ? m.style : l.style) as ChartStyle, indicators: toActive(m.indicators, `m${Date.now()}`) }));
  };
  const gridOp = (r: { ok: true; setup: ChartSetup } | { ok: false; error: string }) => (r.ok ? applySetup(r.setup) : note(r.error));
  // `?saved=<id>` (from the XChart Suite landing page) opens that saved chart once the list has loaded.
  const savedParam = params.get("saved");
  const openedSaved = useRef<string | null>(null);
  useEffect(() => {
    if (!savedParam || openedSaved.current === savedParam) return;
    const c = savedCharts.list.find((x) => x.id === savedParam);
    if (!c) return;
    openedSaved.current = savedParam;
    Promise.resolve().then(() => { setCurrentChart({ id: c.id, name: c.name }); applySetup(c.setup); note(`Opened "${c.name}"`); });
  // eslint-disable-next-line react-hooks/exhaustive-deps -- runs when the list arrives; applySetup reads current state
  }, [savedParam, savedCharts.list]);

  const { results, status } = useMemo(() => {
    const results: XResult[] = [];
    const status: Record<string, { error?: string; inputs?: XInput[]; ms?: number; title?: string }> = {};
    if (!data.bars.length) return { results, status };
    for (const s of applied) {
      try {
        const r = runXScript(s.code, data.bars, s.inputs);
        results.push(r);
        status[s.uid] = { inputs: r.inputs, ms: r.ms, title: r.title };
      } catch (e) {
        status[s.uid] = { error: e instanceof XScriptError ? e.message : `Script failed: ${(e as Error).message}` };
      }
    }
    return { results, status };
  }, [applied, data.bars]);

  const setIndicators = (indicators: ActiveIndicator[]) => setLayout((l) => ({ ...l, indicators, ...(l.signals?.length ? { signals: syncParams(l.signals, indicators) } : {}) }));
  // Signals (S.02): configs live in the layout; display modes drive the linked indicators' visibility.
  const setSignals = (configs: SignalConfig[]) => setLayout((l) => {
    const indicators = applyModes(l.indicators, configs);
    return { ...l, indicators, signals: syncParams(configs, indicators) };
  });
  const addSignalRule = (ruleId: string) => setLayout((l) => {
    const stamp = Date.now().toString(36);
    const r = addSignal(l.indicators, l.signals ?? [], ruleId, `sg${stamp}`, `s${stamp}`, (id, uid) => signalIndicator(id, uid));
    return { ...l, indicators: r.indicators, signals: syncParams(r.configs, r.indicators) };
  });
  // Analysis Engines hand alerts, backtests, scripts and comparisons to the existing XChart tools (no second engine).
  const aeActions = {
    alerts: (id: string) => {
      const rules = AE.ENGINE_CONTROL_BY_ID[id]?.alertRules ?? [];
      setLayout((l) => {
        let inds = l.indicators, cfgs = l.signals ?? [];
        const stamp = Date.now().toString(36);
        rules.forEach((ruleId, k) => {
          if (cfgs.some((c) => c.ruleId === ruleId)) return;
          const r = addSignal(inds, cfgs, ruleId, `sg${stamp}${k}`, `s${stamp}${k}`, (iid, uid) => signalIndicator(iid, uid));
          inds = r.indicators; cfgs = r.configs;
        });
        return { ...l, indicators: inds, signals: syncParams(cfgs, inds) };
      });
      setSignalsOn(true);
      flashSignal(`${AE.ENGINE_CONTROL_BY_ID[id]?.name} signal rules added to Signals; switch on alerts per rule there`);
    },
    backtest: (id: string) => {
      const c = AE.ENGINE_CONTROL_BY_ID[id];
      if (c?.backtest === "strategy-tester") { setStrategyOn(true); setTesterOn(true); setTesterTab("report"); }
      else if (c?.alertRules.length) { setHoSource({ kind: "signal", ruleId: c.alertRules[0] }); setHoOpen(true); }
    },
    openTool: (id: string, on: boolean) => {
      const c = AE.ENGINE_CONTROL_BY_ID[id];
      if (c?.opens === "xscript-lab") { if (on) setLab(true); return; }
      if (c?.opens === "strategy") { setStrategyOn(on); return; }
      if (c?.opens !== "compare") return;
      const syms = c.compare.filter((x) => x !== symbol);
      if (on) {
        setCompareSyms((cur) => {
          const out = [...cur];
          for (const sym of syms) if (out.length < MAX_COMPARE && !out.some((x) => x.symbol === sym)) out.push({ symbol: sym, color: COMPARE_COLORS.find((k) => !out.some((x) => x.color === k)) ?? COMPARE_COLORS[0] });
          return out;
        });
        setCompareOn(true);
      } else setCompareSyms((cur) => cur.filter((x) => !syms.includes(x.symbol)));
    },
  };
  const flashSignal = (s: string) => {
    setSignalNote(s);
    setTimeout(() => setSignalNote(null), 3500);
  };
  const applySignalsEverywhere = () => {
    const src = layout.signals ?? [];
    let n = 0;
    try {
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (!k || !k.startsWith("txp.layout.") || k === `txp.layout.${symbol}` || k === "txp.layout.default") continue;
        const l = JSON.parse(localStorage.getItem(k) ?? "null") as Partial<Layout> | null;
        if (!l || !Array.isArray(l.indicators)) continue;
        const r = applyToLayout({ indicators: l.indicators, signals: sanitizeConfigs(l.signals) }, src, layout.indicators, signalIndicator, `a${Date.now().toString(36)}${i}`);
        localStorage.setItem(k, JSON.stringify({ ...l, ...r }));
        n++;
      }
    } catch {}
    flashSignal(n ? `Applied ${src.length} signal${src.length === 1 ? "" : "s"} to ${n} other saved instrument${n === 1 ? "" : "s"} in this browser.` : "No other instruments have a saved chart in this browser yet. Use \"Use for new charts\" to apply these signals to charts you open later.");
  };
  const saveSignalsDefault = () => {
    try { localStorage.setItem(SIGNALS_DEFAULT_KEY, JSON.stringify(portableConfigs(layout.signals ?? [], layout.indicators))); } catch {}
    flashSignal("Saved: instruments you open for the first time in this browser will start with these signals.");
  };
  const registered = RAIL_TOOLS;
  const [autoRun, setAutoRun] = useState<(AutoRun & { name: string }) | null>(null);
  const chartReady = data.status === "ready" && data.bars.length > 0;
  // Drawings made before replay and anchored after the cursor are hidden; saving merges them back unchanged.
  const replayPre = replay?.pre;
  const cursorT = replayCursor !== null ? loaded.bars[replayCursor]?.t ?? null : null;
  const hiddenIds = useMemo(() => {
    if (cursorT === null || !replayPre) return [] as string[];
    const pre = new Set(replayPre);
    return hiddenDrawingIds(layout.drawings, cursorT, new Set(layout.drawings.filter((d) => !pre.has(d.id)).map((d) => d.id)));
  }, [layout.drawings, cursorT, replayPre]);
  const hiddenKey = hiddenIds.join(",");
  const hiddenRef = useRef<Set<string>>(new Set());
  useEffect(() => { hiddenRef.current = new Set(hiddenKey ? hiddenKey.split(",") : []); }, [hiddenKey]);
  const chartDrawings = useMemo(() => (hiddenKey ? layout.drawings.filter((d) => !hiddenKey.split(",").includes(d.id)) : layout.drawings), [layout.drawings, hiddenKey]);
  const setDrawings = useCallback((drawings: DrawingInstance[]) => setLayout((l) => {
    const keep = l.drawings.filter((d) => hiddenRef.current.has(d.id) && !drawings.some((x) => x.id === d.id));
    return { ...l, drawings: keep.length ? [...drawings, ...keep] : drawings };
  }), []);
  const ctx = useMemo(() => ctxOf(symbol), [symbol]);
  const priceAxis = isPriceStyle(layout.style);
  // Analysis Engines: engine-owned indicators sit after the user's own and never enter the saved layout.
  const aeInds = useMemo(() => AE.engineIndicators(aeStore, layout.indicators.map((i) => i.id)), [aeStore, layout.indicators]);
  const chartIndicators = useMemo(() => (aeInds.length ? [...layout.indicators, ...aeInds.map((e) => ({ uid: e.uid, id: e.id, params: e.params, placement: e.placement, styles: {} }))] : layout.indicators), [aeInds, layout.indicators]);
  const onChartIndicators = (list: ActiveIndicator[]) => {
    if (aeInds.length) {
      const next = AE.reconcileIndicators(aeStore, aeInds, list);
      if (next !== aeStore) setAeStore(next);
    }
    setIndicators(list.filter((i) => !AE.isEngineUid(i.uid)));
  };
  const mainTimes = useMemo(() => data.bars.map((b) => b.t), [data.bars]);
  // A price-axis chart (Renko, Kagi…) has no bar-per-period index, so it neither sends nor shows a linked crosshair.
  const mainCross = useCrossSync(crossBus, link.crosshair && !priceAxis && extra.length > 0, 0, tf, mainTimes, engineRef);
  const onMainCrosshair = useCallback((c: CrosshairInfo) => { setCross(c); mainCross(c); }, [mainCross]);

  /** The workspace as XTemplates sees it (B.67). Quick-toolbar and drawing-style preferences are read from storage. */
  const workspaceState = (): WorkspaceState => {
    let quick = sanitizeQuickPrefs(null);
    try { quick = sanitizeQuickPrefs(JSON.parse(localStorage.getItem("txp.xpro.quick") ?? "null")); } catch {}
    return {
      symbol, tf, style: layout.style, typeSettings: layout.typeSettings?.[layout.style as DerivedKind],
      // Every indicator setting except the runtime uid; captureTemplate validates and copies only known fields.
      indicators: layout.indicators.map((x): TplIndicator => { const c: Partial<ActiveIndicator> = { ...x, params: { ...x.params } }; delete c.uid; return c as TplIndicator; }),
      setup, link, quick, drawStyles: readStyleTemplates(REGISTERED_TOOL_IDS),
    };
  };
  const [xtState, setXtState] = useState<WorkspaceState | null>(null);
  /** Applies a resolved template: layout first (it may navigate), then the main chart's type and indicators, linking and preferences. */
  const applyTemplate = (a: Applied, name: string): string | null => {
    // Every chart on this instrument must ask for a timeframe its source serves (Delta has no 1M, brokers no 1M).
    const missing = [...new Set([a.tf, ...(a.setup?.cells.filter((c) => c.symbol === symbol).map((c) => c.tf) ?? [])])].filter((x) => !tfs.includes(x));
    if (missing.length) return `${data.source || "This data source"} serves only ${tfs.join(", ")} bars for ${symbol}; this template needs ${missing.join(", ")}. Nothing was changed.`;
    if (a.setup) applySetup(a.setup);
    else if (a.tf !== tf) nav({ tf: a.tf });
    const stamp = Date.now();
    // applySetup rebuilds the main indicators from the layout cell, which carries no styles; keep the current ones
    // (with their colours and precision) when the template does not set indicators.
    const keepIndicators = layout.indicators;
    setLayout((l) => ({
      ...l,
      ...(a.style && isTerminalStyle(a.style) ? { style: a.style as ChartStyle } : {}),
      ...(a.style && a.typeSettings ? { typeSettings: { ...l.typeSettings, [a.style]: a.typeSettings } } : {}),
      ...(a.indicators ? { indicators: a.indicators.filter((x) => CHART_INDICATOR_BY_ID[x.id]).map((x, i) => ({ ...structuredClone(x), uid: `t${stamp}-${i}` })) } : {}),
      ...(!a.indicators && a.setup ? { indicators: keepIndicators } : {}),
    }));
    setLink(a.link);
    if (a.quick) { try { localStorage.setItem("txp.xpro.quick", JSON.stringify(sanitizeQuickPrefs(a.quick))); } catch {} setQuickKey((k) => k + 1); }
    if (a.drawStyles) replaceStyleTemplates(REGISTERED_TOOL_IDS, a.drawStyles);
    setXtState(null);
    note(`Applied template: ${name}`);
    return null;
  };
  const applyMtf = () => {
    const err = applyTemplate(resolveTemplate(MTF_TEMPLATE, workspaceState()), MTF_TEMPLATE.name);
    if (err) note(err);
  };
  const intradayTf = !["1D", "1W", "1M"].includes(tf);
  const xvolume = useChartXVolume({ enabled: xvOn && chartReady, settings: xv, bars: data.bars, tf, intraday: intradayTf, colorBlind });
  const sweeps = useChartSweeps({ enabled: sweepOn && chartReady, bars: data.bars, tf, settings: sweepSet, colorBlind });
  const { settings: adSet, scope: adScope } = settingsFor(adStore, symbol);
  /** A module entry selected in Auto Draw with Auto Draw labels off: its lines stay, its text labels and markers go. */
  const adNoLabels = (m: AutoDrawModule) => !adSet.labels && adSet.selected.includes(AUTO_DRAW_ITEMS.find((i) => i.module === m)!.id);
  const xinterest = useChartXInterest({ enabled: xiOn && chartReady, symbol, tf, bars: data.bars, settings: xi, colorBlind, until: replayCursor === null ? null : oiCutoff(loadedTimes, replayCursor), labels: !adNoLabels("xinterest") });
  // OptionVision / TradeVision (B.28): latest data only, so both are withheld during replay before the last bar.
  const replayBeforeEnd = replayCursor !== null && replayCursor < loaded.bars.length - 1;
  const ovAvail = optionVisionAvailability(symbol, replayBeforeEnd);
  const ovU = ovAvail.ok ? ovAvail.underlying ?? null : null;
  const optionVision = useChartOptionVision({ enabled: ovOn && chartReady, underlying: ovU, expiry: ovExpiry && ovExpiry.u === ovU ? ovExpiry.e : null, layers: ovLayers, lastIndex: data.bars.length - 1 });
  const gex = useChartGex({ enabled: gexOn && chartReady && ovAvail.ok, underlying: ovU, settings: gexSet });
  // XReversal (B.53): OI from XInterest and modelled gamma levels from Gamma Exposure, when those are on.
  const xrevOi = xiOn && xinterest.summary?.status === "ok" ? xinterest.summary.aligned.futOi : null;
  const xrevGamma = useMemo(() => {
    const lv = gexOn && gex.calc?.levels?.status === "ok" ? gex.calc.levels.value : null;
    if (!lv) return null;
    const levels = [
      ...(lv.walls.call ? [{ price: lv.walls.call.strike, label: "call gamma wall" }] : []),
      ...(lv.walls.put ? [{ price: lv.walls.put.strike, label: "put gamma wall" }] : []),
      ...(lv.flip.value !== null ? [{ price: lv.flip.value, label: "gamma flip" }] : []),
    ];
    return levels.length ? { levels, fromIndex: Math.max(0, data.bars.length - 1) } : null;
  }, [gexOn, gex.calc, data.bars.length]);
  const xrev = useChartXReversal({ enabled: xrevOn && chartReady && !replayBeforeEnd, bars: data.bars, tf, symbol, settings: xrevSet, colorBlind, oi: xrevOi, gamma: xrevGamma });
  // XVolume Tracker (B.55): causal, so it runs on the replayed bars too; OI from XInterest when that is on.
  const xvt = useChartXVTracker({ enabled: xvtOn && chartReady, bars: data.bars, tf, settings: xvtSet, colorBlind, oi: xrevOi });
  // XSmart Zones (B.57): largest-OI strikes (XInterest, end of day) and modelled gamma levels join as snapshot factors.
  const xszSnapshots = useMemo<SnapshotFactor[]>(() => {
    const prof = xiOn && xinterest.summary?.status === "ok" ? xinterest.summary.profile : null;
    return [
      ...(prof ? [...prof.topCalls.map((r) => ({ family: "open-interest" as const, price: r.strike, label: `call OI ${r.sharePct}% at ${r.strike}` })), ...prof.topPuts.map((r) => ({ family: "open-interest" as const, price: r.strike, label: `put OI ${r.sharePct}% at ${r.strike}` }))] : []),
      ...(xrevGamma ? xrevGamma.levels.map((l) => ({ family: "modelled-gex" as const, price: l.price, label: `${l.label} (modelled)` })) : []),
    ];
  }, [xiOn, xinterest.summary, xrevGamma]);
  const xf = useChartXFrame({ enabled: xfOn && chartReady, bars: data.bars, tf, settings: xfSet });
  const pb = usePatternRun({ spec: pbShown, bars: data.bars, tf, oi: xrevOi });
  const xe = useChartXEffort({ enabled: xeOn && chartReady, bars: data.bars, tf, settings: xeSet, oi: xrevOi });
  const xsz = useChartXSmartZones({ enabled: xszOn && chartReady, bars: data.bars, tf, settings: xszSet, colorBlind, snapshots: xszSnapshots });
  const tvAvail = tradeVisionAvailability({ symbol, tf, replayBeforeEnd, priceAxis });
  const tvCode = tvAvail.ok ? tvAvail.code ?? null : null;
  // S.07 (B.28–B.29): enabled signals whose settings are the registry's go to TradeVision and the Multi-AI readings,
  // which evaluate them on the server; a signal with other settings is not sent, so the AI never reads different signals.
  // Only a chart served from the end-of-day files sends them: the route evaluates on that same series. A signal in
  // "Indicator only" mode is off on the chart (useChartSignals skips it), so it is not sent either.
  const aiEligible = useMemo(() => [...new Set((layout.signals ?? EMPTY_SIGNALS).filter((c) => c.enabled && aiModeOn(c.mode) && signalConfigDiff(c.ruleId, signalParams(c, layout.indicators), c).length === 0).map((c) => c.ruleId))].sort().slice(0, MAX_AI_SIGNAL_RULES).join(","), [layout.signals, layout.indicators]);
  const aiFromEod = data.source === EOD_FILES_SOURCE;
  const aiSignals = aiFromEod ? aiEligible : "";
  const tvKey = `${tvCode}|${tvHorizon}|${aiSignals}`;
  const tradeVision = useChartTradeVision({ enabled: tvOn && chartReady, code: tvCode, horizon: tvHorizon, signals: aiSignals, annotate: tvAnnotate === tvKey, visible: tvVisible, times: loadedTimes });
  const multiAi = useChartConsensus({ enabled: maOn && chartReady && tvAvail.ok, code: tvCode, horizon: tvHorizon, signals: aiSignals, run: maRun });
  const userPatterns = useUserPatterns();
  // A saved detection timeframe this source does not serve falls back to the chart's (the panel says so), so daily
  // bars returned for an unsupported intraday request are never treated as that timeframe.
  const autoDetectTf = servedDetectTf(autoSet.detectTf, tf, tfs);
  const autoTf = autoDetectTf === "chart" ? tf : autoDetectTf;
  const autoAvail = useMemo(() => settingAvailability({ hasVolume: data.bars.some((b) => b.v > 0), hasOi: !!xrevOi, tf: autoTf, servedTfs: tfs, chartTf: tf }), [data.bars, xrevOi, autoTf, tfs, tf]);
  const autoEffective = useMemo(() => ({ ...effectiveSettings(autoSet, autoAvail), detectTf: autoDetectTf }), [autoSet, autoAvail, autoDetectTf]);
  const customBias = (typeId: string) => userPatterns.list.find((x) => `custom:${x.id}` === typeId)?.bias;
  const hoSpec = useMemo(() => (hoOpen && hoSource ? sourceSpec(hoSource, hoSource.kind === "pattern" ? userPatterns.list.find((x) => `custom:${x.id}` === hoSource.typeId)?.bias : undefined) : null), [hoOpen, hoSource, userPatterns.list]);
  // Detections the consensus rules and the Send to source read (loaded even when the Auto Patterns menu is closed).
  const runTypes = useMemo(() => (hoSpec ? [...new Set([...csPatternTypes, ...sourcePatternTypes(hoSpec)])] : csPatternTypes), [csPatternTypes, hoSpec]);
  const auto = useAutoPatterns({
    enabled: (autoOn || runTypes.length > 0) && chartReady, selected: autoOn ? autoSel.selected : EMPTY_TYPES, extraRun: runTypes, settings: autoEffective, symbol, tf, bars: data.bars, barsKey: replay ? `${symbol}|${tf}` : loaded.key, oi: xrevOi, colorBlind,
    asOf: replay ? (replay.playing ? loaded.bars[clampCursor(replay.anchor, loaded.bars.length)].t : loaded.bars[replayCursor ?? 0].t) : null, userPatterns: userPatterns.list,
  });
  const csPatterns = useMemo(() => (runTypes.length ? { detections: auto.detections, engines: auto.engines, from: auto.sourceFrom, customUnknown: auto.customUnknown } : null), [runTypes.length, auto.detections, auto.engines, auto.sourceFrom, auto.customUnknown]);
  const consensus = useXSignalConsensus({ specs: csSpecs, bars: data.bars, tf, intraday: intradayTf, oi: xrevOi, colorBlind, patterns: csPatterns, engines: auto.engines, userPatterns: userPatterns.list });
  // The Send to source is evaluated by the same consensus evaluator (its markers are not drawn).
  // Only on the series the panel names: while a new instrument or timeframe loads (or fails), useBars keeps the
  // previous bars, which must never be described, backtested or sent to paper trading as the new selection.
  const hoReady = chartReady && loaded.key === `${symbol}|${tf}`;
  const hoSpecs = useMemo(() => (hoSpec && hoReady ? [hoSpec] : []), [hoSpec, hoReady]);
  const handoff = useXSignalConsensus({ specs: hoSpecs, bars: data.bars, tf, intraday: intradayTf, oi: xrevOi, colorBlind, patterns: csPatterns, engines: auto.engines, userPatterns: userPatterns.list });
  const hoBars = useMemo(() => {
    const d = hoReady ? data.bars.slice(0, handoff.completed) : [];
    return { time: d.map((b) => b.t), open: d.map((b) => b.o), high: d.map((b) => b.h), low: d.map((b) => b.l), close: d.map((b) => b.c), volume: d.map((b) => b.v) };
  }, [data.bars, handoff.completed, hoReady]);
  const copyAutoDrawing = (d: AutoDetection) => {
    const spec = toPolylineSpec({ ...d, points: d.points } as unknown as Parameters<typeof toPolylineSpec>[0], d.direction === "bearish" ? "#ef4444" : d.direction === "bullish" ? "#22c55e" : "#94a3b8");
    if (!spec) return;
    if (priceAxis) { note("Drawings need a time-based chart type"); return; }
    if (drAddAll([spec]) === 0) note("Drawing not added (500-drawing limit)");
  };
  const adCaps = useMemo(() => {
    const c = new Set<string>(["ohlcv"]);
    const recent = data.bars.slice(-250);
    if (recent.length && recent.filter((b) => Number.isFinite(b.v) && b.v > 0).length >= 0.8 * recent.length) c.add("volume");
    return c;
  }, [data.bars]);
  const autoDraw = useAutoDraw({ enabled: chartReady && !priceAxis, bars: data.bars, tf, settings: adSet, caps: adCaps });
  /** Module entries hidden from Auto Draw keep their module running; only the layer is withheld. */
  const adHidden = (m: AutoDrawModule) => { const it = AUTO_DRAW_ITEMS.find((i) => i.module === m)!; return adSet.selected.includes(it.id) && (adSet.hidden || adSet.hiddenItems.includes(it.id)); };
  const engines = useAnalysisEngines({ enabled: chartReady && !priceAxis, bars: data.bars, tf, store: aeStore });
  const xvLayers = useMemo(() => {
    const list = [autoOn ? auto.layer : null, autoDraw.layer, engines.layer, xvolume.layer, xvolume.compositeLayer, xvt.layer, adHidden("xsmartzones") ? null : xsz.layer, adHidden("xframe") ? null : xf.layer, adHidden("xinterest") ? null : xinterest.layer, sweeps.layer, xrev.layer, ...(gexOn && ovAvail.ok && !adHidden("gex") ? (adNoLabels("gex") ? gex.layers.filter((l) => !isGexLabelLayer(l)) : gex.layers) : []), ovOn && ovAvail.ok ? optionVision.layer : null, tvOn && tvAvail.ok ? tradeVision.layer : null, replay ? xioReplayLayer : xio.layer].filter((l): l is NonNullable<typeof l> => !!l);
    return list.length ? list : undefined;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- adHidden reads adSet, listed below
  }, [autoOn, auto.layer, autoDraw.layer, engines.layer, adSet, xvolume.layer, xvolume.compositeLayer, xvt.layer, xsz.layer, xf.layer, xinterest.layer, sweeps.layer, xrev.layer, gexOn, gex.layers, ovOn, ovAvail.ok, optionVision.layer, tvOn, tvAvail.ok, tradeVision.layer, replay, xio.layer]);
  // Module entries of Auto Draw switch on the chart module that owns the drawing (no second implementation).
  const setAdModule = useCallback((m: AutoDrawModule, on: boolean) => {
    if (m === "xinterest") { setXiOn(on); if (on) setXi((x) => ({ ...x, profile: "oi" })); }
    else if (m === "gex") { if (on) setGexSet((g) => ({ ...g, view: "exposure", greek: "gamma" })); setGexOn(on); }
    else if (m === "xsmartzones") setXszOn(on);
    else setXfOn(on);
  }, []);
  /** Saves a new store; module entries are reconciled by the effect below. */
  const commitAd = (next: AutoDrawStore) => setAdStore(next);
  const onAdSettings = (s: AutoDrawSettings) => commitAd(saveEdit(adStore, symbol, s));
  const onAdScope = (a: ScopeAction) => commitAd(a === "keep-symbol" ? keepForSymbol(adStore, symbol) : a === "apply-all" ? applyToAll(adStore, symbol) : a === "use-shared" ? followShared(adStore, symbol) : restoreDefaults(adStore, symbol));
  // Module entries follow the configuration in force (load, edit, scope change, another instrument): modules selected
  // only by the previous configuration are switched off, new ones on; modules it did not select are left alone.
  const adModuleKey = adSet.selected.filter((id) => AUTO_DRAW_BY_ID[id].kind === "module").join(",");
  const adModulePrev = useRef("");
  useEffect(() => {
    const d = moduleDiff(adModulePrev.current ? adModulePrev.current.split(",") : [], adModuleKey ? adModuleKey.split(",") : []);
    adModulePrev.current = adModuleKey;
    if (d.on.length || d.off.length) Promise.resolve().then(() => { for (const m of d.off) setAdModule(m, false); for (const m of d.on) setAdModule(m, true); });
  }, [adModuleKey, setAdModule]);
  // A module closed from its own strip leaves the Auto Draw selection too, so the saved configuration matches the chart.
  const adModOn: Record<AutoDrawModule, boolean> = { xinterest: xiOn, gex: gexOn, xsmartzones: xszOn, xframe: xfOn };
  const adPrev = useRef(adModOn);
  useEffect(() => {
    const prev = adPrev.current;
    adPrev.current = adModOn;
    const off = AUTO_DRAW_ITEMS.filter((it) => it.kind === "module" && prev[it.module!] && !adModOn[it.module!] && adSet.selected.includes(it.id)).map((it) => it.id);
    if (off.length) Promise.resolve().then(() => setAdStore(saveEdit(adStore, symbol, { ...adSet, selected: adSet.selected.filter((x) => !off.includes(x)), hiddenItems: adSet.hiddenItems.filter((x) => !off.includes(x)) })));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reacts to module on/off transitions only
  }, [xiOn, gexOn, xszOn, xfOn]);
  const adModules: Record<AutoDrawModule, ModuleState> = {
    xinterest: { on: xiOn, note: xiOn && xinterest.summary?.status === "unavailable" ? xinterest.summary.reason : null },
    gex: { on: gexOn, note: !ovAvail.ok ? ovAvail.reason.replace("OptionVision", "Gamma exposure") : gexOn && gex.error ? gex.error : null },
    xsmartzones: { on: xszOn, note: null },
    xframe: { on: xfOn, note: null },
  };
  const copyAutoDraw = () => {
    if (priceAxis) { note("Drawings need a time-based chart type"); return; }
    const specs = editableCopies(autoDraw.specs, autoDraw.asOfTime);
    const added = drAddAll(specs);
    note(added < specs.length ? `${added} of ${specs.length} Auto Draw drawing(s) copied (500-drawing limit)` : `${added} Auto Draw drawing(s) copied as editable drawings; the copies no longer update`);
  };
  const dr = useChartDrawings({
    extraLayers: priceAxis ? undefined : xvLayers,
    suspended: priceAxis,
    engineRef,
    mounted: chartReady,
    bars: data.bars,
    timeframe: tf,
    drawings: chartDrawings,
    onDrawings: setDrawings,
    ctx,
    paneKey: `${layout.indicators.map((i) => i.uid + (i.placement ?? "")).join(",")}|${results.length}`,
    notify: (msg) => note(msg),
    onPasted: (meta) => setLayout((l) => ({ ...l, drawings: l.drawings.map((d) => { const x = meta.find((q) => q.id === d.id); return x ? { ...d, ...(x.name ? { name: x.name } : {}), ...(x.group ? { group: x.group } : {}), ...(x.timeframes ? { timeframes: x.timeframes } : {}) } : d; }) })),
  });
  const updateInstances = useCallback((f: (list: DrawingInstance[]) => DrawingInstance[]) => setLayout((l) => ({ ...l, drawings: f(l.drawings) })), []);
  const barTimes = useMemo(() => data.bars.map((b) => b.t), [data.bars]);
  const strategyChoices = useMemo(() => [...STRATEGIES.map((x) => ({ id: x.id, name: x.name, group: x.category, spec: x })), ...userStrategies.list.map((x) => ({ id: x.id, name: x.name, group: "My strategies", spec: x }))], [userStrategies.list]);
  const activeStrategy: StrategySpec | undefined = STRATEGY_BY_ID[strategyId] ?? userStrategies.byId[strategyId];
  const strategyIds = useMemo(() => new Set([...STRATEGIES.map((x) => x.id), ...userStrategies.list.map((x) => x.id)]), [userStrategies.list]);
  const signalCfgs = layout.signals ?? EMPTY_SIGNALS;
  const hoChoices = useMemo<SourceChoices>(() => {
    const sel = new Set(autoSel.selected);
    // A signal on this chart counts as the chart's signal only when its configuration is what the source evaluates.
    const chartDiff = (ruleId: string) => {
      const c = signalCfgs.find((x) => x.ruleId === ruleId && x.enabled);
      return c ? signalConfigDiff(ruleId, signalParams(c, layout.indicators), c) : null;
    };
    // Directional detectors only: indecision types and neutral custom patterns have no BUY or SELL reading.
    const types = [...AUTO_PATTERN_TYPES, ...userPatterns.list.filter((x) => x.bias !== "neutral").map(customType)].filter((t) => t.bias !== "indecision");
    return {
      signals: SIGNAL_RULES.map((r) => ({ ruleId: r.id, name: r.name, chartDiff: chartDiff(r.id) })).sort((a, b) => Number(b.chartDiff !== null) - Number(a.chartDiff !== null)),
      patterns: types.map((t) => ({ typeId: t.id, name: t.name, selected: sel.has(t.id) })).sort((a, b) => Number(b.selected) - Number(a.selected)),
      consensus: csSpecs,
    };
  }, [signalCfgs, layout.indicators, autoSel.selected, userPatterns.list, csSpecs]);
  const signals = useChartSignals({ configs: signalCfgs, indicators: layout.indicators, bars: data.bars, tf, intraday: intradayTf, colorBlind });
  // In-chart signal alerts: a new confirmed signal on the latest completed bar, once per signal (keys kept in this
  // browser so a reload does not repeat them). Never during replay, never for history or developing signals. Only
  // when both the bars and the layout belong to this symbol and timeframe; each alerting config first records a
  // baseline bar, so signals already loaded when the chart opens or alerts are switched on never alert.
  const alertBaselines = useRef(new Map<string, number>());
  const barsKey = loaded.key;
  useEffect(() => {
    const scope = `${symbol}|${tf}`;
    if (replay || !signals.results.length || barsKey !== scope || loadedFor !== symbol || data.status !== "ready") return;
    let seen: Set<string>;
    try { seen = new Set(JSON.parse(localStorage.getItem(SIGNAL_ALERTS_KEY) ?? "[]")); } catch { seen = new Set(); }
    const maxAge = Math.max(120, tfSeconds(tf) ?? 86_400);
    const fired: SignalAlert[] = [];
    const lastTime = data.bars[signals.lastCompletedIndex]?.t;
    const active = new Set<string>();
    for (const r of signals.results) {
      const bk = `${scope}|${r.config.id}`;
      if (r.status !== "ok" || !modeShows(r.config.mode).alerts || !r.config.enabled || lastTime === undefined) continue;
      active.add(bk);
      const step = baselineAlerts(alertBaselines.current.get(bk), lastTime, newAlerts(scope, r.config, r.signals, signals.lastCompletedIndex, seen, signals.now, maxAge));
      alertBaselines.current.set(bk, step.baseline);
      for (const s of step.alerts) {
        const key = alertKey(scope, r.config, s);
        seen.add(key);
        fired.push({ key, configId: r.config.id, label: `${symbol} ${tf}: ${labelWord(r.config, s.direction)} · ${r.rule.name}`, time: s.time, availableAt: s.availableAt, firedAt: signals.now });
      }
    }
    // A config that stops alerting (or a chart left) forgets its baseline, so switching alerts on again re-baselines.
    for (const k of [...alertBaselines.current.keys()]) if (!active.has(k)) alertBaselines.current.delete(k);
    if (!fired.length) return;
    try { localStorage.setItem(SIGNAL_ALERTS_KEY, JSON.stringify([...seen].slice(-500))); } catch {}
    Promise.resolve().then(() => {
      setSignalAlerts((a) => [...a, ...fired].slice(-50));
      setSavedNote(`Signal alert: ${fired.map((f) => f.label).join("; ")}`);
      setTimeout(() => setSavedNote(null), 6000);
    });
  }, [signals, replay, symbol, tf, barsKey, loadedFor, data.status, data.bars]);
  const strategy = useChartStrategy({ enabled: strategyOn && chartReady, spec: activeStrategy, params: strategyParams, bars: data.bars, tf, intraday: intradayTf, colorBlind });
  const patterns = useChartPatterns({ enabled: patternsOn && chartReady, kind: patternKind, symbol, tf, times: barTimes, filter: patternFilter, colorBlind, asOf: replay ? (replay.playing ? loaded.bars[clampCursor(replay.anchor, loaded.bars.length)].t : loaded.bars[replayCursor ?? 0].t) : null });
  const tvMarkers = tvOn && tvAvail.ok ? tradeVision.markers : null;
  // XReplay PRO (B.68): simulated orders on the replayed bars. The session is keyed to symbol|tf and the first bar's
  // time (bar indexes are only meaningful for that series); it lives in this browser only and never reaches a broker.
  useEffect(() => { try { localStorage.setItem(SIM_KEY, JSON.stringify(sim)); } catch {} }, [sim]);
  const simEff = useMemo(() => (simMatches ? sim : { key: simKey, firstT: simFirstT, orders: [] as SimOrder[], cancels: {} as Cancels, settings: sim.settings }), [simMatches, sim, simKey, simFirstT]);
  const simLive = replay !== null && replayCursor !== null;
  const simResult = useMemo(() => (simLive ? simulate(simEff.orders, simEff.cancels, data.bars, data.bars.length - 1, simEff.settings) : null), [simLive, simEff, data.bars]);
  const simMarkers = useMemo(() => (simResult && simResult.fills.length ? fillMarkers(simResult.fills, colorBlind ? { buy: "#3b82f6", sell: "#f59e0b" } : { buy: "#22c55e", sell: "#ef4444" }) : []), [simResult, colorBlind]);
  const simPlace = (o: TicketInput) => {
    if (replayCursor === null) return;
    const b = simEff;
    if (b.orders.length >= MAX_ORDERS) return note(`At most ${MAX_ORDERS} simulated orders per session; export and reset to continue.`);
    const id = `o${b.orders.length + 1}-${Date.now().toString(36)}`;
    setSim({ ...b, orders: [...b.orders, { ...o, id, placedAt: replayCursor }] });
  };
  const simCancel = (id: string) => { if (replayCursor !== null) setSim({ ...simEff, cancels: { ...simEff.cancels, [id]: replayCursor } }); };
  const simExport = () => {
    if (!simResult || replayCursor === null) return;
    const doc = exportSession({ symbol, tf, source: data.source || "" }, simEff.orders, simEff.cancels, simEff.settings, simResult, replayCursor, data.bars);
    const url = URL.createObjectURL(new Blob([JSON.stringify(doc, null, 1)], { type: "application/json" }));
    download(`xreplay-${symbol.replace(/[^A-Za-z0-9]+/g, "_")}_${tf}.json`, url);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const autoMarkers = autoOn ? auto.markers : EMPTY_MARKERS;
  const extraMarkers = useMemo(() => {
    // Module entries hidden in Auto Draw hide their markers too; the modules keep computing.
    const xszM = adHidden("xsmartzones") || adNoLabels("xsmartzones") ? [] : xsz.markers, xfM = adHidden("xframe") || adNoLabels("xframe") ? [] : xf.markers, xiM = adHidden("xinterest") || adNoLabels("xinterest") ? [] : xinterest.markers;
    return (patterns.markers || autoMarkers.length || consensus.markers.length || signals.markers.length || strategy.markers.length || xvolume.markers.length || xiM.length || sweeps.markers.length || xrev.markers.length || xvt.markers.length || xszM.length || xfM.length || xe.markers.length || pb.markers.length || simMarkers.length || tvMarkers?.length ? [...(patterns.markers ?? []), ...autoMarkers, ...consensus.markers, ...signals.markers, ...strategy.markers, ...xvolume.markers, ...xiM, ...sweeps.markers, ...xrev.markers, ...xvt.markers, ...xszM, ...xfM, ...xe.markers, ...pb.markers, ...simMarkers, ...(tvMarkers ?? [])] : undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- adHidden reads adSet, listed
  }, [adSet, simMarkers, patterns.markers, autoMarkers, consensus.markers, signals.markers, strategy.markers, xvolume.markers, xinterest.markers, sweeps.markers, xrev.markers, xvt.markers, xsz.markers, xf.markers, xe.markers, pb.markers, tvMarkers]);
  // Compare: bars of each symbol on the same timeframe, fetched once per symbol/timeframe.
  const compareInFlight = useRef(new Set<string>());
  useEffect(() => {
    for (const c of compareSyms) {
      const key = `${c.symbol}|${tf}`;
      if (compareData[key] || compareInFlight.current.has(key)) continue;
      compareInFlight.current.add(key);
      fetch(`/api/charts/bars?symbol=${encodeURIComponent(c.symbol)}&tf=${encodeURIComponent(tf)}`)
        .then(async (r) => { const j = await r.json(); if (!r.ok || !j.ok) throw new Error(j.error ?? "Bars unavailable"); return j as { bars: { t: number; c: number }[] }; })
        .then((j) => setCompareData((d) => ({ ...d, [key]: { status: "ok", bars: j.bars } })))
        .catch((e: Error) => setCompareData((d) => ({ ...d, [key]: { status: "error", note: e.message } })))
        .finally(() => compareInFlight.current.delete(key));
    }
  }, [compareSyms, tf, compareData]);
  const compareView = useMemo(() => {
    const items: CompareItem[] = [], series: CompareSeries[] = [];
    for (const c of compareSyms) {
      const d = compareData[`${c.symbol}|${tf}`];
      if (!d || d.status !== "ok") { items.push({ symbol: c.symbol, color: c.color, status: d?.status ?? "loading", note: d?.note }); continue; }
      const r = rebaseCompare(data.bars, d.bars ?? []);
      const at = r.anchorIndex !== null ? data.bars[r.anchorIndex]?.t : undefined;
      items.push({ symbol: c.symbol, color: c.color, status: r.matched ? "ok" : "error", note: r.matched ? `rebased at ${at ? new Date(at * 1000).toISOString().slice(0, 10) : "–"}, ${r.matched} of ${data.bars.length} bars matched` : "no bars at the same times as the main chart" });
      if (r.matched) series.push({ label: c.symbol.split(":").slice(1).join(":"), color: c.color, values: r.values });
    }
    return { items, series };
  }, [compareSyms, compareData, tf, data.bars]);
  const chartScripts = useMemo(() => (xinterest.panes.length ? [...results, ...xinterest.panes] : results), [results, xinterest.panes]);
  const quickOverlays = QUICK_OVERLAYS;
  const quickPeriod: Record<string, ProfilePeriod> = { "vp-daily": "session", "vp-session": "session", "vp-weekly": "week", "vp-monthly": "month" };
  const quickActive = useMemo(() => new Set([
    ...(xvOn && xv.period ? Object.entries({ "vp-daily": "session", "vp-session": "session", "vp-weekly": "week", "vp-monthly": "month" }).filter(([, p]) => p === xv.period).map(([k]) => k) : []),
    ...(xvOn && xv.composite ? ["vp-composite"] : []),
    ...(xiOn && xi.oiPane ? ["oi"] : []), ...(xiOn && xi.changePane ? ["oi-change"] : []),
    ...(tapeOn === "big" ? ["big-trades"] : []), ...(gexOn && gexSet.view === "exposure" && gexSet.greek === "gamma" ? ["gex"] : []), ...(gexOn && gexSet.view === "exposure" && gexSet.greek === "delta" ? ["dex"] : []),
    ...(domOn === "ladder" ? ["dom"] : domOn === "heatmap" ? ["liquidity"] : []),
    ...(xszOn ? ["xsmartzones"] : []), ...(xfOn ? ["xframe"] : []), ...(xfzOpen ? ["xfreeze"] : []),
    ...(footView === "events" ? ["absorption", "imbalance"] : footView ? [footView === "bidask" ? "bid-ask" : footView === "delta" ? "delta" : footView === "cvd" ? "cvd" : "footprint"] : []),
  ]), [xvOn, xv.period, xiOn, xi.oiPane, xi.changePane, footView, tapeOn, domOn, gexOn, gexSet.greek, gexSet.view, xv.composite, xszOn, xfOn, xfzOpen]);
  const toggleQuick = (id: string) => {
    // GEX: modelled gamma exposure from the current option chain (B.42).
    if (id === "gex" || id === "dex") { openGreek(id === "gex" ? "gamma" : "delta"); return; }
    // Big Trades opens the Time and Sales panel in its big-trades mode (data from a file the user loads).
    if (id === "xsmartzones") { setXszOn((v) => !v); return; }
    if (id === "xframe") { setXfOn((v) => !v); return; }
    if (id === "xfreeze") { setXfzOpen((v) => !v); return; }
    if (id === "big-trades") { setTapeOn((v) => (v ? false : "big")); return; }
    // DOM opens the read-only depth ladder (five-level depth from the user's broker, or a recording file).
    if (id === "dom") { setDomOn((v) => (v === "ladder" ? false : "ladder")); return; }
    // Liquidity opens the same panel on its heatmap of recorded depth (B.40).
    if (id === "liquidity") { setDomOn((v) => (v === "heatmap" ? false : "heatmap")); return; }
    // Footprint opens its own panel: the data comes from a file the user loads (no live trade feed exists).
    if (id === "footprint" || id === "bid-ask" || id === "delta" || id === "cvd" || id === "absorption" || id === "imbalance") {
      setFootView((v) => (v ? null : id === "bid-ask" ? "bidask" : id === "delta" ? "delta" : id === "cvd" ? "cvd" : id === "absorption" || id === "imbalance" ? "events" : "volume"));
      return;
    }
    if (id === "oi" || id === "oi-change") {
      const k = id === "oi" ? "oiPane" : "changePane";
      if (xiOn && xi[k]) setXi((x) => ({ ...x, [k]: false }));
      else { setXiOn(true); setXi((x) => ({ ...x, [k]: true })); }
      return;
    }
    // Composite Profile (B.46): one profile over the last 100 bars by default; the range is set in the volume strip.
    if (id === "vp-composite") {
      if (xvOn && xv.composite) setXv((s) => ({ ...s, composite: null }));
      else { setXvOn(true); setXv((s) => ({ ...s, composite: s.composite ?? "100" })); }
      return;
    }
    const p = quickPeriod[id];
    if (!p) return;
    if (xvOn && xv.period === p) setXv((s) => ({ ...s, period: null }));
    else { setXvOn(true); setXv((s) => ({ ...s, period: p })); }
  };
  const sync = useDrawingSync({ chart: symbol, ready: loadedFor === symbol, drawings: layout.drawings, setDrawings: updateInstances, ctx });
  // In-chart drawing alerts: evaluated once per new completed bar (no repeat for the same bar).
  const lastBarT = data.bars[data.bars.length - 1]?.t;
  useEffect(() => {
    const m = dr.manager;
    const n = data.bars.length;
    if (!m || n < 2 || loadedFor !== symbol || replayCursor !== null) return; // alerts do not fire in replay
    const armed = layout.drawings.filter((d) => d.alert?.enabled && (d.alert.lastTime ?? 0) < data.bars[n - 1].t);
    if (!armed.length) return;
    const ax = timeAxis(data.bars.map((b) => b.t));
    const fired: { id: string; text: string }[] = [];
    for (const inst of armed) {
      const evs = evaluateAlert(toDrawingData(inst, tf), data.bars[n - 2], data.bars[n - 1], ax.indexOfTime, data.bars);
      for (const e of evs) fired.push({ id: inst.id, text: `${TOOL_REGISTRY[inst.tool]?.name ?? inst.tool}: ${e.kind.replace("-", " ")} at ${fmtPrice(e.level)}` });
    }
    if (!fired.length) return;
    const t = data.bars[n - 1].t;
    Promise.resolve().then(() => {
      note(`Alert · ${fired.map((f) => f.text).join(" · ")}`);
      setLayout((l) => ({ ...l, drawings: l.drawings.map((d) => (fired.some((f) => f.id === d.id) ? { ...d, alert: { enabled: true, lastTime: t } } : d)) }));
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- evaluate on a new last bar only
  }, [lastBarT, dr.manager]);

  const drManager = dr.manager;
  const readPosition = useCallback((id: string | null): PositionLevels | null => {
    if (!id || !drManager) return null;
    try {
      const d = drManager.dataOf(id);
      if (d.type !== "long-position" && d.type !== "short-position") return null;
      const st = d.style;
      return { side: d.type === "long-position" ? "long" : "short", entry: d.points[0].price, target: d.points[1].price, stop: d.points[2].price, risk: { accountSize: st.accountSize, riskPercent: st.riskPercent, quantity: st.quantity, lotSize: st.lotSize, tickSize: st.tickSize, costs: st.costs } };
    } catch { return null; }
  }, [drManager]);
  const xiLast = xinterest.summary?.status === "ok" ? xinterest.summary.last : null;
  const oiCombination = !xiOn ? undefined : xiLast ? (xiLast.pattern?.conventional ?? null) : undefined;
  const oiNote = !xiOn ? null : xinterest.summary?.status === "unavailable" ? `open interest unavailable: ${xinterest.summary.reason}` : xiLast && !xiLast.pattern?.conventional ? "no OI change in the latest session" : null;
  const tool = dr.tool ?? "cursor";
  const drSetTool = dr.setTool;
  const drAddAll = dr.addAll;
  // B.44: pin the modelled gamma levels (walls, flip) as ordinary, undoable horizontal-line drawings.
  const pinGammaLevels = useCallback((d: DrawingSpec[]) => {
    const added = drAddAll(d);
    setAutoRun({ drawings: d, overlays: [], unavailable: [], name: "Gamma exposure levels (modelled)", summary: [`${added} level(s) pinned as drawings; they keep the chain date in their label and do not update`] });
  }, [drAddAll]);
  const gexLevels = gex.calc?.levels?.status === "ok" ? gex.calc.levels.value : null;
  const gexChain = gex.calc?.chain ?? null;
  const setTool = useCallback((id: string) => {
    if (id === "gamma-level") {
      // The Gamma exposure level tool pins the current modelled levels; without a loaded chain it opens the strip.
      if (gexOn && gexLevels && gexChain) pinGammaLevels(levelDrawings(gexLevels, Math.floor(gexChain.valuationTime), gexChain.exchangeTime ? new Date(gexChain.exchangeTime * 1000).toISOString().slice(0, 10) : gexChain.expiry));
      else {
        setGexSet((s) => ({ ...s, greek: "gamma", view: "exposure" })); setGexOn(true);
        setAutoRun({ drawings: [], overlays: [], unavailable: [], name: "Gamma exposure level", summary: ["Gamma levels need the option chain: the exposure strip is open; choose the tool again once it shows the levels"] });
      }
      drSetTool(null);
      return;
    }
    const auto = AUTO_TOOL_BY_ID[id];
    if (auto) {
      // Automatic tools run once at the last completed bar; results are ordinary drawings (undoable) plus evidence.
      if (!data.bars.length) return;
      const r = auto.run(data.bars, data.bars.length - 1);
      const added = drAddAll(r.drawings);
      setAutoRun({ ...r, name: auto.name, summary: [...r.summary, ...(added < r.drawings.length ? [`${r.drawings.length - added} drawing(s) not added (500-drawing limit)`] : [])] });
      drSetTool(null);
      return;
    }
    drSetTool(id === "cursor" || id === tool || !REGISTERED_TOOL_IDS.has(id) ? null : id);
  }, [drSetTool, drAddAll, tool, data.bars, gexOn, gexLevels, gexChain, pinGammaLevels]);

  // Tool keyboard shortcuts (Alt+key); ignored while typing in a field.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT" || el.isContentEditable)) return;
      if (!e.altKey || e.ctrlKey || e.metaKey) return;
      const hit = Object.entries(TOOL_SHORTCUTS).find(([, k]) => k.toLowerCase() === `alt+${e.key.toLowerCase()}`);
      if (hit && registered.has(hit[0])) {
        e.preventDefault();
        setTool(hit[0]);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [registered, setTool]);

  const togglePanel = (open: boolean, tab?: string) => {
    setPanel(open);
    if (tab) setPanelTab(tab);
    try { localStorage.setItem("txp.xpro.panel", open ? "1" : "0"); } catch {}
  };

  const handlers: Record<WorkspaceAction, () => void> = {
    "symbol-search": () => document.getElementById("xpro-symbol-button")?.click(),
    "instrument-info": () => togglePanel(true, "instrument"),
    timeframe: () => (document.querySelector("[data-xpro=timeframe] button") as HTMLButtonElement | null)?.focus(),
    "chart-type": () => document.getElementById("chart-style")?.focus(),
    indicators: () => setPicker(true),
    "layout-presets": () => setDialog("presets"),
    "indicator-templates": () => setDialog("templates"),
    settings: () => setDialog("settings"),
    fullscreen: () => {
      if (document.fullscreenElement) void document.exitFullscreen();
      else void rootRef.current?.requestFullscreen?.();
    },
    screenshot: () => {
      const url = engineRef.current?.toDataURL();
      if (url) download(`${symbol.replace(/[^A-Za-z0-9]+/g, "_")}_${tf}.png`, url);
    },
    "export-drawings": () => {
      const blob = new Blob([JSON.stringify(exportDrawings(layout.drawings, instrumentOf(symbol)), null, 1)], { type: "application/json" });
      download(`${symbol.replace(/[^A-Za-z0-9]+/g, "_")}_drawings.json`, URL.createObjectURL(blob));
    },
    "import-drawings": () => fileRef.current?.click(),
    "xscript-lab": () => setLab((v) => !v),
    "drawing-alerts": () => togglePanel(true, "object-tree"),
    "pattern-markers": () => setPatternsOn((v) => !v),
    "strategy-run": () => setStrategyOn((v) => !v),
    "strategy-tester": () => { setStrategyOn(true); setTesterOn(true); setTesterTab("report"); },
    xinterest: () => setXiOn((v) => !v),
    compare: () => setCompareOn((v) => !v),
    xrisk: () => setXrOn((v) => !v),
    optionvision: () => setOvOn((v) => !v),
    tradevision: () => setTvOn((v) => !v),
    consensus: () => setMaOn((v) => !v),
    "data-capability": () => setDataCapOn(true),
    footprint: () => setFootView("bidask"),
    tape: () => setTapeOn("tape"),
    xtrade: () => setTapeOn("classify"),
    dom: () => setDomOn("ladder"),
    heatmap: () => setDomOn("heatmap"),
    orderbook: () => setDomOn("analysis"),
    "stop-runs": () => setSweepOn((v) => !v),
    xreversal: () => setXrevOn((v) => !v),
    xvtracker: () => setXvtOn((v) => !v),
    xsmartzones: () => setXszOn((v) => !v),
    xframe: () => setXfOn((v) => !v),
    xeffort: () => setXeOn((v) => !v),
    signals: () => setSignalsOn((v) => !v),
    "auto-patterns": () => setAutoOn((v) => !v),
    "xsignal-consensus": () => setCsOpen((v) => !v),
    "auto-draw": () => setAdOpen((v) => !v),
    "analysis-engines": () => setAeOpen((v) => !v),
    "send-to": () => setHoOpen((v) => !v),
    "pattern-builder": () => setPbOpen("build"),
    "pattern-backtester": () => setPbOpen("backtest"),
    "xgamma-chain": () => setXgcOpen(true),
    "xgamma-prime": () => setXgpOpen(true), "xgamma-inst": () => setXgiOpen(true), "portfolio-risk": () => setXprOpen("risk"), "trade-journal": () => setXprOpen("journal"), xfreeze: () => setXfzOpen(true), "workspace-templates": () => setXtState(workspaceState()), "mtf-preset": applyMtf,
    xflowmom: () => setFootView("momentum"),
    xradar: () => setRadarOn(true),
    gex: () => openGreek("gamma"),
    dex: () => openGreek("delta"),
    "options-flow": openFlow,
    replay: () => {
      if (replay) { setReplay(null); setSimOpen(false); return; }
      simRewind(defaultStart(loaded.bars.length));
      setReplay({ key: `${symbol}|${tf}`, cursor: defaultStart(loaded.bars.length), playing: false, speed: REPLAY_SPEEDS[0], anchor: defaultStart(loaded.bars.length), pre: layout.drawings.map((d) => d.id) });
    },
    "strategy-compare": () => { setStrategyOn(true); setTesterOn(true); setTesterTab("compare"); },
    "volume-oi": () => { setXiOn(true); setXvOn(true); setXv((s) => (s.period ? s : { ...s, period: intradayTf ? "session" : "month" })); },
    xvolume: () => { setXvOn((v) => !v); setXv((s) => (s.period ? s : { ...s, period: intradayTf ? "session" : "month" })); },
    "strategy-builder": () => { setStrategyOn(true); setBuilderSpec(blankStrategy(strategyIds)); },
    "chart-pattern-markers": () => {
      setPatternKind("chart");
      setPatternFilter("all");
      setPatternsOn(true);
    },
  };

  const importFile = async (f: File | undefined) => {
    if (!f) return;
    if (f.size > 1_000_000) return note("Import refused: file larger than 1 MB");
    try {
      const text = await f.text();
      const j = JSON.parse(text) as { format?: unknown; drawings?: unknown };
      if (j.format !== "xchart-drawings" || !Array.isArray(j.drawings)) return note("Import refused: not an XChart drawings file");
      const r = importDrawings(j, ctx, undefined, data.bars[data.bars.length - 1]?.t ?? Math.floor(Date.now() / 1000));
      if (!r.ok.length && r.rejected.length && r.rejected[0].index < 0) return note(`Import refused: ${r.rejected[0].reason}`);
      setLayout((l) => {
        const taken = new Set(l.drawings.map((d) => d.id));
        const added = r.ok.slice(0, Math.max(0, 500 - l.drawings.length)).map((d, i) => {
          let id = d.id;
          for (let k = 2; taken.has(id); k++) id = `${d.id}-${k}`.slice(0, 64);
          taken.add(id);
          return { ...d, id, layerOrder: l.drawings.length + i };
        });
        return { ...l, drawings: [...l.drawings, ...added] };
      });
      note(`Imported ${r.ok.length} drawing(s)${r.migrated ? ` (${r.migrated} migrated)` : ""}${r.rejected.length ? `, skipped ${r.rejected.length} invalid` : ""}`);
    } catch {
      note("Import refused: invalid JSON");
    }
  };

  const drawingState: DrawingControlState = {
    registered,
    tool,
    setTool,
    supports: {
      magnet: true, stay: true, "box-zoom": true, "zoom-in": true, "zoom-out": true, "reset-zoom": true, "lock-all": true, "hide-all": true,
      undo: dr.canUndo, redo: dr.canRedo, delete: !!dr.selected, "delete-all": layout.drawings.length > 0, "object-tree": true,
    },
    pressed: { magnet: dr.magnet, stay: dr.stay, "box-zoom": dr.boxZoom, "lock-all": dr.allLocked, "hide-all": dr.allHidden, "object-tree": panel && panelTab === "object-tree" },
    run: (c) => {
      const e = engineRef.current;
      if (c === "zoom-in") e?.zoom(1.25);
      else if (c === "zoom-out") e?.zoom(0.8);
      else if (c === "reset-zoom") {
        e?.fit();
        e?.setScale({ auto: true });
      }
      else if (c === "box-zoom") dr.setBoxZoom(!dr.boxZoom);
      else if (c === "magnet") dr.setMagnet(!dr.magnet);
      else if (c === "stay") dr.setStay(!dr.stay);
      else if (c === "lock-all") dr.lockAll();
      else if (c === "hide-all") dr.hideAll();
      else if (c === "undo") dr.undo();
      else if (c === "redo") dr.redo();
      else if (c === "delete") dr.deleteSelected();
      else if (c === "delete-all") {
        if (confirm("Remove all unlocked drawings on this chart? Locked drawings are kept.")) {
          const n = dr.deleteAllUnlocked();
          note(n ? `Removed ${n} drawing(s)` : "All drawings are locked");
        }
      }
      else if (c === "object-tree") togglePanel(!(panel && panelTab === "object-tree"), "object-tree");
    },
  };

  const exchange = symbol.split(":")[0];
  const last = data.bars[data.bars.length - 1];
  const panelContent = (id: string) => {
    if (id === "instrument") {
      return (
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
          <dt className="text-muted">Symbol</dt><dd className="font-mono">{symbol.split(":").slice(1).join(":")}</dd>
          <dt className="text-muted">Name</dt><dd>{data.name || "—"}</dd>
          <dt className="text-muted">Exchange / feed</dt><dd>{exchange}</dd>
          <dt className="text-muted">Timeframe</dt><dd>{tf}</dd>
          <dt className="text-muted">Bars loaded</dt><dd>{data.bars.length}</dd>
          <dt className="text-muted">Last bar</dt><dd>{last ? new Date(last.t * 1000).toISOString().slice(0, 16).replace("T", " ") + " UTC" : "—"}</dd>
          <dt className="text-muted">Source</dt><dd>{data.source || "—"}</dd>
          <dt className="text-muted">Freshness</dt><dd>{data.delayed ?? "Live · refreshes 30s"}</dd>
          <dd className="col-span-2 pt-1"><button onClick={() => setDataCapOn(true)} className="text-accent hover:underline">Market data capability and Dhan probe →</button></dd>
        </dl>
      );
    }
    if (id === "oi") return <XInterestDetails summary={xinterest.summary} enabled={xiOn} onEnable={() => setXiOn(true)} times={barTimes} />;
    if (id === "volume") return <XVolumeDetails summary={xvolume.summary} enabled={xvOn} onEnable={handlers.xvolume} />;
    if (id === "data-window") {
      const b = cross?.bar;
      if (!b) return <p className="text-muted">Move the crosshair over the chart.</p>;
      return (
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 font-mono">
          <dt className="text-muted">Time</dt><dd>{new Date(b.t * 1000).toISOString().slice(0, 16).replace("T", " ")}</dd>
          <dt className="text-muted">Open</dt><dd>{fmtPrice(b.o)}</dd>
          <dt className="text-muted">High</dt><dd>{fmtPrice(b.h)}</dd>
          <dt className="text-muted">Low</dt><dd>{fmtPrice(b.l)}</dd>
          <dt className="text-muted">Close</dt><dd>{fmtPrice(b.c)}</dd>
          <dt className="text-muted">Volume</dt><dd>{b.v ? b.v.toLocaleString("en-IN") : "—"}</dd>
        </dl>
      );
    }
    if (id === "object-tree") {
      return (
        <div>
          <p className="mb-1 text-[10px] uppercase tracking-wider text-muted">Drawings ({layout.drawings.length})</p>
          <DrawingObjectTree api={dr} instances={layout.drawings} onInstances={updateInstances} onProperties={() => setPanelTab("properties")} />
          <p className="mb-1 mt-3 text-[10px] uppercase tracking-wider text-muted">Drawing alerts</p>
          <DrawingAlerts api={dr} instances={layout.drawings} onInstances={updateInstances} onProperties={() => setPanelTab("properties")} />
          <p className="mb-1 mt-3 text-[10px] uppercase tracking-wider text-muted">Indicators ({layout.indicators.length})</p>
          <ul className="space-y-0.5">
            {layout.indicators.map((x) => (
              <li key={x.uid} className="flex items-center gap-2 rounded px-1 py-0.5 hover:bg-white/[0.04]">
                <span className="flex-1">{CHART_INDICATOR_BY_ID[x.id]?.name ?? x.id}</span>
                <button aria-label={`Remove ${x.id}`} onClick={() => setIndicators(layout.indicators.filter((y) => y.uid !== x.uid))} className="text-muted hover:text-rose-300">✕</button>
              </li>
            ))}
          </ul>
        </div>
      );
    }
    if (id === "tape") return (
      <div className="space-y-2 text-muted">
        <p>Every trade in time order with size, price and aggressor side, from a trades CSV or a recording you load. There is no live trade feed.</p>
        <button onClick={handlers.tape} className="rounded-md border border-line px-3 py-1.5 text-soft hover:bg-white/[0.04]">Open Time and Sales</button>
      </div>
    );
    if (id === "dom") return (
      <div className="space-y-2 text-muted">
        <p>Resting buy and sell orders by price, read-only: five-level depth from your connected Dhan or Angel One account, or depth snapshots from a recording you load.</p>
        <button onClick={handlers.dom} className="rounded-md border border-line px-3 py-1.5 text-soft hover:bg-white/[0.04]">Open Depth of Market</button>
      </div>
    );
    if (id === "liquidity") return (
      <div className="space-y-2 text-muted">
        <p>A heatmap of resting orders by price over time, from depth you record: a recording file, or what the Depth of Market panel captures while it is open. No provider sells depth history.</p>
        <button onClick={handlers.heatmap} className="rounded-md border border-line px-3 py-1.5 text-soft hover:bg-white/[0.04]">Open liquidity heatmap</button>
      </div>
    );
    if (id === "properties") return <DrawingProperties api={dr} instances={layout.drawings} onInstance={(i) => setLayout((l) => ({ ...l, drawings: l.drawings.map((x) => (x.id === i.id ? i : x)) }))} />;
    return null;
  };

  return (
    <div ref={rootRef} className="-m-4 flex flex-col bg-ink sm:-m-6">
      {/* Main toolbar (existing controls retained) */}
      <div className="flex items-center gap-1.5 overflow-x-auto border-b border-line bg-panel px-2 py-1.5 sm:flex-wrap sm:gap-2 sm:overflow-visible sm:px-3 [&>*]:shrink-0">
        <SymbolSearch symbol={symbol} name={data.name} onPick={(s) => nav({ symbol: s })} />
        <span aria-hidden className="hidden h-5 w-px bg-line sm:block" />
        <div role="group" aria-label="Timeframe" data-xpro="timeframe" className="flex rounded-md bg-ink/60 p-0.5">
          {tfs.map((t) => (
            <button key={t} onClick={() => nav({ tf: t })} aria-pressed={tf === t} className={`h-7 rounded px-2 font-mono text-xs transition-colors ${tf === t ? "bg-accent/20 font-semibold text-accent" : "text-soft hover:bg-white/5 hover:text-white"}`}>{t}</button>
          ))}
        </div>
        <span aria-hidden className="hidden h-5 w-px bg-line sm:block" />
        <label className="sr-only" htmlFor="chart-style">Chart type</label>
        <select id="chart-style" value={layout.style} onChange={(e) => setLayout((l) => ({ ...l, style: e.target.value as ChartStyle }))} className="h-8 rounded-md border border-line bg-ink px-2 text-xs text-soft hover:border-white/20">
          <optgroup label="Time-based">{TERMINAL_CHART_TYPES.filter((t) => t.axis === "time").map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}</optgroup>
          <optgroup label="Price-based (no time axis)">{TERMINAL_CHART_TYPES.filter((t) => t.axis === "price").map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}</optgroup>
        </select>
        <button onClick={() => setPicker(true)} className="h-8 rounded-md border px-2.5 text-xs font-medium hover:bg-white/5" style={{ borderColor: tint(MODULE_COLORS.XIndicators, 0.45), background: tint(MODULE_COLORS.XIndicators, 0.08) }}><span className="font-serif italic" style={{ color: MODULE_COLORS.XIndicators }}>ƒx</span> Indicators{layout.indicators.length ? <span className="ml-1 rounded bg-white/10 px-1 text-[10px] text-muted">{layout.indicators.length}</span> : null}</button>
        <button
          onClick={() => {
            setLab((v) => {
              try { localStorage.setItem("txp.lab.open", v ? "0" : "1"); } catch {}
              return !v;
            });
          }}
          aria-pressed={lab}
          className={`h-8 rounded-md border px-2.5 text-xs font-medium ${lab ? "border-accent/60 bg-accent/10 text-accent" : "border-line hover:border-white/20 hover:bg-white/5"}`}
        >
          {"{}"} XScript Lab
        </button>
        <ChartsMenu
          setup={setup}
          current={currentChart}
          saved={savedCharts.list}
          store={savedCharts.store}
          onNew={() => { setCurrentChart(null); applySetup({ v: 1, grid: "1", cells: [{ ...mainCell, indicators: toCell(DEFAULT_LAYOUT.indicators) }] }); note("New chart"); }}
          onAdd={() => gridOp(addChart(setup, { ...mainCell, indicators: [] }))}
          onGrid={(g) => gridOp(setGrid(setup, g))}
          onOpen={(c) => { setCurrentChart({ id: c.id, name: c.name }); applySetup(c.setup); note(`Opened "${c.name}"`); }}
          onSave={async (id, name) => {
            const r = await savedCharts.save({ id, name, setup });
            if (r.ok) { setCurrentChart({ id, name }); note(`Saved "${name}"`); }
            return r;
          }}
          onDelete={async (c) => {
            if (!(await savedCharts.remove(c.id))) return note("Could not delete on the server; try again.");
            if (currentChart?.id === c.id) setCurrentChart(null);
            note(`Deleted "${c.name}"`);
          }}
        />
        <div className="ml-auto flex items-center gap-0.5 rounded-md bg-ink/60 p-0.5">
          <button aria-label="Zoom in" onClick={() => engineRef.current?.zoom(1.25)} className="h-7 w-7 rounded-md text-soft hover:bg-white/5">＋</button>
          <button aria-label="Zoom out" onClick={() => engineRef.current?.zoom(0.8)} className="h-7 w-7 rounded-md text-soft hover:bg-white/5">－</button>
          <button aria-label="Reset view" onClick={() => engineRef.current?.fit()} className="h-7 rounded-md px-2 text-xs text-soft hover:bg-white/5">Reset</button>
          <button
            onClick={() => {
              try {
                localStorage.setItem("txp.layout.default", JSON.stringify({ indicators: layout.indicators, style: layout.style }));
                note("Saved as default layout");
              } catch {}
            }}
            className="h-7 rounded-md px-2 text-xs text-soft hover:bg-white/5"
          >
            Save layout
          </button>
          <button aria-label={panel ? "Hide analytical panel" : "Show analytical panel"} aria-pressed={panel} onClick={() => togglePanel(!panel)} className="hidden h-7 rounded-md px-2 text-xs text-soft hover:bg-white/5 md:block">Panel</button>
          <button aria-label={bottom ? "Hide workspace panel" : "Show workspace panel"} aria-pressed={bottom} onClick={() => setBottom((v) => !v)} className="h-7 rounded-md px-2 text-xs text-soft hover:bg-white/5">Workspace</button>
        </div>
      </div>

      <TopMenuBar onAction={(a) => handlers[a]()} />

      <div className="flex flex-wrap items-center gap-2 border-b border-line bg-ink px-3 py-1">
        <span className="max-w-[40ch] truncate text-xs text-soft" title={data.name}>{data.name}</span>
        <span className={`rounded px-1.5 py-0.5 text-[10px] ${data.delayed ? "bg-gold/15 text-gold" : "bg-up/15 text-up"}`}>{data.delayed ?? "Live · refreshes 30s"}</span>
        <span className="hidden text-[11px] text-muted sm:inline">Click an indicator name on the chart for its settings.</span>
        {data.notice && <span className="text-xs text-gold">{data.notice}</span>}
        {tool !== "cursor" && (
          <span className="text-xs text-gold">
            {TOOL_REGISTRY[tool]?.name}: {TOOL_REGISTRY[tool]?.anchors === "multi" ? "click points, double-click to finish" : `click ${TOOL_REGISTRY[tool]?.anchors} point${TOOL_REGISTRY[tool]?.anchors === 1 ? "" : "s"}`} · Esc to cancel{dr.magnet ? " · magnet on (hold Ctrl to bypass)" : ""}{dr.stay ? " · stay-in-drawing" : ""}
          </span>
        )}
        {savedNote && <span role="status" className="text-xs text-up">{savedNote}</span>}
        <span className="hidden text-[10px] text-muted sm:inline" title={sync.status === "local" ? "Drawings are saved in this browser (sign in to sync across devices)" : sync.lastSync ? `Last synced ${new Date(sync.lastSync).toLocaleTimeString()}` : undefined}>
          {sync.status === "synced" ? "Drawings synced" : sync.status === "syncing" ? "Syncing…" : sync.status === "offline" ? "Offline: saved in this browser" : sync.status === "error" ? "Sync error: saved in this browser" : "Saved in this browser"}
        </span>
      </div>
      <div ref={chartBoxRef} style={chartHeight ? { height: chartHeight } : undefined} className={`grid h-[max(420px,calc(100dvh-53px-64px-84px))] min-h-[320px] grid-cols-[minmax(0,1fr)] lg:h-[max(520px,calc(100dvh-53px-84px))] ${lab ? "grid-rows-[minmax(0,1fr)_minmax(0,1fr)] lg:grid-cols-[minmax(0,1fr)_420px] lg:grid-rows-1" : ""}`}>
        <div className="relative flex min-h-0 min-w-0">
          <DrawingRail s={drawingState} />
          <div className="relative flex min-h-0 min-w-0 flex-1 flex-col">
            <div className={`relative min-h-0 flex-1 ${extra.length ? "grid gap-1 bg-line p-px" : ""}`} style={extra.length ? gridTemplate(gridId) : undefined}>
              <div className={`relative min-h-0 min-w-0 ${extra.length ? "flex flex-col bg-panel" : "h-full"}`} style={extra.length ? cellPlacement(gridId, 0) : undefined}>
              {extra.length > 0 && (
                <div className="flex items-center gap-1 border-b border-line px-1.5 py-1 text-[11px]">
                  <span className="rounded bg-white/[0.06] px-1.5 py-0.5 font-mono text-[10px] text-muted">1</span>
                  <span className="truncate text-soft">{symbol} · {tf}</span>
                  <span className="text-[10px] text-muted max-sm:hidden">main chart (drawings, studies, panels)</span>
                  <span className="ml-auto flex items-center gap-1" role="group" aria-label="Chart linking">
                    {([["symbol", "Symbol", "Other charts follow this chart's instrument"], ["crosshair", "Crosshair", "Other charts show this chart's crosshair time (dashed), and this chart shows theirs"]] as const).map(([k, label, tip]) => (
                      <button key={k} data-testid={`xpro-link-${k}`} aria-pressed={link[k]} title={tip} onClick={() => setLink((l) => ({ ...l, [k]: !l[k] }))}
                        className={`h-6 whitespace-nowrap rounded-md border px-1.5 text-[10px] ${link[k] ? "border-slate-400/60 bg-slate-500/15 text-soft" : "border-line text-muted hover:bg-white/5"}`}>⛓ {label}</button>
                    ))}
                  </span>
                  <button onClick={() => gridOp(removeChart(setup, 0))} aria-label="Delete chart 1" title="Delete this chart (the next chart becomes the main chart)" className="h-6 w-6 rounded-md text-muted hover:bg-white/5 hover:text-down">✕</button>
                </div>
              )}
              <div className="relative min-h-0 flex-1 h-full">
              {data.status === "ready" && data.bars.length > 0 ? (
                <PriceChart
                  bars={data.bars}
                  style={layout.style}
                  indicators={chartIndicators}
                  onIndicatorsChange={onChartIndicators}
                  tf={tf}
                  scripts={chartScripts}
                  typeSettings={priceAxis ? layout.typeSettings?.[layout.style as DerivedKind] : undefined}
                  compare={compareOn && compareView.series.length ? compareView.series : undefined}
                  onDerived={setDerivedInfo}
                  extraMarkers={extraMarkers}
                  intraday={intradayTf}
                  engineRef={engineRef}
                  onCrosshair={onMainCrosshair}
                  paneSizes={layout.paneSizes}
                  onPaneResize={(sz) => setLayout((l) => ({ ...l, paneSizes: sanitizePaneSizes(sz) }))}
                  className="h-full"
                />
              ) : (
                <div className="grid h-full place-items-center text-sm text-muted">
                  {data.status === "error" ? data.error : data.status === "ready" ? "No price history for this symbol yet." : "Loading chart…"}
                </div>
              )}
              </div>
              </div>
              {extra.map((c, i) => (
                <div key={i} className="h-full min-h-0 min-w-0" style={cellPlacement(gridId, i + 1)}>
                  <ChartCell
                    index={i + 1}
                    cell={c}
                    bus={crossBus}
                    linkCross={link.crosshair}
                    linkSymbol={link.symbol}
                    onChange={(n) => {
                      // With the symbol linked, picking an instrument in any chart changes the main chart (and so all of them).
                      if (link.symbol && n.symbol !== c.symbol) return nav({ symbol: n.symbol });
                      setExtra((x) => x.map((y, k) => (k === i ? n : y)));
                    }}
                    onRemove={() => gridOp(removeChart(setup, i + 1))}
                    onMakeMain={() => {
                      const cells = [...setup.cells];
                      [cells[0], cells[i + 1]] = [cells[i + 1], cells[0]];
                      applySetup({ ...setup, cells });
                    }}
                  />
                </div>
              ))}
            </div>
            <QuickToolbar key={quickKey} registered={registered} overlays={quickOverlays} activeIds={quickActive} onToggle={toggleQuick} />
            {bottom && <BottomPanel onClose={() => setBottom(false)} onAction={(a) => handlers[a as keyof typeof handlers]?.()} />}
          </div>
          {panel && <SidePanel tab={panelTab} setTab={setPanelTab} onClose={() => togglePanel(false)} render={panelContent} />}
        </div>
        {lab && (
          <div className="min-h-0 border-t border-line lg:border-l lg:border-t-0">
            <XScriptLab
              applied={applied}
              status={status}
              onApply={(s) => setApplied((a) => [...a.filter((x) => x.uid !== s.uid), s])}
              onRemove={(uid) => setApplied((a) => a.filter((x) => x.uid !== uid))}
              onInputs={(uid, inputs) => setApplied((a) => a.map((x) => (x.uid === uid ? { ...x, inputs } : x)))} onReplace={(fn) => setApplied(fn)}
              onClose={() => {
                setLab(false);
                try { localStorage.setItem("txp.lab.open", "0"); } catch {}
              }}
            />
          </div>
        )}
      </div>

      <div role="separator" aria-orientation="horizontal" aria-label="Resize the chart height" tabIndex={0} title="Drag to resize the chart · double-click to reset"
        onPointerDown={startChartResize} onDoubleClick={() => saveChartHeight(null)}
        onKeyDown={(e) => { if (e.key === "ArrowUp" || e.key === "ArrowDown") { e.preventDefault(); const h = chartBoxRef.current?.getBoundingClientRect().height ?? 600; saveChartHeight(h + (e.key === "ArrowDown" ? 40 : -40)); } }}
        className="group flex h-2 cursor-row-resize touch-none items-center justify-center border-t border-line bg-panel hover:bg-accent/10 focus-visible:bg-accent/20 focus-visible:outline-none">
        <span aria-hidden className="h-0.5 w-10 rounded bg-line group-hover:bg-accent" />
      </div>
      <p className="border-t border-line bg-panel px-3 py-1 text-[10px] text-muted">
        Source: {data.source || "—"}. Scroll to zoom · drag to pan (up/down too) · drag or scroll any price axis (or the time axis) to stretch it · double-click an axis to reset it. Select a drawing to move it or drag its handles; Del removes it, Ctrl+Z / Ctrl+Y undo and redo, Shift+L locks it. Research tool only, not investment advice.
      </p>

      {/* Analysis and settings strips sit below the chart, so the chart keeps its own space (S.07 layout fix). */}
      <div aria-label="Chart analysis and settings" className="flex flex-col">
        <ExplainPanel symbol={symbol} replayBeforeEnd={replayBeforeEnd} />
        {autoRun && (
          <div role="status" aria-label={`${autoRun.name} result`} className="flex items-start gap-3 border-b border-line bg-panel px-3 py-1.5 text-[11px]">
            <div className="min-w-0 flex-1 space-y-0.5">
              <p><span className="font-medium" style={{ color: MODULE_COLORS.XDraw }}>{autoRun.name}</span> · {autoRun.drawings.length} drawing(s) added {autoRun.name.startsWith("Gamma exposure level") ? "from the current option chain" : "at the last completed bar"} · model output, not advice</p>
              {autoRun.summary.filter(Boolean).map((s, i) => <p key={i} className="truncate font-mono text-muted" title={s}>{s}</p>)}
              {autoRun.overlays.slice(0, 2).map((o) => <p key={o.id} className="truncate text-muted" title={o.methodology}>Method: {o.methodology}</p>)}
              {autoRun.unavailable.map((u, i) => <p key={i} className="text-gold">Unavailable ({u.missing.join(", ")}{u.blocker !== "none" ? ` · ${u.blocker}` : ""}): {u.reason}</p>)}
            </div>
            <button onClick={() => setAutoRun(null)} aria-label="Dismiss automatic tool result" className="rounded px-1.5 text-muted hover:bg-white/5">✕</button>
          </div>
        )}

        {patternsOn && (
          <div role="region" aria-label="Pattern markers" className="flex items-start gap-3 border-b border-line bg-panel px-3 py-1.5 text-[11px]">
            <div className="min-w-0 flex-1 space-y-0.5">
              <p className="flex flex-wrap items-center gap-2">
                <span className="font-medium" style={{ color: MODULE_COLORS.XPattern }}>Patterns</span>
                <label className="sr-only" htmlFor="pattern-kind">Pattern kind</label>
                <select id="pattern-kind" value={patternKind} onChange={(e) => { setPatternKind(e.target.value as PatternKind); setPatternFilter("all"); }} className="rounded border border-line bg-transparent px-1 py-0.5 text-[11px]">
                  <option value="candles">Candlestick (72)</option>
                  <option value="chart">Chart, harmonic, structure and Elliott (42)</option>
                </select>
                <label className="sr-only" htmlFor="pattern-filter">Pattern filter</label>
                <select id="pattern-filter" value={patternFilter} onChange={(e) => setPatternFilter(e.target.value as PatternFilter)} className="rounded border border-line bg-transparent px-1 py-0.5 text-[11px]">
                  {FILTERS_BY_KIND[patternKind].map((f) => <option key={f} value={f}>{FILTER_LABELS[f]}</option>)}
                </select>
                {patterns.state.status === "loading" && <span className="text-muted">Detecting…</span>}
                {patterns.state.status === "ok" && (
                  <span className="text-muted">
                    {patterns.stats.total} detection(s) of {patterns.stats.patterns} pattern(s) on {patterns.state.bars} completed bars · {patterns.stats.bullish} bullish · {patterns.stats.bearish} bearish · {patterns.stats.neutral} neutral · {patterns.stats.confirmed} confirmed · {patterns.stats.invalidated} invalidated
                    {patterns.state.excludedFormingBars ? ` · ${patterns.state.excludedFormingBars} forming bar(s) excluded` : ""}
                  </span>
                )}
              </p>
              {patterns.state.status === "error" && <p className="text-gold">Unavailable: {patterns.state.message}</p>}
              {patterns.state.status === "ok" && patterns.shown.slice(-4).reverse().map((d, i) => (
                <p key={`${d.pattern}-${d.time}-${i}`} className="flex items-center gap-2 font-mono text-muted" title={`${d.confirmation}. Invalidation: ${d.invalidation}${d.target != null ? `. Target: ${fmtPrice(d.target)}` : ""}${d.ratios ? `. Ratios: ${Object.entries(d.ratios).map(([k, v]) => `${k} ${v}`).join(", ")}` : ""}`}>
                  <span className="truncate">{new Date(d.time * 1000).toISOString().slice(0, 10)} · {d.name} · {d.direction}{d.breakout ? ` (broke ${d.breakout})` : ""} · {d.status} · {d.type}{d.source === "tradestxpro" && patternKind === "candles" ? " · TXP" : ""}</span>
                  {d.points && d.points.length >= 2 && (
                    <button
                      onClick={() => {
                        const spec = toPolylineSpec(d, d.direction === "bearish" ? "#ef4444" : d.direction === "bullish" ? "#22c55e" : "#94a3b8");
                        if (spec && drAddAll([spec]) === 0) note("Drawing not added (500-drawing limit)");
                      }}
                      className="shrink-0 rounded border border-line px-1 hover:bg-white/5"
                      aria-label={`Draw ${d.name} on the chart`}
                    >
                      Draw
                    </button>
                  )}
                </p>
              ))}
              {patterns.state.status === "ok" && <p className="text-muted">{patterns.state.disclaimer} {patterns.state.evaluationNote}</p>}
            </div>
            <button onClick={() => setPatternsOn(false)} aria-label="Hide pattern markers" className="rounded px-1.5 text-muted hover:bg-white/5">✕</button>
          </div>
        )}

        {priceAxis && (
          <ChartTypeStrip
            kind={layout.style as DerivedKind}
            settings={layout.typeSettings?.[layout.style as DerivedKind] ?? {}}
            onSettings={(st) => setLayout((l) => ({ ...l, typeSettings: { ...l.typeSettings, [l.style]: st } }))}
            onReset={() => setLayout((l) => ({ ...l, typeSettings: { ...l.typeSettings, [l.style]: {} } }))}
            info={derivedInfo}
          />
        )}
        {compareOn && <CompareStrip items={compareView.items} max={MAX_COMPARE} priceAxis={priceAxis} onClose={() => setCompareOn(false)}
          onAdd={(sym) => setCompareSyms((c) => (c.length >= MAX_COMPARE || c.some((x) => x.symbol === sym) || sym === symbol ? c : [...c, { symbol: sym, color: COMPARE_COLORS.find((k) => !c.some((x) => x.color === k)) ?? COMPARE_COLORS[0] }]))}
          onRemove={(sym) => setCompareSyms((c) => c.filter((x) => x.symbol !== sym))} />}
        {replay && (
          <ReplayStrip times={loadedTimes} cursor={replayCursor ?? 0} playing={replay.playing} speed={replay.speed} intraday={intradayTf}
            onCursor={replayTo} onPlaying={(v) => setReplay((r) => (r ? { ...r, playing: v && r.cursor < loaded.bars.length - 1, anchor: r.cursor } : r))}
            onSpeed={(v) => setReplay((r) => (r ? { ...r, speed: v } : r))} onExit={() => { setReplay(null); setSimOpen(false); }}
            trading={simOpen} onTrading={() => setSimOpen((v) => !v)}
            notes={[
              "Everything on the chart, every study and panel is computed from bars up to the cursor; no later bar is loaded into them.",
              hiddenIds.length ? `${hiddenIds.length} drawing(s) made before replay and anchored after the cursor are hidden.` : "",
              patternsOn ? (replay.playing ? "Pattern markers refresh when paused (detected on bars up to that point)." : "Pattern markers are detected on bars up to the cursor.") : "",
              xiOn ? "Open interest uses sessions up to the cursor; the strike profile exists only for the latest stored session." : "",
              ovOn || tvOn || maOn ? "OptionVision, TradeVision and Multi-AI use the latest data and are hidden until the last bar." : "",
              "Drawing alerts are paused. Live updates continue to load but stay hidden until you step to them.",
            ].filter(Boolean)} />
        )}
        {replay && simOpen && simResult && replayCursor !== null && (
          <XReplayTrade result={simResult} cursorClose={data.bars[data.bars.length - 1].c} cursorBar={replayCursor} intraday={intradayTf} settings={simEff.settings}
            ordersCount={simEff.orders.length} onPlace={simPlace} onCancel={simCancel} onSettings={(st) => setSim({ ...simEff, settings: st })}
            onReset={() => setSim({ key: simKey, firstT: simFirstT, orders: [], cancels: {}, settings: sim.settings })} onExport={simExport} onClose={() => setSimOpen(false)} />
        )}
        {xrOn && chartReady && <XRiskStrip bars={data.bars} tf={tf} intraday={intradayTf} oiCombination={oiCombination} oiNote={oiNote} readPosition={readPosition} selectedId={dr.selected} version={dr.version} onDraw={drAddAll} onClose={() => setXrOn(false)} drawDisabled={priceAxis ? "The plan uses time-based bars; drawing it needs a time-based chart type (price-based types hide drawings)." : null} />}
        {ovOn && (
          <OptionVisionStrip underlying={ovU} unavailable={ovAvail.ok ? null : ovAvail.reason} data={optionVision.data} error={optionVision.error} loading={optionVision.loading}
            expiry={ovExpiry && ovExpiry.u === ovU ? ovExpiry.e : null} onExpiry={(e) => ovU && setOvExpiry({ u: ovU, e })} layers={ovLayers} onLayers={setOvLayers} onClose={() => setOvOn(false)} />
        )}
        {xio.available && (
          <div className="flex flex-col gap-2">
            <div className="flex items-center gap-2 text-xs">
              <button type="button" data-testid="xintel-overlays-toggle" className="rounded border border-violet-500/40 bg-violet-500/10 px-2 py-0.5 text-violet-500 hover:border-violet-500"
                aria-expanded={xioOpen} onClick={() => setXioOpen((v) => !v)}>
                XIntelligence overlays {Object.values(xio.prefs).filter(Boolean).length ? `(${Object.values(xio.prefs).filter(Boolean).length} on)` : "(off)"}
              </button>
              {replay && Object.values(xio.prefs).some(Boolean) && <span className="text-muted">Hidden during replay.</span>}
            </div>
            {xioOpen && <XIntelOverlayPanel o={xio} replay={Boolean(replay)} onClose={() => setXioOpen(false)} />}
          </div>
        )}
        {tvOn && (
          <TradeVisionStrip code={tvCode} unavailable={tvAvail.ok ? null : tvAvail.reason} data={tradeVision.data} error={tradeVision.error} loading={tradeVision.loading}
            horizon={tvHorizon} onHorizon={setTvHorizon} visible={tvVisible} onVisible={setTvVisible}
            annotate={tvAnnotate === tvKey} onAnnotate={() => setTvAnnotate(tvKey)}
            skipped={tradeVision.overlay?.skipped ?? []} listed={tradeVision.overlay?.listed ?? []}
            signalsLine={aiEligible && !aiFromEod ? BROKER_SIGNALS_NOTE : aiSignalsLine(tradeVision.data?.chartSignals)} onClose={() => setTvOn(false)} />
        )}
        {maOn && (
          <ConsensusStrip code={tvCode} horizon={tvHorizon} unavailable={tvAvail.ok ? null : tvAvail.reason} requested={multiAi.requested} onRun={() => multiAi.key && setMaRun(multiAi.key)}
            data={multiAi.consensus} allowed={multiAi.allowed} error={multiAi.error} loading={multiAi.loading} onDraw={drAddAll} signalsLine={aiEligible && !aiFromEod ? BROKER_SIGNALS_NOTE : aiSignalsLine(multiAi.data?.chartSignals)} onClose={() => setMaOn(false)}
            drawDisabled={priceAxis ? "AI drawings use time-based bars; adding them needs a time-based chart type." : null} />
        )}
        {xiOn && <XInterestStrip summary={xinterest.summary} underlying={xinterest.underlying} settings={xi} onSettings={setXi} onClose={() => setXiOn(false)} />}
        {gexOn && <GexStrip calc={gex.calc} error={gex.error} loading={gex.loading} unavailable={ovAvail.ok ? null : ovAvail.reason.replace("OptionVision", "Gamma exposure")} expiries={gex.data?.expiries ?? []} settings={gexSet} onSettings={setGexSet} onClose={() => setGexOn(false)} onPin={pinGammaLevels} />}
        {xeOn && <XEffortStrip result={xe.result} settings={xeSet} onSettings={setXeSet} onClose={() => setXeOn(false)} />}
        {xfOn && <XFrameStrip result={xf.result} settings={xfSet} onSettings={setXfSet} onClose={() => setXfOn(false)} />}
        {xszOn && <XSmartZonesStrip result={xsz.result} settings={xszSet} onSettings={setXszSet} onClose={() => setXszOn(false)} lastClose={data.bars.length ? data.bars[data.bars.length - 1].c : null} />}
        {xvtOn && <XVTrackerStrip result={xvt.result} settings={xvtSet} onSettings={setXvtSet} onClose={() => setXvtOn(false)} lastClose={data.bars.length ? data.bars[data.bars.length - 1].c : null} />}
        {xrevOn && <XReversalStrip result={replayBeforeEnd ? null : xrev.result} settings={xrevSet} onSettings={setXrevSet} onClose={() => setXrevOn(false)} candleNote={xrev.candleState} />}
        {sweepOn && <SweepStrip summary={sweeps.summary} settings={sweepSet} onSettings={setSweepSet} onClose={() => setSweepOn(false)} />}
        {xvOn && <XVolumeStrip summary={xvolume.summary} composite={xvolume.composite} settings={xv} onSettings={setXv} onClose={() => setXvOn(false)} intraday={intradayTf} times={barTimes} />}

        {strategyOn && (
          <div role="region" aria-label="Strategy" className="flex items-start gap-3 border-b border-line bg-panel px-3 py-1.5 text-[11px]">
            <div className="min-w-0 flex-1 space-y-0.5">
              <p className="flex flex-wrap items-center gap-2">
                <span className="font-medium" style={{ color: MODULE_COLORS.XStrategy }}>Strategy</span>
                <label className="sr-only" htmlFor="strategy-id">Strategy</label>
                <select id="strategy-id" title={activeStrategy?.description} value={activeStrategy ? strategyId : ""} onChange={(e) => { setStrategyId(e.target.value); setStrategyParams({}); }} className="rounded border border-line bg-transparent px-1 py-0.5 text-[11px]">
                  {!activeStrategy && <option value="">Select a strategy</option>}
                  {userStrategies.list.length > 0 && (
                    <optgroup label={`My strategies (${userStrategies.list.length})`}>
                      {userStrategies.list.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                    </optgroup>
                  )}
                  {STRATEGY_GROUPS.map(([cat, list]) => (
                    <optgroup key={cat} label={`${cat} (${list.length})`}>
                      {list.map((s) => <option key={s.id} value={s.id}>{s.name}{s.intradayOnly ? " (intraday)" : ""}</option>)}
                    </optgroup>
                  ))}
                </select>
                <button onClick={() => setTesterOn(true)} disabled={!strategy.input} title="Full report, walk-forward optimisation and overfitting check" className="rounded border border-line px-1.5 py-0.5 hover:bg-white/5 disabled:opacity-40">Test</button>
                <button onClick={() => setBuilderSpec(blankStrategy(strategyIds))} className="rounded border border-line px-1.5 py-0.5 hover:bg-white/5">New</button>
                {activeStrategy && userStrategies.byId[strategyId] ? (
                  <>
                    <button onClick={() => setBuilderSpec(userStrategies.byId[strategyId])} className="rounded border border-line px-1.5 py-0.5 hover:bg-white/5">Edit</button>
                    <button onClick={() => { if (window.confirm(`Delete "${activeStrategy.name}"?`)) { void userStrategies.remove(strategyId); setStrategyId(STRATEGIES[0].id); setStrategyParams({}); } }} className="rounded border border-line px-1.5 py-0.5 hover:bg-white/5">Delete</button>
                  </>
                ) : activeStrategy ? (
                  <button onClick={() => setBuilderSpec(copyStrategy(activeStrategy, strategyIds))} title="Copy this library strategy into the builder to edit it" className="rounded border border-line px-1.5 py-0.5 hover:bg-white/5">Copy and edit</button>
                ) : null}
                {activeStrategy?.params.map((p) => (
                  <label key={p.key} className="flex items-center gap-1 text-muted">
                    {p.label}
                    <input
                      type="number" min={p.min} max={p.max} step={p.integer ? 1 : 0.1}
                      value={strategyParams[p.key] ?? p.default}
                      onChange={(e) => { const v = Number(e.target.value); if (Number.isFinite(v)) setStrategyParams((x) => ({ ...x, [p.key]: v })); }}
                      className="w-14 rounded border border-line bg-transparent px-1 py-0.5 text-[11px]"
                    />
                  </label>
                ))}
              </p>
              {userStrategies.note && <p className="text-muted">{userStrategies.note}</p>}
              {strategy.result?.status === "invalid" && <p className="text-gold">Check the settings: {strategy.result.errors.join("; ")}</p>}
              {strategy.result?.status === "unavailable" && <p className="text-gold">Unavailable: {strategy.result.reason}</p>}
              {strategy.result?.status === "ok" && (() => {
                const r = strategy.result, st = r.stats, pct = (v: number | null) => (v === null ? "–" : `${v >= 0 ? "+" : ""}${v.toFixed(2)}%`);
                return (
                  <>
                    <p className="font-mono text-muted">
                      {st.trades} closed trade(s) on {r.bars} completed bars{strategy.excludedFormingBars ? ` (${strategy.excludedFormingBars} forming excluded)` : ""} · won {st.wins}
                      {st.winRatePct !== null ? ` (${st.winRatePct}%, 95% interval ${st.winRateCi?.[0]}–${st.winRateCi?.[1]}%)` : ""} · net {pct(st.totalReturnPct)} · max drawdown {st.maxDrawdownPct ?? "–"}% · profit factor {st.profitFactor ?? "–"} · exposure {st.exposurePct ?? "–"}% · buy and hold {pct(st.buyHoldPct)}
                    </p>
                    {r.open && <p className="font-mono text-muted">Open {r.open.side} since {new Date(r.open.entryTime * 1000).toISOString().slice(0, 10)} at {fmtPrice(r.open.entryPrice)}{r.open.stop !== null ? `, stop ${fmtPrice(r.open.stop)}` : ""} · {pct(r.open.markPct)} (not counted)</p>}
                    {r.next && <p className="font-mono text-muted">Latest signal: {r.next.action} {r.next.side}. {r.next.note}</p>}
                    <p className="text-muted" title={r.assumptions.join(" ")}>Historical simulation on the loaded bars; costs {r.costPct}% and slippage {r.slippagePct}% per side. Observed results, not probabilities or forecasts. Hover for the fill rules.</p>
                  </>
                );
              })()}
            </div>
            <button onClick={() => setStrategyOn(false)} aria-label="Hide strategy" className="rounded px-1.5 text-muted hover:bg-white/5">✕</button>
          </div>
        )}

      </div>

      <input ref={fileRef} type="file" accept="application/json,.json" className="hidden" aria-hidden tabIndex={-1} onChange={(e) => { void importFile(e.target.files?.[0]); e.target.value = ""; }} />

      {picker && (
        <IndicatorPicker
          active={layout.indicators}
          onRemove={(uid) => setIndicators(layout.indicators.filter((x) => x.uid !== uid))}
          onClose={() => setPicker(false)}
          onAdd={(def) => {
            setIndicators([...layout.indicators, newIndicator(def)]);
            setPicker(false);
          }}
        />
      )}

      {testerOn && activeStrategy && strategy.input && (
        <StrategyTester
          spec={activeStrategy}
          params={strategy.result?.status === "ok" ? strategy.result.params : {}}
          bars={strategy.input}
          intraday={intradayTf}
          onClose={() => setTesterOn(false)}
          initialTab={testerTab}
          choices={strategyChoices}
          onApplyParams={(p) => setStrategyParams(Object.fromEntries(Object.entries(p).filter(([k]) => activeStrategy.params.some((d) => d.key === k))))}
        />
      )}

      {builderSpec && (
        <StrategyBuilder
          key={builderSpec.id}
          initial={builderSpec}
          taken={strategyIds}
          store={userStrategies.store}
          onClose={() => setBuilderSpec(null)}
          onSave={async (spec) => {
            const r = await userStrategies.save(spec);
            if (r.ok) { setBuilderSpec(null); setStrategyId(spec.id); setStrategyParams({}); setStrategyOn(true); }
            return r;
          }}
        />
      )}

      {dataCapOn && <DataCapabilityPanel onClose={() => setDataCapOn(false)} />}
      {signalsOn && (
        <SignalsPanel configs={signalCfgs} results={signals.results} intraday={intradayTf} tf={tf} source={data.source || ""} lastBarTime={data.bars[data.bars.length - 1]?.t ?? null}
          alerts={signalAlerts} onChange={setSignals} onAdd={addSignalRule} onApplyAll={applySignalsEverywhere} onSaveDefault={saveSignalsDefault} onClose={() => setSignalsOn(false)} note={signalNote} />
      )}
      {radarOn && <RadarPanel symbol={symbol} tf={tf} onOpen={(s) => { setRadarOn(false); nav({ symbol: s }); }} onClose={() => setRadarOn(false)} />}
      {footView && <FootprintPanel initialView={footView} instrument={symbol} onClose={() => setFootView(null)} />}
      {domOn && <DomPanel key={symbol} initialView={domOn} symbol={symbol} onClose={() => setDomOn(false)} />}
      {xgpOpen && <XGammaPrimePanel underlying={ovU} unavailable={ovAvail.ok ? null : ovAvail.reason.replace("OptionVision", "XGamma Prime")} dailyBars={tf === "1D" ? data.bars : null} onClose={() => setXgpOpen(false)} />}
      {xgiOpen && <XGammaInstitutionalPanel underlying={ovU} unavailable={ovAvail.ok ? null : ovAvail.reason.replace("OptionVision", "XGamma Institutional")} onClose={() => setXgiOpen(false)} />}
      {xfzOpen && (
        <XFreezePanel
          live={{
            symbol, timeframe: tf, style: layout.style, typeSettings: priceAxis ? layout.typeSettings?.[layout.style as DerivedKind] : undefined, bars: data.bars, source: data.source, name: data.name, delayed: data.delayed, intraday: intradayTf,
            replay: replayCursor !== null, indicators: layout.indicators, drawings: layout.drawings, ready: chartReady,
            modules: ([[xvOn, "XVolume"], [xiOn, "XInterest"], [xszOn, "XSmart Zones"], [xfOn, "XFrame"], [xrevOn, "XReversal"], [xvtOn, "XVolume Tracker"], [xeOn, "XEffort"], [gexOn, "XGamma"], [ovOn, "OptionVision"], [tvOn, "TradeVision"], [patternsOn, "Pattern markers"], [autoOn, "Auto Patterns"], [autoDraw.specs.length > 0, "Auto Draw"], [consensus.runs.length > 0, "XSignal Consensus"], [strategyOn, "Strategy signals"], [compareOn, "Compare"], [applied.length > 0, "XScript"]] as [boolean, string][]).filter(([on]) => on).map(([, n]) => n),
          }}
          onClose={() => setXfzOpen(false)}
        />
      )}
      {xtState && <XTemplatesPanel state={xtState} tools={REGISTERED_TOOL_IDS} onApply={applyTemplate} onClose={() => setXtState(null)} />}
      {xprOpen && <XPortfolioRiskPanel key={xprOpen} symbol={symbol} initialTab={xprOpen} onClose={() => setXprOpen(false)} />}
      {xgcOpen && <XGammaChainPanel underlying={ovU} unavailable={ovAvail.ok ? null : ovAvail.reason.replace("OptionVision", "XGamma Chain")} onClose={() => setXgcOpen(false)} />}
      {autoOn && (
        <AutoPatternsPanel selection={autoSel} settings={autoSet} run={auto} availability={autoAvail} bars={data.bars} signals={signals.results} source={data.source || ""} tf={tf} intraday={intradayTf} servedTfs={tfs}
          onSelection={setAutoSel} onSettings={setAutoSet} onTemplate={applyAutoTemplate} onCopy={copyAutoDrawing} onBacktest={() => setPbOpen("backtest")} onClose={() => setAutoOn(false)} />
      )}
      {adOpen && (
        <AutoDrawPanel settings={adSet} scope={adScope} symbol={symbol} run={autoDraw} modules={adModules} intraday={intradayTf}
          drawingDisabled={priceAxis ? "Auto Draw needs a time-based chart type (price-based types hide drawings)" : !chartReady ? "Waiting for chart data" : null}
          onSettings={onAdSettings} onScope={onAdScope} onCopy={copyAutoDraw} onClose={() => setAdOpen(false)} />
      )}
      {aeOpen && (
        <AnalysisEnginesPanel store={aeStore} onStore={setAeStore} run={engines} symbol={symbol} tf={tf} locks={engineLocks}
          chartBlock={chartTypeBlock(layout.style, priceAxis)} compareFree={MAX_COMPARE - compareSyms.length}
          actions={aeActions} onClose={() => setAeOpen(false)} />
      )}
      {hoOpen && (
        <HandoffPanel source={hoSource} choices={hoChoices} customBias={customBias} autoSettings={autoEffective} run={hoReady ? handoff.runs[0] ?? null : null} bars={hoBars} completed={hoReady ? handoff.completed : 0} symbol={symbol} tf={tf} intraday={intradayTf}
          replaying={!!replay} strategyIds={strategyIds} onSource={setHoSource} onClose={() => setHoOpen(false)}
          onBuilder={(spec) => { setStrategyOn(true); setBuilderSpec(spec); }}
          onReplay={(i) => {
            const c = clampCursor(i - 5, loaded.bars.length);
            simRewind(c);
            setReplay({ key: `${symbol}|${tf}`, cursor: c, playing: false, speed: REPLAY_SPEEDS[0], anchor: c, pre: layout.drawings.map((d) => d.id) });
          }} />
      )}
      {csOpen && (
        <XSignalConsensusPanel specs={csSpecs} runs={consensus.runs} data={consensus.pickData} customTypes={auto.customTypes} intraday={intradayTf} tf={tf} source={data.source || ""}
          onSave={setCsSpecs} onDraft={setCsDraft} onClose={() => { setCsOpen(false); setCsDraft(null); }} />
      )}
      {pbOpen && <PatternBuilder key={pbOpen} initialTab={pbOpen} bars={data.bars} tf={tf} oi={xrevOi} shown={pbShown} onShow={setPbShown} onClose={() => setPbOpen(false)} />}
      {pbShown && pb.run && (
        <div data-testid="pattern-strip" className="fixed bottom-14 left-1/2 z-30 flex max-w-[92vw] -translate-x-1/2 items-center gap-2 rounded-full border border-line bg-panel/95 px-3 py-1 text-[11px] shadow">
          <span className="font-semibold">◆ {pbShown.name}</span>
          <span className="text-muted">{pb.run.status === "ok" ? `${pb.run.matches.length} matches on completed bars` : pb.run.reason}</span>
          <button onClick={() => setPbOpen("build")} className="text-accent hover:underline">Edit</button>
          <button onClick={() => setPbShown(null)} aria-label="Hide pattern markers" className="text-muted hover:text-white">✕</button>
        </div>
      )}
      {tapeOn && <TapePanel initialMode={tapeOn} instrument={symbol} onClose={() => setTapeOn(false)} />}

      {dialog && (
        <div className="fixed inset-0 z-50 grid place-items-center bg-black/60 p-4" onClick={() => setDialog(null)}>
          <div role="dialog" aria-modal="true" aria-label={dialog} onClick={(e) => e.stopPropagation()} className="w-full max-w-md overflow-hidden rounded-2xl border border-line bg-panel shadow-2xl">
            <div className="flex items-center justify-between border-b border-line px-4 py-3">
              <h2 className="font-semibold">{dialog === "presets" ? "Layout presets" : dialog === "templates" ? "Indicator templates" : "Chart settings"}</h2>
              <button onClick={() => setDialog(null)} aria-label="Close" className="rounded px-2 py-1 text-muted hover:bg-white/5">✕</button>
            </div>
            <div className="max-h-[60vh] overflow-auto p-2 text-sm">
              {dialog === "presets" && LAYOUT_PRESETS.map((p) => p.status === "active" ? (
                <button key={p.id} onClick={() => {
                  if (!p.config) { setDialog(null); return p.action ? handlers[p.action]() : setDialog("templates"); }
                  const cfg = p.config;
                  setLayout((l) => ({ ...l, style: cfg.style, indicators: cfg.indicators.filter((x) => CHART_INDICATOR_BY_ID[x.id]).map((x, i) => ({ uid: `p${Date.now()}${i}`, id: x.id, params: x.params })) }));
                  setDialog(null);
                  note(`Applied preset: ${p.label}`);
                }} className="flex w-full items-center justify-between rounded-lg px-3 py-2 text-left hover:bg-white/[0.05]">
                  {p.label}<span className="text-[11px] text-muted">{p.config ? `${p.config.indicators.length} indicators` : "your saved templates"}</span>
                </button>
              ) : (
                <div key={p.id} className="flex items-center justify-between px-3 py-2 text-muted" aria-disabled="true" title={p.reason}>{p.label}<span className="text-[10px]">Planned · {p.package}</span></div>
              ))}
              {dialog === "templates" && <Templates indicators={layout.indicators} onApply={(ind) => { setIndicators(ind); setDialog(null); }} />}
              {dialog === "settings" && (
                <div className="space-y-3 p-2">
                  <div className="flex items-center justify-between"><span>Theme</span><ThemeToggle /></div>
                  <label className="flex items-center justify-between gap-3">
                    <span>Colour-blind friendly gain/loss colours<br /><span className="text-[11px] text-muted">Blue/orange instead of green/red in XChart PRO overlays</span></span>
                    <input type="checkbox" checked={colorBlind} onChange={(e) => { setColorBlind(e.target.checked); try { localStorage.setItem("txp.xpro.colorblind", e.target.checked ? "1" : "0"); } catch {} }} />
                  </label>
                  <label className="flex items-center justify-between"><span>Show analytical panel</span><input type="checkbox" checked={panel} onChange={(e) => togglePanel(e.target.checked)} /></label>
                  <div className="flex items-center justify-between gap-3"><span>Market data capability<br /><span className="text-[11px] text-muted">Dhan and NSE data fields and the read-only probe</span></span><button onClick={() => { setDialog(null); setDataCapOn(true); }} className="shrink-0 rounded-md border border-line px-2 py-1 text-xs hover:bg-white/5">Open</button></div>
                  <label className="flex items-center justify-between"><span>Show workspace panel</span><input type="checkbox" checked={bottom} onChange={(e) => setBottom(e.target.checked)} /></label>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function Templates({ indicators, onApply }: { indicators: ActiveIndicator[]; onApply(ind: ActiveIndicator[]): void }) {
  const [list, setList] = useState<Template[]>([]);
  const [name, setName] = useState("");
  useEffect(() => {
    const t = readTemplates();
    Promise.resolve().then(() => setList(t));
  }, []);
  const save = (next: Template[]) => {
    setList(next);
    try { localStorage.setItem(TEMPLATES_KEY, JSON.stringify(next)); } catch {}
  };
  return (
    <div className="space-y-2 p-1">
      <form onSubmit={(e) => { e.preventDefault(); const n = name.trim().slice(0, 60); if (!n) return; save([...list.filter((x) => x.name !== n), { name: n, indicators: indicators.map((x) => ({ id: x.id, params: x.params })) }]); setName(""); }} className="flex gap-2">
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Template name" aria-label="Template name" className="h-8 flex-1 rounded-md border border-line bg-ink px-2 text-xs" />
        <button className="h-8 rounded-md border border-line px-3 text-xs hover:bg-white/5">Save current</button>
      </form>
      {list.length === 0 && <p className="px-1 text-xs text-muted">No saved templates.</p>}
      {list.map((t) => (
        <div key={t.name} className="flex items-center gap-2 rounded-lg px-2 py-1.5 hover:bg-white/[0.04]">
          <span className="flex-1 text-xs">{t.name} <span className="text-muted">({t.indicators.length})</span></span>
          <button onClick={() => onApply(t.indicators.filter((x) => CHART_INDICATOR_BY_ID[x.id]).map((x, i) => ({ uid: `t${Date.now()}${i}`, id: x.id, params: x.params })))} className="text-xs text-accent hover:underline">Apply</button>
          <button aria-label={`Delete template ${t.name}`} onClick={() => save(list.filter((x) => x.name !== t.name))} className="text-xs text-muted hover:text-rose-300">✕</button>
        </div>
      ))}
    </div>
  );
}
