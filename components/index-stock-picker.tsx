"use client";

import { useEffect, useState } from "react";
import { BROAD_INDICES, SECTORAL_INDICES, indexLabel } from "@/lib/index-groups";

type Member = { symbol: string; name: string; industry: string | null };
export const ALL = "__ALL__";
/** What the picker has selected: one stock, or all stocks of the index (filtered by industry). */
/** `touchedAt`: when the user last changed the picker (0 = never), so a parent can tell it apart from newer input elsewhere. */
export type PickerSelection = { index: string; industry: string; symbol: string | null; members: Member[]; label: string; touchedAt: number };

/**
 * Choose a stock by index: broad or sectoral index → (optional) industry → one component, or
 * "All stocks". It only reports the selection; the parent's Analyse button runs it.
 */
export function IndexStockPicker({ onChange, disabled, field = "rounded-lg border border-line bg-panel px-2 py-1.5 text-sm" }: {
  onChange: (sel: PickerSelection) => void; disabled?: boolean; field?: string;
}) {
  const [index, setIndex] = useState("NIFTY 50");
  const [industry, setIndustry] = useState("");
  const [stock, setStock] = useState(ALL);
  const [members, setMembers] = useState<{ index: string; list: Member[] } | null>(null);
  const [err, setErr] = useState<{ index: string; msg: string } | null>(null);
  const [touchedAt, setTouchedAt] = useState(0);
  const touch = () => setTouchedAt(Date.now());

  useEffect(() => {
    let live = true;
    fetch(`/api/markets/constituents?index=${encodeURIComponent(index)}`)
      .then(async (r) => {
        const j = await r.json().catch(() => ({}));
        if (!live) return;
        if (!r.ok) setErr({ index, msg: j.error ?? "Could not load the index members." });
        else setMembers({ index, list: j.constituents ?? [] });
      })
      .catch(() => live && setErr({ index, msg: "Network error loading the index members." }));
    return () => { live = false; };
  }, [index]);

  const list = members?.index === index ? members.list : [];
  const loading = members?.index !== index && err?.index !== index;
  const industries = [...new Set(list.map((m) => m.industry).filter((x): x is string => Boolean(x)))].sort();
  const shown = list.filter((m) => !industry || m.industry === industry).sort((a, b) => a.symbol.localeCompare(b.symbol));

  // Report the selection whenever it (or the loaded member list) changes.
  // While a newly chosen index loads, report an empty selection so the parent can't run the old one.
  const key = loading ? `${index}|loading` : `${index}|${industry}|${stock}|${shown.length}`;
  const [reported, setReported] = useState("");
  if (loading && key !== reported) {
    setReported(key);
    queueMicrotask(() => onChange({ index, industry, symbol: null, members: [], label: `${indexLabel(index)} (loading…)`, touchedAt }));
  } else if (!loading && key !== reported) {
    setReported(key);
    const sym = stock !== ALL && shown.some((m) => m.symbol === stock) ? stock : null;
    const label = sym ?? `all ${shown.length} stocks of ${indexLabel(index)}${industry ? ` · ${industry}` : ""}`;
    queueMicrotask(() => onChange({ index, industry, symbol: sym, members: shown, label, touchedAt }));
  }

  return (
    <div className="flex flex-wrap items-end gap-2 text-xs">
      <label className="space-y-1"><span className="block text-muted">Index</span>
        <select aria-label="Index" className={field} value={index} disabled={disabled} onChange={(e) => { touch(); setIndex(e.target.value); setIndustry(""); setStock(ALL); }}>
          <optgroup label="Broad market">{BROAD_INDICES.map((k) => <option key={k} value={k}>{indexLabel(k)}</option>)}</optgroup>
          <optgroup label="Sectoral">{SECTORAL_INDICES.map((k) => <option key={k} value={k}>{indexLabel(k)}</option>)}</optgroup>
        </select>
      </label>
      {industries.length > 1 && (
        <label className="space-y-1"><span className="block text-muted">Industry</span>
          <select aria-label="Industry" className={field} value={industry} disabled={disabled} onChange={(e) => { touch(); setIndustry(e.target.value); setStock(ALL); }}>
            <option value="">All industries ({list.length})</option>
            {industries.map((i) => <option key={i} value={i}>{i} ({list.filter((m) => m.industry === i).length})</option>)}
          </select>
        </label>
      )}
      <label className="min-w-0 flex-1 space-y-1"><span className="block text-muted">Component stock</span>
        <select aria-label="Component stock" className={`${field} w-full max-w-sm`} disabled={disabled || loading || !shown.length}
          value={stock !== ALL && shown.some((m) => m.symbol === stock) ? stock : ALL} onChange={(e) => { touch(); setStock(e.target.value); }}>
          <option value={ALL}>{loading ? "Loading…" : err?.index === index ? "Not available" : `All stocks (${shown.length})`}</option>
          {shown.map((m) => <option key={m.symbol} value={m.symbol}>{m.symbol} — {m.name}</option>)}
        </select>
      </label>
      {err?.index === index && <span className="w-full text-down">{err.msg}</span>}
    </div>
  );
}
