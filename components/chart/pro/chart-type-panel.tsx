"use client";

import { MODULE_COLORS } from "@/lib/xchart-pro/tokens";
import { PRICE_AXIS_HIDDEN, SETTINGS_FIELDS, TERMINAL_CHART_TYPES } from "@/lib/xchart-pro/chart-types";
import type { DerivedKind } from "@/lib/xchart-sdk/derived/types";
import type { DerivedInfo } from "../price-chart";
import { SymbolSearch } from "../symbol-search";

/** Settings strip for a price-based chart type: SDK settings, methodology, provisional points and what is hidden. */
export function ChartTypeStrip({ kind, settings, onSettings, info, onReset }: {
  kind: DerivedKind; settings: Record<string, unknown>; onSettings(s: Record<string, unknown>): void; info: DerivedInfo; onReset(): void;
}) {
  const b = info?.build;
  const eff = b?.ok ? b.settings : settings;
  const label = TERMINAL_CHART_TYPES.find((t) => t.id === kind)?.label ?? kind;
  return (
    <div role="region" aria-label="Chart type settings" className="flex max-h-[40vh] items-start gap-3 overflow-y-auto border-b md:max-h-none md:overflow-visible border-line bg-panel px-3 py-1.5 text-[11px]">
      <div className="min-w-0 flex-1 space-y-0.5">
        <p className="flex flex-wrap items-center gap-2">
          <span className="font-medium" style={{ color: MODULE_COLORS["XChart PRO"] }}>{label}</span>
          {SETTINGS_FIELDS[kind].map((f) => (
            <label key={f.key} className="flex items-center gap-1 text-muted">
              {f.label}
              {f.kind === "select" ? (
                <select value={String(eff[f.key] ?? "")} onChange={(e) => onSettings({ ...settings, [f.key]: e.target.value })} className="rounded border border-line bg-transparent px-1 py-0.5 text-[11px]">
                  {f.options.map((o) => <option key={o.v} value={o.v}>{o.l}</option>)}
                </select>
              ) : f.kind === "bool" ? (
                <input type="checkbox" checked={eff[f.key] === true} onChange={(e) => onSettings({ ...settings, [f.key]: e.target.checked })} />
              ) : (
                <input type="number" min={f.min} max={f.max} step={f.step} value={Number(eff[f.key] ?? 0)}
                  onChange={(e) => { const v = Number(e.target.value); if (Number.isFinite(v)) onSettings({ ...settings, [f.key]: v }); }}
                  className="w-16 rounded border border-line bg-transparent px-1 py-0.5 text-[11px]" />
              )}
            </label>
          ))}
          <button onClick={onReset} className="rounded border border-line px-1.5 py-0.5 hover:bg-white/5">Defaults</button>
        </p>
        {b && !b.ok && <p className="text-gold">Cannot build {label}: {b.error}. Showing candles.</p>}
        {b?.ok && (
          <p className="font-mono text-muted">
            {b.points.length.toLocaleString("en-IN")} points from {b.bars.length ? "the loaded candles" : "no candles"}{b.provisional ? ` · last ${b.provisional} provisional (can change until the source candle closes or reverses)` : ""} · {b.methodology}
          </p>
        )}
        <p className="text-muted">{PRICE_AXIS_HIDDEN}{info?.hiddenIndicators.length ? ` Hidden indicators: ${info.hiddenIndicators.join(", ")}.` : ""}{b?.ok && b.pathNote ? ` ${b.pathNote}` : ""}</p>
      </div>
    </div>
  );
}

export type CompareItem = { symbol: string; color: string; status: "loading" | "ok" | "error"; note?: string };

/** Compare strip: up to 3 symbols rebased to the main symbol. */
export function CompareStrip({ items, max, onAdd, onRemove, onClose, priceAxis }: {
  items: CompareItem[]; max: number; onAdd(symbol: string): void; onRemove(symbol: string): void; onClose(): void; priceAxis: boolean;
}) {
  return (
    <div role="region" aria-label="Compare symbols" className="flex items-start gap-3 border-b border-line bg-panel px-3 py-1.5 text-[11px]">
      <div className="min-w-0 flex-1 space-y-0.5">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-medium" style={{ color: MODULE_COLORS["XChart PRO"] }}>Compare</span>
          {items.map((it) => (
            <span key={it.symbol} className="flex items-center gap-1 rounded border border-line px-1.5 py-0.5 font-mono">
              <span aria-hidden className="h-2 w-2 rounded-full" style={{ background: it.color }} />
              {it.symbol.split(":").slice(1).join(":")}
              {it.status === "loading" ? <span className="text-muted">…</span> : it.status === "error" ? <span className="text-gold" title={it.note}>!</span> : null}
              <button onClick={() => onRemove(it.symbol)} aria-label={`Remove ${it.symbol}`} className="text-muted hover:text-white">✕</button>
            </span>
          ))}
          {items.length < max && <SymbolSearch symbol="" name="Add a symbol to compare" label="+ Add symbol" buttonId="xpro-compare-button" onPick={onAdd} />}
        </div>
        {items.filter((i) => i.note).map((i) => <p key={i.symbol} className={i.status === "error" ? "text-gold" : "text-muted"}>{i.symbol.split(":").slice(1).join(":")}: {i.note}</p>)}
        <p className="text-muted">{priceAxis ? "Compare series are hidden on price-based chart types. " : ""}Each symbol is rebased to the main symbol&apos;s close at the first bar both have (same timeframe; bars match by time; missing bars stay empty). It shows relative performance, not the other symbol&apos;s price.</p>
      </div>
      <button onClick={onClose} aria-label="Hide compare" className="rounded px-1.5 text-muted hover:bg-white/5">✕</button>
    </div>
  );
}
