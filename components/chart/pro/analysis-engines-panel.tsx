"use client";

// ANALYSIS ENGINES in XChart PRO (XA.05): switch the eleven XChart Suite engines on the chart, several at once.
// Presentation and store edits only; what each engine runs comes from lib/xchart-suite/analysis-engines.ts.
import Link from "next/link";
import { useState } from "react";
import { ProductLogo } from "../suite/product-logo";
import { AUTO_TOOL_BY_ID } from "@/lib/xchart-pro/auto-tools";
import { CHART_INDICATOR_BY_ID } from "@/lib/ta/chart-catalog";
import { SIGNAL_RULES } from "@/lib/xchart-pro/signals/registry";
import { ENGINE_CONTROLS, MAX_ENGINE_PANES, applyTemplate, enableBlock, panesInUse, saveTemplate, setEngine, stateOf, type EngineControl, type EngineStore } from "@/lib/xchart-suite/analysis-engines";
import { MIN_BARS } from "@/lib/xchart-suite/workspaces";
import { withContext } from "@/lib/xchart-suite/context";
import type { EnginesRun } from "./use-analysis-engines";

const ruleName = (id: string) => SIGNAL_RULES.find((r) => r.id === id)?.name ?? id;
const fmtTime = (t: number | null) => (t ? new Date(t * 1000).toISOString().slice(0, 16).replace("T", " ") : "—");

export type EngineActions = {
  alerts(id: string): void;
  backtest(id: string): void;
  /** XScript Lab or Compare, for engines that use an existing tool. */
  openTool(id: string, on: boolean): void;
};

export function AnalysisEnginesPanel({ store, onStore, run, symbol, tf, chartBlock, compareFree, locks, actions, onClose }: {
  store: EngineStore; onStore(s: EngineStore): void; run: EnginesRun; symbol: string; tf: string;
  /** Engines the user's plan does not include, with the reason (decided on the server). */
  locks: Readonly<Record<string, string>>;
  /** Why engine drawings cannot show on this chart type, or null. */
  chartBlock: string | null;
  compareFree: number;
  actions: EngineActions; onClose(): void;
}) {
  const [open, setOpen] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const on = ENGINE_CONTROLS.filter((c) => stateOf(store, c.id).on);
  const toggle = (c: EngineControl) => {
    const s = stateOf(store, c.id);
    if (!s.on && locks[c.id]) { setMsg(`${c.name}: ${locks[c.id]}`); return; }
    if (!s.on) {
      const why = enableBlock(store, c.id, compareFree);
      if (why) { setMsg(why); return; }
    }
    setMsg(null);
    onStore(setEngine(store, c.id, { on: !s.on }));
    if (c.opens) actions.openTool(c.id, !s.on);
  };
  const tpl = () => {
    const name = window.prompt("Template name (saves the engines that are on, with their settings)")?.trim();
    if (!name) return;
    if (!on.length) { setMsg("Switch on at least one engine to save a template."); return; }
    onStore(saveTemplate(store, name));
    setMsg(`Template "${name}" saved`);
  };
  return (
    <aside role="dialog" aria-label="Analysis Engines" className="fixed bottom-2 right-2 top-16 z-40 flex w-[min(460px,calc(100vw-16px))] flex-col overflow-hidden rounded-xl border border-line bg-panel text-sm shadow-2xl">
      <div className="flex items-start justify-between gap-2 border-b border-line px-3 py-2">
        <div>
          <h2 className="font-semibold">Analysis Engines</h2>
          <p className="text-[11px] leading-snug text-muted">
            The eleven XChart Suite engines on this chart. Switch on several together; each runs at the last completed bar ({fmtTime(run.asOfTime)}) with the same drawing and indicator engines as the rest of XChart. Engine output never changes the price scale. Historical analysis, not advice; AI and recommendation overlays stay separate (XIntelligence menu).
          </p>
        </div>
        <button onClick={onClose} aria-label="Close Analysis Engines" className="text-muted hover:text-white">✕</button>
      </div>
      {chartBlock && <p role="status" className="border-b border-line bg-amber-500/10 px-3 py-2 text-[11px] text-amber-600 dark:text-amber-400">{chartBlock}</p>}
      {run.completed > 0 && run.completed < MIN_BARS && <p role="status" className="border-b border-line px-3 py-2 text-[11px] text-muted">This chart has {run.completed} completed bars; engine tools need at least {MIN_BARS}. Indicators still show.</p>}
      {msg && <p role="status" className="border-b border-line px-3 py-2 text-[11px] text-soft">{msg}</p>}
      <div className="flex items-center justify-between gap-2 border-b border-line px-3 py-1.5 text-[11px] text-muted">
        <span>{on.length} on · lower panes {panesInUse(store)}/{MAX_ENGINE_PANES} · {run.drawings} drawings</span>
        <span className="flex gap-2">
          <button onClick={tpl} className="text-accent hover:underline">Save as template</button>
          {on.length > 0 && <button onClick={() => { let s = store; for (const c of on) s = setEngine(s, c.id, { on: false }); onStore(s); for (const c of on) if (c.opens) actions.openTool(c.id, false); }} className="text-accent hover:underline">All off</button>}
        </span>
      </div>
      <ul className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
        {ENGINE_CONTROLS.map((c) => {
          const s = stateOf(store, c.id);
          const lock = locks[c.id];
          const res = run.results[c.id] ?? [];
          const expanded = open === c.id;
          return (
            <li key={c.id} data-testid={`engine-${c.id}`} className="border-b border-line px-3 py-2" style={{ borderLeft: `3px solid ${s.on ? s.colour : "transparent"}` }}>
              <div className="flex items-center gap-2">
                <ProductLogo name={c.name} size={18} decorative />
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">{c.name}</span>
                  <span className={`block truncate text-[10px] ${lock ? "text-amber-600 dark:text-amber-400" : "text-muted"}`} title={lock ?? c.tagline}>{lock ? `Not in your plan — ${lock}` : c.tagline}</span>
                </span>
                <input type="color" value={s.colour} onChange={(e) => onStore(setEngine(store, c.id, { colour: e.target.value }))} aria-label={`${c.name} colour`} className="h-5 w-6 cursor-pointer rounded border border-line bg-transparent p-0" />
                <button onClick={() => setInfo(info === c.id ? null : c.id)} aria-label={`About ${c.name}`} aria-expanded={info === c.id} className="px-0.5 text-muted hover:text-white">ⓘ</button>
                <button onClick={() => setOpen(expanded ? null : c.id)} aria-label={`${c.name} settings`} aria-expanded={expanded} className="px-0.5 text-muted hover:text-white">⚙</button>
                <button role="switch" aria-checked={s.on} aria-label={`${c.name} on the chart`} aria-disabled={lock ? true : undefined} title={lock} onClick={() => toggle(c)}
                  className={`relative h-5 w-9 shrink-0 rounded-full transition-colors ${s.on ? "" : "bg-line"} ${lock ? "opacity-50" : ""}`} style={s.on ? { background: s.colour } : undefined}>
                  <span className={`absolute top-0.5 h-4 w-4 rounded-full bg-white shadow transition-all ${s.on ? "left-[18px]" : "left-0.5"}`} />
                </button>
              </div>

              {info === c.id && (
                <div className="mt-2 space-y-1 rounded-md border border-line p-2 text-[11px] text-soft">
                  <p>{c.tagline}.</p>
                  {c.tools.length > 0 && <p><span className="text-muted">Tools: </span>{c.tools.map((t) => AUTO_TOOL_BY_ID[t]?.name ?? t).join(", ")}.</p>}
                  {c.overlayIndicators.length + c.paneIndicators.length > 0 && <p><span className="text-muted">Indicators: </span>{[...c.overlayIndicators, ...c.paneIndicators].map((i) => CHART_INDICATOR_BY_ID[i]?.name ?? i).join(", ")}.</p>}
                  {c.alertRules.length > 0 && <p><span className="text-muted">Signal rules for alerts: </span>{c.alertRules.map(ruleName).join(", ")}.</p>}
                  {c.opens === "xscript-lab" && <p>Runs your XScript scripts on this chart through XScript Lab (sandboxed: no system, file or network access).</p>}
                  {c.opens === "strategy" && <p>Runs the XChart strategy engine on this chart: entries and exits are drawn on completed bars. Choose the strategy and see the report in the strategy tester (Backtest…). Historical simulation, not a recommendation.</p>}
                  {c.opens === "compare" && <p>Adds its compared instruments to this chart through Compare, rebased to the main instrument. Cross-instrument tables are in the workspace.</p>}
                  <p className="text-muted">Every result is calculated on completed bars only. The method, version and invalidation rule of each tool are in the dedicated workspace.</p>
                </div>
              )}

              {s.on && res.length > 0 && (
                <ul className="mt-1.5 space-y-0.5 text-[11px]">
                  {res.map((r) => (
                    <li key={r.id} className="flex gap-1.5">
                      <span className="shrink-0 text-muted">{r.name}:</span>
                      <span className="min-w-0 truncate font-mono text-soft" title={r.status === "ok" ? r.rows.map((row) => row.map((v) => `${v.key} ${v.value}`).join(", ")).join(" · ") : r.reasons.join(" ")}>
                        {r.status === "ok" ? `${r.state ? `${r.state.toLowerCase()} · ` : ""}${(r.rows[0] ?? []).slice(0, 3).map((v) => `${v.key} ${v.value}`).join(", ") || "drawn"}` : `not available — ${r.reasons[0] ?? ""}`}
                      </span>
                    </li>
                  ))}
                </ul>
              )}

              {expanded && (
                <div className="mt-2 space-y-2 rounded-md border border-line p-2 text-[11px]">
                  <fieldset className="flex flex-wrap gap-x-3 gap-y-1">
                    <legend className="mb-1 font-medium text-soft">Settings</legend>
                    <label className="flex items-center gap-1"><input type="checkbox" disabled={!c.mainOverlay} checked={s.overlay} onChange={() => onStore(setEngine(store, c.id, { overlay: !s.overlay }))} />Main chart overlay</label>
                    <label className="flex items-center gap-1" title={c.lowerPanel ? undefined : "This engine has no lower-pane indicators"}><input type="checkbox" disabled={!c.lowerPanel} checked={s.lower} onChange={() => {
                      const next = setEngine(store, c.id, { lower: !s.lower });
                      if (!s.lower && s.on && panesInUse(next) > MAX_ENGINE_PANES) { setMsg(`That would exceed ${MAX_ENGINE_PANES} lower panes. Turn another engine's lower panel off first.`); return; }
                      onStore(next);
                    }} />Lower panel</label>
                    <label className="flex items-center gap-1"><input type="checkbox" checked={s.labels} onChange={() => onStore(setEngine(store, c.id, { labels: !s.labels }))} />Labels</label>
                  </fieldset>
                  {(c.tools.length > 0 || c.overlayIndicators.length + c.paneIndicators.length > 0) && (
                    <fieldset>
                      <legend className="mb-1 font-medium text-soft">Parameters</legend>
                      <ul className="grid gap-x-3 gap-y-0.5 sm:grid-cols-2">
                        {c.tools.map((t) => (
                          <li key={t}><label className="flex items-center gap-1"><input type="checkbox" checked={s.tools.includes(t)} onChange={() => onStore(setEngine(store, c.id, { tools: s.tools.includes(t) ? s.tools.filter((x) => x !== t) : [...s.tools, t] }))} /><span className="truncate">{AUTO_TOOL_BY_ID[t]?.name ?? t}</span></label></li>
                        ))}
                        {[...c.overlayIndicators, ...c.paneIndicators].map((i) => (
                          <li key={i}><label className="flex items-center gap-1"><input type="checkbox" checked={s.indicators.includes(i)} onChange={() => onStore(setEngine(store, c.id, { indicators: s.indicators.includes(i) ? s.indicators.filter((x) => x !== i) : [...s.indicators, i] }))} /><span className="truncate">{CHART_INDICATOR_BY_ID[i]?.name ?? i}{c.paneIndicators.includes(i) ? " (pane)" : ""}</span></label></li>
                        ))}
                      </ul>
                      <p className="mt-1 text-muted">Indicator inputs are edited from the indicator&apos;s gear in the chart legend; automatic tools use their documented defaults.</p>
                    </fieldset>
                  )}
                </div>
              )}

              <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-1 text-[11px]">
                {!lock && c.alertRules.length > 0 && <button onClick={() => actions.alerts(c.id)} className="text-accent hover:underline">Alerts…</button>}
                {!lock && c.backtest && <button onClick={() => actions.backtest(c.id)} className="text-accent hover:underline">Backtest…</button>}
                {!lock && c.opens === "xscript-lab" && <button onClick={() => actions.openTool(c.id, true)} className="text-accent hover:underline">XScript Lab…</button>}
                <Link href={withContext(c.route, { symbol, tf })} className="text-accent hover:underline">Open workspace →</Link>
              </div>
            </li>
          );
        })}
      </ul>
      {store.templates.length > 0 && (
        <div className="border-t border-line px-3 py-2 text-[11px]">
          <span className="text-muted">Templates: </span>
          {store.templates.map((t) => (
            <span key={t.name} className="mr-2 inline-flex items-center gap-1">
              <button onClick={() => { onStore(applyTemplate(store, t.name)); setMsg(`Applied "${t.name}"`); }} className="text-accent hover:underline">{t.name}</button>
              <button onClick={() => onStore({ ...store, templates: store.templates.filter((x) => x.name !== t.name) })} aria-label={`Delete template ${t.name}`} className="text-muted hover:text-down">✕</button>
            </span>
          ))}
        </div>
      )}
    </aside>
  );
}
