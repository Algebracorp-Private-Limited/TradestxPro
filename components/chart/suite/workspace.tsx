"use client";

// XChart Suite workspace shell (XA.04): one component for all eleven products. It reuses the XChart renderer
// (PriceChart), the SDK drawing engine (useChartDrawings), the indicator picker, symbol search, saved charts,
// XScript Lab and the strategy engine. What each product runs is declared in lib/xchart-suite/workspaces.ts.
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { PriceChart, type ActiveIndicator, type CompareSeries } from "../price-chart";
import { useBars } from "../use-bars";
import { SymbolSearch } from "../symbol-search";
import { IndicatorPicker } from "../indicator-picker";
import { XScriptLab, useAppliedScripts } from "../xscript-lab";
import { fmtPrice, type ChartEngine, type EngineLayer, type Marker } from "../engine";
import { autoDrawManager } from "@/lib/xchart-pro/autodraw/host";
import { toActive, toCell } from "../pro/chart-cell";
import { useChartDrawings } from "../pro/use-chart-drawings";
import { useSavedCharts } from "../pro/use-saved-charts";
import { ProductLogo } from "./product-logo";
import { ReadinessBadge, SuiteShell } from "./suite-ui";
import { AlignmentPanel, AnalysisCard, ElementsPanel, Section, SignalPanel, dateOf } from "./workspace-panels";
import { ModulePanel } from "./module-panel";
import { InstrumentBar } from "./instrument-bar";
import { IndexScan } from "./index-scan";
import { indexOfSymbol } from "@/lib/xchart-suite/scan";
import { MODULE_ENGINES, cleanParams } from "@/lib/xchart-suite/engines";
import type { FlowInput } from "@/lib/xchart-suite/engines/envelope";
import { loadRecordedFlow } from "../pro/recorded-flow";
import type { Param } from "@/lib/xchart-suite/engines/envelope";
import { newIndicator } from "@/lib/ta/indicator-settings";
import { CHART_INDICATOR_BY_ID } from "@/lib/ta/chart-catalog";
import { runXScript, XScriptError, type XInput, type XResult } from "@/lib/xscript/xscript";
import { completedCount } from "@/lib/xchart-pro/pattern-markers";
import { rebaseCompare } from "@/lib/xchart-pro/chart-types";
import { newSavedId, type CellIndicator } from "@/lib/xchart-pro/chart-grid";
import { STRATEGIES, STRATEGY_BY_ID } from "@/lib/xchart-pro/strategy/registry";
import { resolveStrategy } from "@/lib/xchart-pro/strategy/spec";
import { runStrategy, type RunResult } from "@/lib/xchart-pro/strategy/engine";
import type { InstanceContext, DrawingInstance } from "@/lib/xchart-pro/instance";
import { FINANCIAL_COLORS } from "@/lib/xchart-pro/tokens";
import { PRO_ROUTE, SUITE_PRODUCTS, SUITE_ROUTE, productById } from "@/lib/xchart-suite/products";
import { LAST_SYMBOL_KEY, RECENT_KEY, displaySymbol, pushRecent, readContext, sanitizeRecent, validSymbol, withContext } from "@/lib/xchart-suite/context";
import { MAX_COMPARE, MIN_BARS, WORKSPACE_BY_ID, alignSeries, exchangeOf, exportPayload, runAnalysis, signalHistory, toCsv } from "@/lib/xchart-suite/workspaces";

const DEFAULT_SYMBOL = "NSEIDX:NIFTY 50";
const EOD_TFS = ["1D", "1W", "1M"];
const COMPARE_COLORS = ["#0891B2", "#D97706", "#9333EA"];

type Saved = { analyses?: string[]; hidden?: string[]; indicators?: CellIndicator[]; strategy?: string; params?: Record<string, number>; compare?: string[]; module?: Record<string, Param>; moduleShown?: boolean };
type Template = Saved & { name: string };
const wsKey = (id: string) => `txp.suite.ws.${id}.v1`;
const tplKey = (id: string) => `txp.suite.tpl.${id}.v1`;
const MAX_TEMPLATES = 10;

function readJson<T>(key: string, fallback: T): T {
  try { const v = JSON.parse(localStorage.getItem(key) ?? "null"); return v ?? fallback; } catch { return fallback; }
}
function download(name: string, type: string, body: string) {
  const url = URL.createObjectURL(new Blob([body], { type }));
  const a = document.createElement("a");
  a.href = url; a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
const indicatorsOf = (ids: readonly string[]): ActiveIndicator[] => ids.flatMap((id) => (CHART_INDICATOR_BY_ID[id] ? [newIndicator(CHART_INDICATOR_BY_ID[id])] : []));

export function Workspace({ productId, access }: { productId: string; access: string }) {
  const p = productById(productId)!;
  const def = WORKSPACE_BY_ID[productId];
  const router = useRouter();
  const params = useSearchParams();
  const url = readContext(params);
  const [fallback, setFallback] = useState<string | null>(null);
  useEffect(() => {
    if (url.symbol) return;
    let s: string | null = null;
    try { s = sanitizeRecent(JSON.parse(localStorage.getItem(RECENT_KEY) ?? "[]"))[0]?.symbol ?? localStorage.getItem(LAST_SYMBOL_KEY); } catch { /* storage unavailable */ }
    Promise.resolve().then(() => setFallback(validSymbol(s) ? s : DEFAULT_SYMBOL));
  }, [url.symbol]);
  const symbol = url.symbol ?? fallback ?? DEFAULT_SYMBOL;
  const tf = url.tf ?? "1D";
  const nav = (next: { symbol?: string; tf?: string }) => router.replace(withContext(p.route, { symbol: next.symbol ?? symbol, tf: next.tf ?? tf }));
  const data = useBars(symbol, tf);
  // The index the instrument bar lists stocks and options for: the charted index, else the last one chosen.
  const [pickedIndex, setPickedIndex] = useState("NIFTY 50");
  const index = indexOfSymbol(symbol) ?? pickedIndex;
  const stockCode = symbol.startsWith("NSE:") ? symbol.slice(4) : null;
  useEffect(() => {
    try { localStorage.setItem(RECENT_KEY, JSON.stringify(pushRecent(sanitizeRecent(JSON.parse(localStorage.getItem(RECENT_KEY) ?? "[]")), symbol, tf, Date.now()))); } catch { /* storage unavailable */ }
  }, [symbol, tf]);

  // ---------------- workspace state (saved per product in this browser)
  const [analyses, setAnalyses] = useState<string[]>([...def.analyses]);
  // Two analyses are drawn at first so the chart stays readable; the others are listed and one click away ("On chart").
  const [hidden, setHidden] = useState<string[]>(() => def.analyses.slice(2));
  // Lower panes resize by dragging their borders, as in XChart PRO; heights are kept per workspace in this browser.
  const [paneSizes, setPaneSizesRaw] = useState<Record<string, number> | undefined>(undefined);
  useEffect(() => {
    const v = readJson<Record<string, unknown> | null>(`txp.suite.panes.${productId}.v1`, null);
    const clean = v && typeof v === "object" ? Object.fromEntries(Object.entries(v).filter(([k, n]) => /^[\w~:-]{1,64}$/.test(k) && typeof n === "number" && Number.isFinite(n) && n > 0 && n < 5000)) as Record<string, number> : {};
    Promise.resolve().then(() => setPaneSizesRaw(Object.keys(clean).length ? clean : undefined));
  }, [productId]);
  const setPaneSizes = (sz: Record<string, number>) => {
    const v = Object.keys(sz).length ? sz : undefined;
    setPaneSizesRaw(v);
    try { if (v) localStorage.setItem(`txp.suite.panes.${productId}.v1`, JSON.stringify(v)); else localStorage.removeItem(`txp.suite.panes.${productId}.v1`); } catch { /* storage unavailable */ }
  };
  const [indicators, setIndicators] = useState<ActiveIndicator[]>(() => indicatorsOf(def.indicators));
  const [strategy, setStrategy] = useState<string>(def.strategies?.[0] ?? "");
  const [stratParams, setStratParams] = useState<Record<string, number>>({});
  const [compare, setCompare] = useState<string[]>([...(def.compare ?? [])].slice(0, MAX_COMPARE - 1));
  const engine = MODULE_ENGINES[productId] ?? null;
  const [modParams, setModParams] = useState<Record<string, Param>>(() => (engine ? { ...engine.defaults } : {}));
  const [modShown, setModShown] = useState(true);
  const [templates, setTemplates] = useState<Template[]>([]);
  const [msg, setMsg] = useState<string | null>(null);
  const [picker, setPicker] = useState(false);
  const [lab, setLab] = useState(false);
  const [applied, setApplied] = useAppliedScripts();
  const apply = useCallback((s: Saved) => {
    if (s.analyses) setAnalyses(s.analyses.filter((x) => def.analyses.includes(x)));
    if (s.hidden) setHidden(s.hidden);
    if (s.indicators) setIndicators(toActive(s.indicators.filter((x) => CHART_INDICATOR_BY_ID[x.id]), `w${Date.now()}`));
    if (s.strategy && STRATEGY_BY_ID[s.strategy]) setStrategy(s.strategy);
    if (s.params) setStratParams(s.params);
    if (s.compare) setCompare(s.compare.filter(validSymbol).slice(0, MAX_COMPARE - 1));
    if (engine && s.module) setModParams(cleanParams(engine, s.module));
    if (typeof s.moduleShown === "boolean") setModShown(s.moduleShown);
  }, [def.analyses, engine]);
  useEffect(() => {
    const s = readJson<Saved | null>(wsKey(productId), null);
    const t = readJson<Template[]>(tplKey(productId), []);
    Promise.resolve().then(() => { if (s) apply(s); setTemplates(Array.isArray(t) ? t.slice(0, MAX_TEMPLATES) : []); });
  }, [productId, apply]);
  const current = (): Saved => ({ analyses, hidden, indicators: toCell(indicators), strategy, params: stratParams, compare, ...(engine ? { module: modParams, moduleShown: modShown } : {}) });
  const note = (s: string) => { setMsg(s); setTimeout(() => setMsg(null), 4000); };
  const saveWorkspace = () => { try { localStorage.setItem(wsKey(productId), JSON.stringify(current())); note("Workspace saved in this browser"); } catch { note("Could not save in this browser"); } };
  const saveTemplate = () => {
    const name = window.prompt("Template name")?.trim().slice(0, 40);
    if (!name) return;
    const next = [{ ...current(), name }, ...templates.filter((t) => t.name !== name)].slice(0, MAX_TEMPLATES);
    try { localStorage.setItem(tplKey(productId), JSON.stringify(next)); setTemplates(next); note(`Template "${name}" saved`); } catch { note("Could not save in this browser"); }
  };
  const removeTemplate = (name: string) => { const next = templates.filter((t) => t.name !== name); localStorage.setItem(tplKey(productId), JSON.stringify(next)); setTemplates(next); };
  const savedCharts = useSavedCharts();
  const [layoutId, setLayoutId] = useState<string | null>(null);
  const saveLayout = async () => {
    const name = `${p.name} · ${displaySymbol(symbol)} ${tf}`;
    const id = newSavedId();
    const r = await savedCharts.save({ id, name, setup: { v: 1, grid: "1", cells: [{ symbol, tf, style: "candles", indicators: toCell(indicators) }] } });
    if (r.ok) { setLayoutId(id); note(`Saved as chart layout "${name}"`); } else note(r.error ?? "Could not save the layout");
  };

  // ---------------- calculations on completed bars
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000));
  useEffect(() => { Promise.resolve().then(() => setNow(Math.floor(Date.now() / 1000))); }, [data.bars]);
  const ready = data.status === "ready" && data.bars.length > 0 && data.key === `${symbol}|${tf}`;
  const noData = data.key === `${symbol}|${tf}` && (data.status === "error" || (data.status === "ready" && data.bars.length === 0));
  const completed = useMemo(() => (ready ? completedCount(data.bars.map((b) => b.t), tf, now) : 0), [ready, data.bars, tf, now]);
  const short = ready && completed < MIN_BARS;
  const results = useMemo(() => (ready ? analyses.map((id) => runAnalysis(id, data.bars, completed)) : []), [ready, analyses, data.bars, completed]);
  // XFlow: the owner's recorded broker feed for this instrument and day (intraday charts only; 404 for anyone else).
  const [flow, setFlow] = useState<FlowInput | null>(null);
  useEffect(() => {
    if (productId !== "xflow" || EOD_TFS.includes(tf)) { Promise.resolve().then(() => setFlow(null)); return; }
    let live = true;
    loadRecordedFlow(symbol, "").then((r) => { if (live) setFlow(r && r.minutes.length ? { minutes: r.minutes, provider: r.provider, source: r.source, note: r.note } : r ? { minutes: [], provider: r.provider, source: r.source, note: r.note ?? "the recorder has no minutes for this instrument today" } : null); });
    return () => { live = false; };
  }, [productId, symbol, tf]);
  const history = useMemo(() => (ready && def.signals.length ? signalHistory(def.signals, data.bars, completed) : null), [ready, def.signals, data.bars, completed]);
  const spec = STRATEGY_BY_ID[strategy];
  const backtest = useMemo<RunResult | { status: "invalid"; errors: string[] } | null>(() => {
    if (!def.panels.includes("strategy") || !ready || !spec || completed < MIN_BARS) return null;
    const r = resolveStrategy(spec, stratParams);
    if (!r.ok) return { status: "invalid", errors: r.errors };
    const use = data.bars.slice(0, completed);
    return runStrategy(r.value, { time: use.map((b) => b.t), open: use.map((b) => b.o), high: use.map((b) => b.h), low: use.map((b) => b.l), close: use.map((b) => b.c), volume: use.map((b) => b.v ?? 0) }, { intraday: !EOD_TFS.includes(tf) });
  }, [def.panels, ready, spec, stratParams, data.bars, completed, tf]);
  const markers = useMemo<Marker[]>(() => {
    if (!backtest || backtest.status !== "ok") return [];
    return backtest.trades.slice(-100).flatMap((t) => [
      { index: t.entryIndex, text: t.side === "long" ? "L" : "S", color: t.side === "long" ? FINANCIAL_COLORS.bullish : FINANCIAL_COLORS.bearish, position: t.side === "long" ? "below" as const : "above" as const },
      { index: t.exitIndex, text: `X ${t.netPct >= 0 ? "+" : ""}${t.netPct.toFixed(1)}%`, color: FINANCIAL_COLORS.neutral, position: t.side === "long" ? "above" as const : "below" as const },
    ]);
  }, [backtest]);
  const { scripts, scriptStatus } = useMemo(() => {
    const scripts: XResult[] = [];
    const scriptStatus: Record<string, { error?: string; inputs?: XInput[]; ms?: number; title?: string }> = {};
    if (!ready) return { scripts, scriptStatus };
    for (const s of applied) {
      try { const r = runXScript(s.code, data.bars, s.inputs); scripts.push(r); scriptStatus[s.uid] = { inputs: r.inputs, ms: r.ms, title: r.title }; }
      catch (e) { scriptStatus[s.uid] = { error: e instanceof XScriptError ? e.message : `Script failed: ${(e as Error).message}` }; }
    }
    return { scripts, scriptStatus };
  }, [applied, ready, data.bars]);

  // ---------------- comparison (fixed number of hooks)
  // The main instrument is never compared with itself.
  const cmp = useMemo(() => compare.filter((s, i) => s !== symbol && compare.indexOf(s) === i), [compare, symbol]);
  const c1 = useBars(cmp[0] ?? DEFAULT_SYMBOL, "1D");
  const c2 = useBars(cmp[1] ?? DEFAULT_SYMBOL, "1D");
  const c3 = useBars(cmp[2] ?? DEFAULT_SYMBOL, "1D");
  const compareOn = def.panels.includes("compare");
  const others = useMemo(() => [c1, c2, c3].slice(0, cmp.length), [c1, c2, c3, cmp.length]);
  const alignment = useMemo(() => {
    if (!compareOn || !ready || tf !== "1D" || others.some((o) => o.status === "loading")) return null;
    return alignSeries([{ symbol, bars: data.bars.slice(0, completed) }, ...others.map((o, i) => ({ symbol: cmp[i], bars: o.status === "ready" ? o.bars : [] }))]);
  }, [compareOn, ready, tf, others, symbol, data.bars, completed, cmp]);
  // Compared instruments for the module engines (XMatrix, XRotation): completed daily bars only, so a forming bar of a
  // compared series never makes the main one look stale.
  const engineCompare = useMemo(() => {
    if (!compareOn) return undefined;
    return others.flatMap((o, i) => (o.status === "ready" ? [{ symbol: cmp[i], source: o.source || "chart data", bars: o.bars.slice(0, completedCount(o.bars.map((b) => b.t), "1D", now)) }] : []));
  }, [compareOn, others, cmp, now]);
  // The product's own module engine (XA.06), on completed bars only.
  const moduleOut = useMemo(() => {
    if (!engine || !ready) return null;
    return engine.run({ instrument: symbol, exchange: exchangeOf(symbol).exchange, timeframe: tf, source: data.source || "chart data", bars: data.bars.slice(0, completed), compare: engineCompare, flow: productId === "xflow" ? flow : undefined }, cleanParams(engine, modParams));
  }, [engine, ready, symbol, tf, data.source, data.bars, completed, modParams, engineCompare, flow, productId]);
  const compareSeries = useMemo<CompareSeries[] | undefined>(() => {
    if (!compareOn || !ready) return undefined;
    const out = others.flatMap((o, i) => { if (o.status !== "ready") return []; const r = rebaseCompare(data.bars, o.bars); return r.matched ? [{ label: displaySymbol(cmp[i]), color: COMPARE_COLORS[i], values: r.values }] : []; });
    return out.length ? out : undefined;
  }, [compareOn, ready, others, data.bars, cmp]);

  // ---------------- chart and drawings (SDK drawing engine)
  const engineRef = useRef<ChartEngine | null>(null);
  const [drawings, setDrawings] = useState<DrawingInstance[]>([]);
  const ctx = useMemo<InstanceContext>(() => ({ owner: "local", instrument: { exchange: symbol.split(":")[0], symbol: symbol.split(":").slice(1).join(":") || symbol }, chartId: `suite-${productId}` }), [symbol, productId]);
  // Analysis drawings render on a view-only layer (as Auto Draw does in XChart PRO), never in the user's drawing list:
  // writing them into the list re-triggered the list update on every render and froze the chart.
  const shownSpecs = useMemo(() => [
    ...(moduleOut && modShown ? moduleOut.drawings : []),
    ...results.filter((r) => r.status === "ok" && !hidden.includes(r.id)).flatMap((r) => r.drawings),
  ], [results, hidden, moduleOut, modShown]);
  const analysisLayer = useMemo<EngineLayer | null>(() => {
    if (!ready || !shownSpecs.length || completed < 1) return null;
    const specs = shownSpecs.map((d, k) => ({ ...d, id: `ws-${productId}-${k}`, locked: true }));
    const { manager } = autoDrawManager(data.bars, completed - 1, specs, fmtPrice, (t) => new Date(t * 1000).toISOString().slice(0, 16).replace("T", " "));
    const inner = manager.layer("main");
    return { pane: "main", z: "above", draw: (api) => inner.draw(api) };
  }, [ready, shownSpecs, completed, data.bars, productId]);
  const extraLayers = useMemo(() => (analysisLayer ? [analysisLayer] : undefined), [analysisLayer]);
  useChartDrawings({ engineRef, mounted: ready, bars: data.bars, timeframe: tf, drawings, onDrawings: setDrawings, ctx, extraLayers, paneKey: indicators.map((i) => i.uid + (i.placement ?? "")).join(",") + `|${scripts.length}` });

  const ex = exchangeOf(symbol);
  const lastCompleted = completed ? data.bars[completed - 1]?.t : null;
  const doExport = (kind: "json" | "csv") => {
    const meta = { product: p.name, instrument: symbol, exchange: ex.exchange, timeframe: tf, source: data.source, lastBarTime: lastCompleted ?? null, completedBars: completed, generatedAt: new Date().toISOString() };
    const extra: Record<string, unknown> = {};
    if (backtest && backtest.status === "ok") extra.backtest = { strategy: backtest.name, params: backtest.params, stats: { ...backtest.stats, equity: undefined }, assumptions: backtest.assumptions, note: "Historical simulation, not a forecast" };
    if (alignment) extra.alignment = alignment;
    if (moduleOut) extra.module = { ...moduleOut, drawings: undefined };
    const base = `${p.id}-${displaySymbol(symbol).replace(/[^A-Za-z0-9]+/g, "_")}-${tf}`;
    if (kind === "json") download(`${base}.json`, "application/json", JSON.stringify(exportPayload(meta, results, history, extra), null, 2));
    else download(`${base}.csv`, "text/csv", toCsv(results));
  };
  const proHref = withContext(PRO_ROUTE, { symbol, tf });
  const tfs = data.tfs.length ? data.tfs : EOD_TFS;

  return (
    <SuiteShell>
      <div style={{ ["--ws-accent" as string]: p.colour }} className="space-y-4">
        <nav aria-label="Breadcrumb" className="text-xs text-muted">
          <Link href={withContext(SUITE_ROUTE, { symbol, tf })} className="hover:underline">XChart Suite</Link> <span aria-hidden>/</span> <span className="text-soft">{p.name}</span>
        </nav>

        <header className="flex flex-wrap items-start gap-3 rounded-xl border border-line bg-panel p-4" style={{ borderTop: `3px solid ${p.colour}` }}>
          <ProductLogo name={p.name} size={44} />
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-xl font-semibold tracking-tight">{p.name}</h1>
              <ReadinessBadge p={p} />
            </div>
            <p className="mt-0.5 text-sm text-soft">{p.tagline}</p>
            <p className="mt-1 text-[11px] text-muted">Access: {access}</p>
          </div>
          <div className="flex flex-wrap gap-2 text-sm">
            <button onClick={saveWorkspace} className="rounded-lg border border-line px-3 py-1.5 hover:bg-white/5">Save workspace</button>
            <button onClick={saveTemplate} className="rounded-lg border border-line px-3 py-1.5 hover:bg-white/5">Save as template</button>
            <Link href={proHref} className="rounded-lg px-3 py-1.5 font-semibold text-white hover:opacity-90" style={{ background: p.colour }}>Open in XChart PRO</Link>
          </div>
        </header>
        {msg && <p role="status" className="text-xs text-soft">{msg}</p>}

        <div className="flex flex-wrap items-center gap-2 rounded-xl border border-line bg-panel p-2 text-xs">
          <InstrumentBar symbol={symbol} index={index} onIndex={setPickedIndex} onPick={(s) => nav({ symbol: s })} />
          <SymbolSearch symbol={symbol} name={data.name} buttonId={`ws-symbol-${productId}`} onPick={(s) => nav({ symbol: s, tf: s.startsWith("DELTA:") ? "1h" : tf })} />
          <span className="rounded-md border border-line px-2 py-1 text-muted" title="Exchange and asset class of this instrument">{ex.exchange} · {ex.assetClass}</span>
          <label className="flex items-center gap-1 text-muted">Timeframe
            <select aria-label="Timeframe" value={tf} onChange={(e) => nav({ tf: e.target.value })} className="h-7 rounded-md border border-line bg-ink px-1.5 text-soft">
              {!tfs.includes(tf) && <option value={tf}>{tf} (not available)</option>}
              {tfs.map((t) => <option key={t} value={t}>{t}</option>)}
            </select>
          </label>
          <button onClick={() => setPicker(true)} className="h-7 rounded-md border border-line px-2 text-soft hover:bg-white/5"><span className="font-serif italic">ƒx</span> Indicators {indicators.length ? <span className="text-muted">{indicators.length}</span> : null}</button>
          {def.panels.includes("xscript") && <button onClick={() => setLab(true)} className="h-7 rounded-md border border-line px-2 text-soft hover:bg-white/5">XScript Lab {applied.length ? <span className="text-muted">{applied.length}</span> : null}</button>}
          <span className="ml-auto text-muted" data-testid="ws-source">
            {ready ? <>Source: <span className="text-soft">{data.source || "—"}</span>{data.delayed ? ` (${data.delayed})` : ""} · last completed bar <span className="font-mono text-soft">{dateOf(lastCompleted)}</span> · {completed} bars{data.bars.length > completed ? ` · ${data.bars.length - completed} forming bar excluded` : ""}</> : noData ? "No data for this instrument and timeframe" : "Loading…"}
          </span>
        </div>

        <div className="relative h-[420px] overflow-hidden rounded-xl border border-line bg-panel sm:h-[480px]">
          {data.status === "ready" && data.bars.length > 0 ? (
            <PriceChart className="h-full" bars={data.bars} style="candles" indicators={indicators} onIndicatorsChange={setIndicators} scripts={scripts} extraMarkers={markers} tf={tf} intraday={!EOD_TFS.includes(tf)} engineRef={engineRef} compare={compareSeries} paneSizes={paneSizes} onPaneResize={setPaneSizes} />
          ) : (
            <div role="status" className="grid h-full place-items-center px-4 text-center text-sm text-muted">{data.status === "error" ? `${data.error ?? "Could not load chart data."} Pick another instrument or timeframe.` : data.status === "ready" ? "No price history for this instrument yet." : "Loading chart…"}</div>
          )}
        </div>

        {short && (
          <div role="status" className="rounded-xl border p-3 text-sm" style={{ borderColor: FINANCIAL_COLORS.warning }}>
            <p className="font-medium">Not enough history</p>
            <p className="text-soft">This chart has {completed} completed bars. The calculations here need at least {MIN_BARS}. Try a shorter timeframe or another instrument.</p>
          </div>
        )}

        <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_340px]">
          <div className="min-w-0 space-y-4">
            {engine && (
              <Section id="ws-module-title" title={`${p.name} engine`} right={<span className="text-[11px] text-muted">Calculated at the last completed bar</span>}>
                {moduleOut ? <ModulePanel out={moduleOut} engine={engine} params={modParams} onParams={(x) => setModParams(cleanParams(engine, x))} shown={modShown} onShown={setModShown} accent={p.colour} />
                  : <p role="status" className="text-xs text-muted">{noData ? "No price history, so nothing is calculated. Pick another instrument or timeframe." : "Waiting for chart data…"}</p>}
              </Section>
            )}
            {engine ? (
              <Section id="ws-scan-title" title={`${p.name} on a whole index`} right={<span className="text-[11px] text-muted">Each instrument on its own completed bars</span>}>
                <IndexScan engine={engine} params={modParams} index={index} stock={stockCode} tf={tf} product={p.name} onOpen={(s) => nav({ symbol: s })} />
              </Section>
            ) : (
              <Section id="ws-scan-title" title={`${p.name} on a whole index`}>
                <p className="text-xs text-muted" data-testid="ws-scan-unavailable">{p.name}&apos;s own engine is not built yet, so there is nothing to run across an index. {p.readiness.summary}</p>
              </Section>
            )}

            {def.panels.includes("analyses") && (
              <Section id="ws-results" title="Results" right={<span className="text-[11px] text-muted">Calculated at the last completed bar</span>}>
                {ready ? (
                  <div className="grid gap-3 md:grid-cols-2">
                    {results.map((a) => <AnalysisCard key={a.id} a={a} accent={p.colour} shown={!hidden.includes(a.id)} onToggle={() => setHidden((h) => (h.includes(a.id) ? h.filter((x) => x !== a.id) : [...h, a.id]))} />)}
                    {!results.length && <p className="text-xs text-muted">No tools selected. Choose them under Tools.</p>}
                  </div>
                ) : <p role="status" className="text-xs text-muted">{noData ? "No price history, so nothing is calculated. Pick another instrument or timeframe." : "Waiting for chart data…"}</p>}
              </Section>
            )}

            {def.panels.includes("strategy") && (
              <Section id="ws-backtest" title="Backtest" right={<span className="text-[11px] text-muted">Historical simulation on completed bars, not a forecast</span>}>
                <div className="flex flex-wrap items-end gap-2 text-xs">
                  <label className="flex flex-col gap-1 text-muted">Strategy
                    <select value={strategy} onChange={(e) => { setStrategy(e.target.value); setStratParams({}); }} className="h-8 max-w-[260px] rounded-md border border-line bg-ink px-2 text-soft">
                      <optgroup label="Suggested">{(def.strategies ?? []).map((id) => <option key={id} value={id}>{STRATEGY_BY_ID[id]?.name ?? id}</option>)}</optgroup>
                      <optgroup label="All strategies">{STRATEGIES.filter((s) => !def.strategies?.includes(s.id)).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</optgroup>
                    </select>
                  </label>
                  {spec?.params.map((pd) => (
                    <label key={pd.key} className="flex flex-col gap-1 text-muted">{pd.label}
                      <input type="number" min={pd.min} max={pd.max} step={pd.integer ? 1 : "any"} value={stratParams[pd.key] ?? pd.default} onChange={(e) => setStratParams((s) => ({ ...s, [pd.key]: Number(e.target.value) }))} className="h-8 w-24 rounded-md border border-line bg-ink px-2 font-mono text-soft" />
                    </label>
                  ))}
                </div>
                {spec && <p className="mt-2 text-xs text-soft">{spec.description}</p>}
                <BacktestResult r={backtest} />
              </Section>
            )}

            {def.panels.includes("compare") && (
              <Section id="ws-compare" title="Comparison">
                <div className="mb-3 flex flex-wrap items-center gap-2 text-xs">
                  <span className="text-muted">Compared with:</span>
                  {compare.map((s, i) => s === symbol ? null : (
                    <span key={i} className="inline-flex items-center gap-1 rounded-md border border-line pl-1" style={{ borderLeft: `3px solid ${COMPARE_COLORS[i]}` }}>
                      <SymbolSearch symbol={s} name={displaySymbol(s)} buttonId={`ws-compare-${i}`} onPick={(x) => setCompare((c) => c.map((y, j) => (j === i ? x : y)))} />
                    </span>
                  ))}
                </div>
                {compare.includes(symbol) && <p className="mb-2 text-[11px] text-muted">{displaySymbol(symbol)} is the main instrument, so it is not compared with itself.</p>}
                {tf !== "1D" ? <p className="text-xs text-muted">The comparison uses daily bars. Switch the timeframe to 1D to align the instruments.</p> : alignment ? <AlignmentPanel r={alignment} /> : <p className="text-xs text-muted">Loading the compared instruments…</p>}
              </Section>
            )}

            {history && (
              <Section id="ws-history" title="Signal history">
                <SignalPanel h={history} />
              </Section>
            )}
          </div>

          <aside className="min-w-0 space-y-4">
            {def.analyses.length > 0 && (
              <Section id="ws-tools" title="Tools">
                <ul className="space-y-1 text-xs">
                  {def.analyses.map((id) => {
                    const r = results.find((x) => x.id === id);
                    return (
                      <li key={id}>
                        <label className="flex items-center gap-2">
                          <input type="checkbox" checked={analyses.includes(id)} onChange={() => setAnalyses((a) => (a.includes(id) ? a.filter((x) => x !== id) : def.analyses.filter((x) => x === id || a.includes(x))))} />
                          <span className="text-soft">{r?.name ?? id}</span>
                        </label>
                      </li>
                    );
                  })}
                </ul>
                <p className="mt-2 text-[11px] text-muted">Automatic tools use their documented default settings. Drawings appear on the chart; turn each one off with “On chart”.</p>
              </Section>
            )}

            <Section id="ws-actions" title="Alerts, backtests and export">
              <ul className="space-y-1.5 text-xs">
                {!def.panels.includes("strategy") && <li><Link href={proHref} className="text-accent hover:underline">Backtest a strategy on this chart in XChart PRO →</Link></li>}
                <li><Link href={proHref} className="text-accent hover:underline">Create price, drawing or signal alerts in XChart PRO →</Link></li>
                <li className="flex flex-wrap gap-2 pt-1">
                  <button disabled={!ready} onClick={() => doExport("json")} className="rounded-md border border-line px-2 py-1 hover:bg-white/5 disabled:opacity-50">Export results (JSON)</button>
                  {results.length > 0 && <button disabled={!ready} onClick={() => doExport("csv")} className="rounded-md border border-line px-2 py-1 hover:bg-white/5 disabled:opacity-50">Export results (CSV)</button>}
                </li>
                <li className="text-[11px] text-muted">Exports contain calculated results and their sources only, not raw prices.</li>
                <li className="pt-1"><button onClick={saveLayout} className="rounded-md border border-line px-2 py-1 hover:bg-white/5">Save chart as a layout</button>{layoutId && <Link href={`${PRO_ROUTE}?saved=${encodeURIComponent(layoutId)}`} className="ml-2 text-accent hover:underline">Open it</Link>}</li>
              </ul>
            </Section>

            <Section id="ws-templates" title="Templates">
              {templates.length ? (
                <ul className="space-y-1 text-xs">
                  {templates.map((t) => (
                    <li key={t.name} className="flex items-center justify-between gap-2">
                      <button onClick={() => { apply(t); note(`Applied "${t.name}"`); }} className="truncate text-left text-accent hover:underline">{t.name}</button>
                      <button onClick={() => removeTemplate(t.name)} aria-label={`Delete template ${t.name}`} className="text-muted hover:text-down">✕</button>
                    </li>
                  ))}
                </ul>
              ) : <p className="text-xs text-muted">Save the tools, indicators and settings of this workspace as a template to reuse them.</p>}
            </Section>

            {def.planned.length > 0 && (
              <Section id="ws-planned" title={engine ? "Still to come" : "Arrives with the module"}>
                <ul className="list-disc space-y-1 pl-4 text-xs text-soft">{def.planned.map((x) => <li key={x}>{x}</li>)}</ul>
              </Section>
            )}

            <Section id="ws-switch" title="Other workspaces">
              <ul className="flex flex-wrap gap-1.5">
                {SUITE_PRODUCTS.filter((x) => x.id !== p.id).map((x) => (
                  <li key={x.id}><Link href={withContext(x.route, { symbol, tf })} className="inline-flex items-center gap-1 rounded-md border border-line px-1.5 py-1 text-xs hover:bg-white/5"><ProductLogo name={x.name} size={14} decorative />{x.name}</Link></li>
                ))}
              </ul>
              <p className="mt-2 text-[11px] text-muted">The instrument and timeframe go with you.</p>
            </Section>
          </aside>
        </div>

        <details className="group rounded-xl border border-line bg-panel p-4" data-testid="ws-elements">
          <summary className="cursor-pointer list-none text-sm font-semibold marker:hidden">
            <span className="mr-1 inline-block transition-transform group-open:rotate-90" aria-hidden>▸</span>What this workspace covers
          </summary>
          <div className="mt-3"><ElementsPanel def={def} /></div>
        </details>
      </div>

      {picker && (
        <IndicatorPicker active={indicators} onRemove={(uid) => setIndicators((l) => l.filter((x) => x.uid !== uid))} onClose={() => setPicker(false)} onAdd={(d) => setIndicators((l) => [...l, newIndicator(d)].slice(0, 30))} />
      )}
      {lab && (
        <XScriptLab applied={applied} status={scriptStatus} onApply={(s) => setApplied((a) => [...a.filter((x) => x.uid !== s.uid), s])} onRemove={(uid) => setApplied((a) => a.filter((x) => x.uid !== uid))} onInputs={(uid, inputs) => setApplied((a) => a.map((x) => (x.uid === uid ? { ...x, inputs } : x)))} onReplace={(fn) => setApplied(fn)} onClose={() => setLab(false)} />
      )}
    </SuiteShell>
  );
}

function BacktestResult({ r }: { r: RunResult | { status: "invalid"; errors: string[] } | null }) {
  if (!r) return <p className="mt-3 text-xs text-muted">Needs at least {MIN_BARS} completed bars of price history.</p>;
  if (r.status === "invalid") return <p role="status" className="mt-3 text-xs text-down">{r.errors.join("; ")}</p>;
  if (r.status === "unavailable") return <p role="status" className="mt-3 text-xs text-muted">Not available: {r.reason}{r.missing.length ? ` (needs ${r.missing.join(", ")})` : ""}</p>;
  const s = r.stats;
  const cell = (k: string, v: string | number | null) => <div key={k}><dt className="text-muted">{k}</dt><dd className="font-mono text-soft">{v === null ? "—" : v}</dd></div>;
  return (
    <div className="mt-3 space-y-3 text-xs">
      <dl className="grid grid-cols-2 gap-x-3 gap-y-1 sm:grid-cols-4">
        {cell("Trades", s.trades)}
        {cell("Win rate", s.winRatePct === null ? null : `${s.winRatePct}%${s.winRateCi ? ` (${s.winRateCi.map((x: number) => Math.round(x)).join("–")}%)` : ""}`)}
        {cell("Total return", s.trades ? `${(s as { totalReturnPct: number }).totalReturnPct}%` : null)}
        {cell("Max drawdown", s.trades ? `${(s as { maxDrawdownPct: number }).maxDrawdownPct}%` : null)}
        {cell("Profit factor", s.profitFactor)}
        {cell("Average trade", s.avgNetPct === null ? null : `${s.avgNetPct}%`)}
        {cell("Exposure", s.trades ? `${(s as { exposurePct: number | null }).exposurePct ?? "—"}%` : null)}
        {cell("Buy and hold", s.buyHoldPct === null ? null : `${s.buyHoldPct}%`)}
      </dl>
      <p className="text-[11px] text-muted">Costs {r.costPct}% per side, slippage {r.slippagePct}%. {r.assumptions.join(" ")} The win-rate range is a 95% Wilson interval. Past results do not predict future results.</p>
      {r.trades.length > 0 && (
        <div className="max-h-64 overflow-auto">
          <table className="w-full text-left">
            <thead className="sticky top-0 bg-panel text-muted"><tr><th className="py-1 pr-2 font-medium">Side</th><th className="py-1 pr-2 font-medium">Entry</th><th className="py-1 pr-2 font-medium">Exit</th><th className="py-1 pr-2 font-medium">Reason</th><th className="py-1 text-right font-medium">Net</th></tr></thead>
            <tbody>
              {r.trades.slice(-30).reverse().map((t) => (
                <tr key={`${t.entryTime}-${t.exitTime}`} className="border-t border-line">
                  <td className="py-1 pr-2">{t.side}</td>
                  <td className="py-1 pr-2 font-mono">{dateOf(t.entryTime)}</td>
                  <td className="py-1 pr-2 font-mono">{dateOf(t.exitTime)}</td>
                  <td className="py-1 pr-2">{t.exitReason}</td>
                  <td className="py-1 text-right font-mono" style={{ color: t.netPct >= 0 ? FINANCIAL_COLORS.bullish : FINANCIAL_COLORS.bearish }}>{t.netPct >= 0 ? "+" : ""}{t.netPct.toFixed(2)}%</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
