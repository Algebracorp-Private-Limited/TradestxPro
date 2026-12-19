"use client";

import { Fragment, useMemo, useState } from "react";
import { AUTO_CATEGORIES, AUTO_PATTERN_TYPES, CATEGORY_LABELS, CATEGORY_UNAVAILABLE, type AutoPatternType } from "@/lib/xchart-pro/patterns/autodraw";
import {
  DEFAULT_AUTO_SETTINGS, SETTING_RANGES, confirmationTime, harmonicCheck, indexAtOrBefore, saveTemplate, setSelected, toggleFavourite, toggleSelected, typesIn,
  type AutoDetection, type AutoSelection, type AutoSettings, type settingAvailability,
} from "@/lib/xchart-pro/patterns/autodraw-run";
import type { AutoPatternsRun } from "./use-auto-patterns";
import type { SignalResult } from "./use-chart-signals";

type Bar = { t: number; o: number; h: number; l: number; c: number; v: number };
type Info = { kind: "type"; id: string } | { kind: "detection"; key: string } | null;
const btn = "rounded border border-line px-2 py-1 text-xs hover:border-white/30 disabled:opacity-40";
const num = (v: number) => (Number.isFinite(v) ? v.toFixed(Math.abs(v) >= 1000 ? 1 : Math.abs(v) >= 1 ? 2 : 4) : "—");
const fmtDT = (t: number | null | undefined, intraday: boolean) => (t === null || t === undefined ? "—" : new Date(t * 1000).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "2-digit", month: "short", year: "numeric", ...(intraday ? { hour: "2-digit", minute: "2-digit", hour12: false } : {}) }) + (intraday ? " IST" : ""));

/**
 * Auto Patterns (S.03): choose pattern detectors, set how they run, and see what they found. Detected patterns are
 * drawn as overlays automatically; no anchors are placed by hand, and manual drawing stays a separate mode.
 */
export function AutoPatternsPanel(p: {
  selection: AutoSelection; settings: AutoSettings; run: AutoPatternsRun; availability: ReturnType<typeof settingAvailability>;
  bars: readonly Bar[]; signals: readonly SignalResult[]; source: string; tf: string; intraday: boolean; servedTfs: readonly string[];
  onSelection(s: AutoSelection): void; onSettings(s: AutoSettings): void; onTemplate(selection: AutoSelection, settings: AutoSettings): void; onCopy(d: AutoDetection): void; onBacktest(): void; onClose(): void;
}) {
  const { selection, settings, run, availability, bars, signals, source, tf, intraday, servedTfs, onSelection, onSettings, onTemplate, onCopy, onBacktest, onClose } = p;
  const [tab, setTab] = useState<"library" | "settings" | "found" | "info" | "templates">("library");
  const [q, setQ] = useState("");
  const [view, setView] = useState<"all" | "favourites" | "recent">("all");
  const [open, setOpen] = useState<string | null>(null);
  const [info, setInfo] = useState<Info>(null);
  const [tplName, setTplName] = useState("");
  const types = useMemo(() => [...AUTO_PATTERN_TYPES, ...run.customTypes], [run.customTypes]);
  const byId = useMemo(() => Object.fromEntries(types.map((t) => [t.id, t])), [types]);
  const sel = new Set(selection.selected);
  const match = (t: AutoPatternType) => (!q.trim() || `${t.name} ${t.key} ${t.categories.map((c) => CATEGORY_LABELS[c]).join(" ")}`.toLowerCase().includes(q.trim().toLowerCase()))
    && (view === "all" || (view === "favourites" ? selection.favourites.includes(t.id) : selection.recent.includes(t.id)));
  const showInfo = (i: Info) => { setInfo(i); setTab("info"); };
  const engineNote = Object.entries(run.engines).filter(([, e]) => e?.status === "unavailable").map(([k, e]) => `${k === "candles" ? "Candlestick" : k === "chart" ? "Chart/harmonic/structure" : "Higher-timeframe"} detection unavailable: ${e?.reason}`);

  const row = (t: AutoPatternType) => (
    <li key={t.id} className="flex items-center gap-1.5 py-0.5">
      <input type="checkbox" checked={sel.has(t.id)} onChange={() => onSelection(toggleSelected(selection, t.id))} aria-label={`Select ${t.name}`} />
      <span className="min-w-0 flex-1 truncate" title={t.name}>{t.name}</span>
      <span className="text-[10px] text-muted">{t.bias === "either" ? "±" : t.bias === "indecision" ? "○" : t.bias === "bullish" ? "▲" : "▼"}</span>
      <button onClick={() => onSelection(toggleFavourite(selection, t.id))} aria-label={`${selection.favourites.includes(t.id) ? "Remove" : "Add"} ${t.name} ${selection.favourites.includes(t.id) ? "from" : "to"} favourites`} className="px-0.5">{selection.favourites.includes(t.id) ? "★" : "☆"}</button>
      <button onClick={() => showInfo({ kind: "type", id: t.id })} aria-label={`About ${t.name}`} className="px-0.5">ⓘ</button>
    </li>
  );

  const set = <K extends keyof AutoSettings>(k: K, v: AutoSettings[K]) => onSettings({ ...settings, [k]: v });
  const numIn = (k: keyof typeof SETTING_RANGES, label: string, step = 1, disabled?: string | null) => (
    <label className="flex items-center justify-between gap-2" title={disabled ?? undefined}>{label}
      <input type="number" step={step} min={SETTING_RANGES[k][0]} max={SETTING_RANGES[k][1]} value={settings[k] as number} disabled={!!disabled}
        onChange={(e) => { const v = Number(e.target.value); if (Number.isFinite(v)) set(k, Math.max(SETTING_RANGES[k][0], Math.min(SETTING_RANGES[k][1], v)) as never); }}
        className="h-7 w-20 rounded border border-line bg-ink px-1.5 disabled:opacity-40" />
    </label>
  );
  const chk = (label: string, value: boolean, onChange: (v: boolean) => void, disabled?: string | null) => (
    <label className={`flex items-center gap-1 ${disabled ? "opacity-50" : ""}`} title={disabled ?? undefined}><input type="checkbox" checked={value && !disabled} disabled={!!disabled} onChange={(e) => onChange(e.target.checked)} /> {label}{disabled ? <span className="text-[10px] text-muted"> — {disabled}</span> : null}</label>
  );

  return (
    <aside role="dialog" aria-label="Auto Patterns" className="fixed bottom-2 right-2 top-16 z-40 flex w-[min(460px,calc(100vw-16px))] flex-col overflow-hidden rounded-xl border border-line bg-panel text-sm shadow-2xl">
      <div className="flex items-start justify-between gap-2 border-b border-line px-3 py-2">
        <div>
          <h2 className="font-semibold">Auto Patterns</h2>
          <p className="text-[11px] leading-snug text-muted">Selected detectors run on completed bars and their patterns are drawn automatically. Geometric fit is not a probability; no historical performance is shown unless a validated backtest exists.</p>
        </div>
        <button onClick={onClose} aria-label="Close Auto Patterns" className="text-muted hover:text-white">✕</button>
      </div>
      <div role="tablist" className="flex flex-wrap gap-1 border-b border-line px-2 py-1 text-xs">
        {(["library", "settings", "found", "info", "templates"] as const).map((t) => (
          <button key={t} role="tab" aria-selected={tab === t} onClick={() => setTab(t)} className={`rounded px-2 py-1 ${tab === t ? "bg-white/10 text-white" : "text-muted hover:text-white"}`}>
            {t === "library" ? `Library (${selection.selected.length})` : t === "settings" ? "Settings" : t === "found" ? `Detected (${run.shown.length})` : t === "info" ? "Info" : "Templates"}
          </button>
        ))}
      </div>
      {engineNote.length > 0 && <div role="status" className="border-b border-line px-3 py-1 text-[11px] text-amber-300">{engineNote.map((x) => <p key={x}>{x}</p>)}</div>}
      <div className="min-h-0 flex-1 overflow-y-auto px-3 py-2 text-xs">
        {tab === "library" && (
          <div className="space-y-2">
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search patterns" aria-label="Search patterns" className="h-8 w-full rounded border border-line bg-ink px-2" />
            <div className="flex flex-wrap gap-1">
              {(["all", "favourites", "recent"] as const).map((v) => <button key={v} onClick={() => setView(v)} aria-pressed={view === v} className={`${btn} ${view === v ? "bg-white/10" : ""}`}>{v === "all" ? "All" : v === "favourites" ? `Favourites (${selection.favourites.length})` : `Recent (${selection.recent.length})`}</button>)}
              <button className={btn} onClick={() => onSelection(setSelected(selection, types.filter(match).map((t) => t.id), true))}>Select all</button>
              <button className={btn} onClick={() => onSelection({ ...selection, selected: [] })}>Deselect all</button>
            </div>
            {AUTO_CATEGORIES.map((cat) => {
              const list = typesIn(cat, types).filter(match);
              const unavailable = CATEGORY_UNAVAILABLE[cat];
              if (!list.length && !unavailable && (q || view !== "all")) return null;
              const on = list.filter((t) => sel.has(t.id)).length;
              const expanded = open === cat || (!!q.trim() && list.length > 0);
              return (
                <div key={cat} className="rounded border border-line/60">
                  <div className="flex items-center gap-2 px-2 py-1">
                    <input type="checkbox" disabled={!list.length} checked={!!list.length && on === list.length} ref={(el) => { if (el) el.indeterminate = on > 0 && on < list.length; }} onChange={(e) => onSelection(setSelected(selection, list.map((t) => t.id), e.target.checked))} aria-label={`Select ${CATEGORY_LABELS[cat]}`} />
                    <button className="flex-1 text-left font-medium" onClick={() => setOpen(open === cat ? null : cat)} aria-expanded={expanded}>{CATEGORY_LABELS[cat]} <span className="text-muted">({on}/{list.length})</span></button>
                  </div>
                  {unavailable && <p className="px-2 pb-1 text-[11px] text-amber-300">Unavailable: {unavailable}</p>}
                  {cat === "custom" && !list.length && <p className="px-2 pb-1 text-[11px] text-muted">No saved patterns yet; build one in Patterns → XPattern Builder.</p>}
                  {expanded && list.length > 0 && <ul className="border-t border-line/60 px-2 py-1">{list.map(row)}</ul>}
                </div>
              );
            })}
          </div>
        )}

        {tab === "settings" && (
          <div className="grid gap-1.5">
            {numIn("lookback", "Historical lookback (bars)", 50)}
            <label className="flex items-center justify-between gap-2">Detection timeframe
              <select value={settings.detectTf} onChange={(e) => set("detectTf", e.target.value)} className="h-7 rounded border border-line bg-ink px-1.5">
                <option value="chart">Chart ({tf})</option>
                {servedTfs.filter((x) => x !== tf).map((x) => <option key={x} value={x}>{x}</option>)}
                {settings.detectTf !== "chart" && !servedTfs.includes(settings.detectTf) && <option value={settings.detectTf} disabled>{settings.detectTf} (not served here)</option>}
              </select>
            </label>
            {settings.detectTf !== "chart" && !servedTfs.includes(settings.detectTf) && <p role="status" className="text-[11px] text-amber-300">This source does not serve {settings.detectTf} bars; patterns are detected on the chart timeframe ({tf}).</p>}
            {numIn("swingBars", "Pivot sensitivity (bars each side)")}
            {numIn("minSwingPct", "Minimum swing (%)", 0.5)}
            {numIn("minDepthPct", "Minimum chart-pattern depth (%)", 0.5)}
            {numIn("tolerancePct", "Ratio / level tolerance (%)", 0.5)}
            {numIn("minSizePct", "Minimum pattern size (% of its low)", 0.5)}
            {numIn("minDurationBars", "Minimum duration (bars)")}
            {numIn("minFit", "Minimum geometric fit (harmonics, 0–100)")}
            {chk("Volume confirmation", settings.volumeConfirm, (v) => set("volumeConfirm", v), availability.volumeConfirm)}
            {settings.volumeConfirm && !availability.volumeConfirm && numIn("volumeMult", "  Volume ≥ × 20-bar average", 0.1)}
            {chk("OI confirmation (OI rose on the detection bar)", settings.oiConfirm, (v) => set("oiConfirm", v), availability.oiConfirm)}
            {chk("Multi-timeframe confirmation (same direction on the next higher timeframe, already known)", settings.mtfConfirm, (v) => set("mtfConfirm", v), availability.mtfConfirm)}
            {numIn("maxDisplayed", "Maximum displayed patterns")}
            <label className="flex items-center justify-between gap-2">History
              <select value={settings.history} onChange={(e) => set("history", e.target.value === "latest" ? "latest" : "all")} className="h-7 rounded border border-line bg-ink px-1.5">
                <option value="all">All qualifying historical patterns</option><option value="latest">Latest of each pattern only</option>
              </select>
            </label>
            <label className="flex items-center justify-between gap-2">Direction
              <select value={settings.direction} onChange={(e) => set("direction", e.target.value as AutoSettings["direction"])} className="h-7 rounded border border-line bg-ink px-1.5">
                <option value="all">Bullish and bearish</option><option value="bullish">Bullish only</option><option value="bearish">Bearish only</option>
              </select>
            </label>
            <div className="flex flex-wrap gap-x-3">
              {chk("Forming", settings.show.forming, (v) => set("show", { ...settings.show, forming: v }))}
              {chk("Confirmed", settings.show.confirmed, (v) => set("show", { ...settings.show, confirmed: v }))}
              {chk("Invalidated (kept, dashed)", settings.show.invalidated, (v) => set("show", { ...settings.show, invalidated: v }))}
            </div>
            <div className="flex flex-wrap gap-x-3">
              {chk("Pattern labels", settings.labels, (v) => set("labels", v))}
              {chk("Ratio labels", settings.ratioLabels, (v) => set("ratioLabels", v))}
              {chk("Pattern fill", settings.fill, (v) => set("fill", v))}
              {chk("Target and invalidation", settings.levels, (v) => set("levels", v))}
            </div>
            <button className={btn} onClick={() => onSettings(DEFAULT_AUTO_SETTINGS)}>Restore defaults</button>
            <p className="text-[11px] text-muted">Pivot, swing, depth and tolerance settings go to the engine for chart, harmonic and structure patterns. Volume, OI, liquidity and custom detectors run on the chart timeframe. Settings are saved in this browser and apply to every instrument and timeframe.</p>
          </div>
        )}

        {tab === "found" && (
          <div className="space-y-1">
            {!selection.selected.length && <p className="text-muted">Select patterns in the Library first.</p>}
            {Object.entries(run.engines).map(([k, e]) => e?.status === "loading" && <p key={k} className="text-muted">Detecting ({k})…</p>)}
            {run.shown.slice().reverse().map((d) => (
              <div key={d.key} className="flex items-center gap-2 rounded border border-line/60 px-2 py-1">
                <span className={d.direction === "bullish" ? "text-up" : d.direction === "bearish" ? "text-down" : "text-muted"}>{d.direction === "bullish" ? "▲" : d.direction === "bearish" ? "▼" : "○"}</span>
                <span className="min-w-0 flex-1 truncate">{d.name} · {d.status}{(d as { retained?: boolean }).retained ? " · kept" : ""} · {fmtDT(d.time, intraday)}</span>
                <button className="px-0.5" onClick={() => showInfo({ kind: "detection", key: d.key })} aria-label={`About this ${d.name}`}>ⓘ</button>
              </div>
            ))}
            {Object.keys(run.hidden).length > 0 && <p className="pt-1 text-[11px] text-muted">Not shown: {Object.entries(run.hidden).map(([k, v]) => `${k} (${v})`).join("; ")}.</p>}
          </div>
        )}

        {tab === "info" && (info?.kind === "type" && byId[info.id] ? <TypeInfo t={byId[info.id]} onBacktest={onBacktest} />
          : info?.kind === "detection" ? (() => {
            const d = run.all.find((x) => x.key === info.key);
            return d ? <DetectionInfo d={d} t={byId[d.typeId]} run={run} bars={bars} signals={signals} source={source} tf={tf} intraday={intraday} settings={settings} onCopy={onCopy} onBacktest={onBacktest} /> : <p className="text-muted">That detection is no longer in the results.</p>;
          })() : <p className="text-muted">Choose ⓘ next to a pattern or a detection.</p>)}

        {tab === "templates" && (
          <div className="space-y-2">
            <div className="flex gap-2">
              <input value={tplName} onChange={(e) => setTplName(e.target.value)} maxLength={40} placeholder="Template name" aria-label="Template name" className="h-8 flex-1 rounded border border-line bg-ink px-2" />
              <button className={btn} disabled={!tplName.trim() || !selection.selected.length} onClick={() => { onSelection(saveTemplate(selection, tplName, settings)); setTplName(""); }}>Save selection and settings</button>
            </div>
            {!selection.templates.length && <p className="text-muted">No templates yet.</p>}
            {selection.templates.map((t) => (
              <div key={t.name} className="flex items-center gap-2 rounded border border-line/60 px-2 py-1">
                <span className="min-w-0 flex-1 truncate">{t.name} <span className="text-muted">({t.selected.length} patterns)</span></span>
                <button className={btn} onClick={() => onTemplate({ ...selection, selected: [...t.selected] }, t.settings)}>Apply</button>
                <button className={btn} onClick={() => onSelection({ ...selection, templates: selection.templates.filter((x) => x.name !== t.name) })}>Delete</button>
              </div>
            ))}
          </div>
        )}
      </div>
    </aside>
  );
}

function TypeInfo({ t, onBacktest }: { t: AutoPatternType; onBacktest(): void }) {
  const dl = "grid grid-cols-[7.5rem_1fr] gap-x-2 gap-y-1";
  return (
    <div className="space-y-2">
      <div className="text-sm font-semibold">{t.name}</div>
      <dl className={dl}>
        <dt className="text-muted">Category</dt><dd>{t.categories.map((c) => CATEGORY_LABELS[c]).join(", ")}</dd>
        <dt className="text-muted">What it is</dt><dd>{t.explanation}</dd>
        <dt className="text-muted">Interpretation</dt><dd>{t.interpretation}</dd>
        <dt className="text-muted">Methodology</dt><dd>{t.methodology}</dd>
        <dt className="text-muted">Formation</dt><dd>{t.formation}</dd>
        <dt className="text-muted">Confirmation</dt><dd>{t.confirmation}</dd>
        <dt className="text-muted">Invalidation</dt><dd>{t.invalidation}</dd>
        <dt className="text-muted">Needs</dt><dd>{t.needs.length ? t.needs.map((n) => (n === "engine" ? "the quant engine" : n === "oi" ? "open interest" : n)).join(", ") : "OHLC bars only"}</dd>
        <dt className="text-muted">Limitations</dt><dd><ul className="list-disc pl-4">{t.limitations.map((l) => <li key={l}>{l}</li>)}</ul></dd>
      </dl>
      <History t={t} onBacktest={onBacktest} />
    </div>
  );
}

function History({ t, onBacktest }: { t: AutoPatternType; onBacktest(): void }) {
  return t.engine === "custom"
    ? <p className="text-[11px]">Historical statistics for your own patterns come from the XPattern backtester (occurrences, forward returns, target and stop frequency, excursions, by regime). <button className="underline" onClick={onBacktest}>Open the backtester</button></p>
    : <p className="text-[11px] text-muted">No historical statistics are shown: no validated backtest exists for this pattern yet. The count of detections on this chart is not a performance record.</p>;
}

function DetectionInfo({ d, t, run, bars, signals, source, tf, intraday, settings, onCopy, onBacktest }: { d: AutoDetection & { retained?: boolean }; t: AutoPatternType | undefined; run: AutoPatternsRun; bars: readonly Bar[]; signals: readonly SignalResult[]; source: string; tf: string; intraday: boolean; settings: AutoSettings; onCopy(d: AutoDetection): void; onBacktest(): void }) {
  const harm = t?.categories.includes("harmonic") ? harmonicCheck(t.key, d.ratios, settings.tolerancePct) : null;
  const conf = run.confirmations[d.key];
  const confirmedAt = confirmationTime(d);
  const times = bars.map((b) => b.t);
  const di = indexAtOrBefore(times, d.time);
  // Indicator signals known by the detection (up to 5 bars before it), from the Signals menu.
  const near = signals.flatMap((r) => r.signals.filter((s) => s.status === "confirmed" && s.index <= di && s.index >= di - 5).map((s) => ({ name: r.rule.name, dir: s.direction })));
  const sup = d.direction === "neutral" ? [] : near.filter((x) => x.dir === d.direction), con = d.direction === "neutral" ? [] : near.filter((x) => x.dir !== d.direction);
  const d0 = d.points.at(-1);
  const dl = "grid grid-cols-[8.5rem_1fr] gap-x-2 gap-y-1";
  const yn = (v: boolean | null | undefined, off: string) => (v === undefined || v === null ? off : v ? "Passed" : "Failed");
  return (
    <div className="space-y-2">
      <div className={`text-sm font-semibold ${d.direction === "bullish" ? "text-up" : d.direction === "bearish" ? "text-down" : ""}`}>{d.name} · {d.direction} · {d.status}{d.retained ? " (kept from an earlier run)" : ""}</div>
      <dl className={dl}>
        <dt className="text-muted">Category</dt><dd>{t?.categories.map((c) => CATEGORY_LABELS[c]).join(", ")}</dd>
        <dt className="text-muted">Interpretation</dt><dd>{t?.interpretation}</dd>
        <dt className="text-muted">Formation start</dt><dd>{fmtDT(d.startTime, intraday)}</dd>
        <dt className="text-muted">Detected at</dt><dd>{fmtDT(d.time, intraday)} (bar on which it is known)</dd>
        <dt className="text-muted">Confirmed at</dt><dd>{confirmedAt ? fmtDT(confirmedAt, intraday) : d.status === "confirmed" ? "Confirmed (time not reported)" : d.status === "invalidated" ? "Not confirmed (invalidated)" : d.status === "expired" ? "Not confirmed (expired)" : "Not yet"}</dd>
        <dt className="text-muted">First shown here</dt><dd>{fmtDT(run.firstSeen[d.key], true)}</dd>
        {d.points.length > 0 && <><dt className="text-muted">Points</dt><dd>{d.points.map((p) => `${p.label} ${num(p.price)}`).join(" · ")}</dd></>}
        {harm && harm.checks.length > 0 && <>
          <dt className="text-muted">Ratios (observed vs expected)</dt>
          <dd>{harm.checks.map((c) => <div key={c.ratio}>{c.ratio}: {num(c.observed)} vs {c.expected} — <span className={c.pass ? "text-up" : "text-down"}>{c.pass ? "passed" : "failed"}</span></div>)}</dd>
          <dt className="text-muted">Geometric fit</dt><dd>{harm.fit}/100 — how close the ratios are to their windows; not a probability</dd>
          {d0 && <><dt className="text-muted">Potential reversal zone</dt><dd>Around D {num(d0.price)} (± {settings.tolerancePct}% ratio tolerance)</dd></>}
        </>}
        {d.ratios && !harm && <><dt className="text-muted">Ratios</dt><dd>{Object.entries(d.ratios).map(([k, v]) => `${k} ${num(v)}`).join(", ")}</dd></>}
        {Object.entries(d.values).map(([k, v]) => <Fragment key={k}><dt className="text-muted">{k}</dt><dd>{typeof v === "number" ? num(v) : v}</dd></Fragment>)}
        <dt className="text-muted">Conditional entry zone</dt><dd>{d.confirmation !== undefined ? `Only after a close beyond ${num(d.confirmation)} (confirmation level); a label, not an order` : "None defined"}</dd>
        <dt className="text-muted">Invalidation level</dt><dd>{d.invalidation !== undefined ? num(d.invalidation) : "None defined"}</dd>
        <dt className="text-muted">Projected target</dt><dd>{typeof d.target === "number" ? `${num(d.target)} (measured-move or ratio projection, not a forecast)` : "None"}</dd>
        <dt className="text-muted">Volume confirmation</dt><dd>{yn(conf?.volume, settings.volumeConfirm ? "Not available at this bar" : "Off")}</dd>
        <dt className="text-muted">OI confirmation</dt><dd>{yn(conf?.oi, settings.oiConfirm ? "Not available at this bar" : "Off")}</dd>
        <dt className="text-muted">Higher timeframe</dt><dd>{yn(conf?.mtf, settings.mtfConfirm ? "Not available" : "Off")}</dd>
        <dt className="text-muted">Supporting signals</dt><dd>{sup.length ? sup.map((x) => x.name).join(", ") : near.length || !signals.length ? "None" : "None (add signals in the Signals menu)"}</dd>
        <dt className="text-muted">Conflicting signals</dt><dd>{con.length ? con.map((x) => x.name).join(", ") : "None"}</dd>
        <dt className="text-muted">Data</dt><dd>{source || "Unknown source"} · {tf} bars · last bar {fmtDT(bars.at(-1)?.t, intraday)}</dd>
        {t && <><dt className="text-muted">Methodology</dt><dd>{t.methodology}</dd><dt className="text-muted">Limitations</dt><dd>{t.limitations.join(" ")}</dd></>}
      </dl>
      {t && <History t={t} onBacktest={onBacktest} />}
      {d.points.length >= 2 && <button className={btn} onClick={() => onCopy(d)}>Copy as an editable drawing</button>}
    </div>
  );
}
