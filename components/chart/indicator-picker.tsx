"use client";

import { useEffect, useMemo, useState } from "react";
import type { IndicatorDef } from "@/lib/ta/catalog";
import { CHART_INDICATORS, CHART_INDICATOR_BY_ID, CHART_INDICATOR_INFO } from "@/lib/ta/chart-catalog";
import type { ActiveIndicator } from "@/lib/ta/indicator-settings";
import { INDICATOR_CATEGORIES, INDICATOR_CATEGORY_PLANNED, indicatorCategories, type IndicatorCategory } from "@/lib/xchart-pro/workspace";
import { MODULE_COLORS, tint } from "@/lib/xchart-pro/tokens";

const FAV_KEY = "txp.xpro.ind.fav";
const RECENT_KEY = "txp.xpro.ind.recent";
const readIds = (k: string): string[] => {
  try {
    const v = JSON.parse(localStorage.getItem(k) ?? "[]");
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && !!CHART_INDICATOR_BY_ID[x]).slice(0, 50) : [];
  } catch {
    return [];
  }
};
const writeIds = (k: string, v: string[]) => {
  try { localStorage.setItem(k, JSON.stringify(v)); } catch {}
};

type Tab = "all" | "favourites" | "recent" | "on-chart" | IndicatorCategory;

/** Indicator menu (B.02.3): search, 14 categories, favourites, recently used, descriptions, data requirements, add/remove. */
export function IndicatorPicker({ onAdd, onClose, active = [], onRemove }: { onAdd: (def: IndicatorDef) => void; onClose: () => void; active?: ActiveIndicator[]; onRemove?: (uid: string) => void }) {
  const [q, setQ] = useState("");
  const [tab, setTab] = useState<Tab>("all");
  const [fav, setFav] = useState<string[]>([]);
  const [recent, setRecent] = useState<string[]>([]);
  const [info, setInfo] = useState<string | null>(null);
  useEffect(() => {
    const f = readIds(FAV_KEY), r = readIds(RECENT_KEY);
    Promise.resolve().then(() => {
      setFav(f);
      setRecent(r);
    });
  }, []);
  const cats = useMemo(() => Object.fromEntries(CHART_INDICATORS.map((d) => [d.id, indicatorCategories(d)])), []);
  const list = useMemo(() => {
    const t = q.trim().toLowerCase();
    const match = (d: IndicatorDef) => !t || d.name.toLowerCase().includes(t) || d.short.toLowerCase().includes(t) || (CHART_INDICATOR_INFO[d.id]?.description ?? "").toLowerCase().includes(t);
    let base = CHART_INDICATORS;
    if (tab === "favourites") base = fav.map((id) => CHART_INDICATOR_BY_ID[id]).filter(Boolean);
    else if (tab === "recent") base = recent.map((id) => CHART_INDICATOR_BY_ID[id]).filter(Boolean);
    else if (tab !== "all" && tab !== "on-chart") base = CHART_INDICATORS.filter((d) => cats[d.id].includes(tab));
    return base.filter(match);
  }, [q, tab, fav, recent, cats]);
  const toggleFav = (id: string) => {
    const next = fav.includes(id) ? fav.filter((x) => x !== id) : [id, ...fav];
    setFav(next);
    writeIds(FAV_KEY, next);
  };
  const add = (d: IndicatorDef) => {
    const next = [d.id, ...recent.filter((x) => x !== d.id)].slice(0, 12);
    writeIds(RECENT_KEY, next);
    onAdd(d);
  };
  const color = MODULE_COLORS.XIndicators;
  const tabs: Tab[] = ["all", "favourites", "recent", "on-chart", ...INDICATOR_CATEGORIES];
  const count = (c: IndicatorCategory) => CHART_INDICATORS.filter((d) => cats[d.id].includes(c)).length;

  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/60 p-4" onClick={onClose}>
      <div role="dialog" aria-modal="true" aria-label="Indicators" onClick={(e) => e.stopPropagation()} className="flex max-h-[85vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-line bg-panel shadow-2xl">
        <div className="flex items-center justify-between border-b border-line px-4 py-3" style={{ background: tint(color, 0.08) }}>
          <h2 className="font-semibold"><span style={{ color }}>XIndicators</span> <span className="text-xs font-normal text-muted">({CHART_INDICATORS.length} on this chart)</span></h2>
          <button onClick={onClose} aria-label="Close" className="rounded px-2 py-1 text-muted hover:bg-white/5">✕</button>
        </div>
        <input
          autoFocus
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => e.key === "Escape" && onClose()}
          placeholder="Search indicators"
          aria-label="Search indicators"
          className="w-full border-b border-line bg-ink px-4 py-2.5 text-sm focus:outline-none"
        />
        <div className="flex min-h-0 flex-1 flex-col sm:flex-row">
          <div role="tablist" aria-label="Indicator categories" className="flex shrink-0 gap-0.5 overflow-x-auto border-b border-line p-1 sm:w-48 sm:flex-col sm:overflow-y-auto sm:border-b-0 sm:border-r [&>*]:shrink-0">
            {tabs.map((c) => {
              const planned = c in INDICATOR_CATEGORY_PLANNED ? INDICATOR_CATEGORY_PLANNED[c as IndicatorCategory] : undefined;
              const n = c === "all" ? CHART_INDICATORS.length : c === "favourites" ? fav.length : c === "recent" ? recent.length : c === "on-chart" ? active.length : count(c as IndicatorCategory);
              return (
                <button key={c} role="tab" aria-selected={tab === c} onClick={() => setTab(c)} className="flex items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left text-xs" style={{ background: tab === c ? tint(color, 0.18) : undefined }}>
                  <span className={planned && !n ? "text-muted" : ""}>{c === "all" ? "All" : c === "favourites" ? "★ Favourites" : c === "recent" ? "Recently used" : c === "on-chart" ? "On this chart" : c}</span>
                  <span className="text-[10px] text-muted">{n}</span>
                </button>
              );
            })}
          </div>
          <div className="min-h-0 flex-1 overflow-auto p-2">
            {tab === "on-chart" ? (
              active.length === 0 ? <p className="p-2 text-xs text-muted">No indicators on this chart.</p> : active.map((a) => (
                <div key={a.uid} className="flex items-center justify-between rounded-lg px-3 py-2 text-sm hover:bg-white/[0.05]">
                  <span>{CHART_INDICATOR_BY_ID[a.id]?.name ?? a.id} <span className="font-mono text-xs text-muted">{Object.values(a.params ?? {}).join(", ")}</span></span>
                  {onRemove && <button onClick={() => onRemove(a.uid)} className="text-xs text-muted hover:text-rose-300">Remove</button>}
                </div>
              ))
            ) : (
              <>
                {tab in INDICATOR_CATEGORY_PLANNED && list.length === 0 && (
                  <p className="p-2 text-xs text-muted">{tab}: planned · {INDICATOR_CATEGORY_PLANNED[tab as IndicatorCategory]!.package}. {INDICATOR_CATEGORY_PLANNED[tab as IndicatorCategory]!.reason}.</p>
                )}
                {tab === "Custom indicators" && <p className="p-2 text-xs text-muted">Custom indicators are written in XScript Lab (sandboxed; no arbitrary code execution) and appear on the chart from there.</p>}
                {list.map((d) => {
                  const meta = CHART_INDICATOR_INFO[d.id];
                  return (
                    <div key={d.id} className="rounded-lg hover:bg-white/[0.05]">
                      <div className="flex items-center gap-2 px-3 py-2 text-sm">
                        <button aria-label={fav.includes(d.id) ? `Remove ${d.name} from favourites` : `Add ${d.name} to favourites`} aria-pressed={fav.includes(d.id)} onClick={() => toggleFav(d.id)} className={fav.includes(d.id) ? "text-gold" : "text-muted hover:text-gold"}>★</button>
                        <button onClick={() => add(d)} className="flex-1 text-left">{d.name} <span className="font-mono text-xs text-muted">({d.short})</span></button>
                        <button aria-expanded={info === d.id} aria-label={`About ${d.name}`} onClick={() => setInfo(info === d.id ? null : d.id)} className="rounded px-1.5 text-xs text-muted hover:text-white">ⓘ</button>
                        <span className="hidden text-[11px] text-muted sm:inline">{d.pane === "overlay" ? "on chart" : "own pane"}</span>
                      </div>
                      {info === d.id && meta && (
                        <div className="px-9 pb-2 text-xs text-muted">
                          <p>{meta.description}</p>
                          <p className="mt-1">Data required: {meta.requires.join(", ")}. Parameters: {d.params.map((p) => p.label).join(", ") || "none"}. Settings are edited by clicking the indicator name on the chart.</p>
                        </div>
                      )}
                    </div>
                  );
                })}
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
