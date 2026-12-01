"use client";

import { useEffect, useState } from "react";
import { BROAD_INDICES, SECTORAL_INDICES, indexLabel } from "@/lib/index-groups";

type Member = { symbol: string; name: string; industry: string | null };

/**
 * Pick a stock by index: broad or sectoral index → (optional) industry within it → stock.
 * Choosing a stock calls onPick; the parent runs the analysis.
 */
export function IndexStockPicker({ onPick, current, disabled, field = "rounded-lg border border-line bg-panel px-2 py-1.5 text-sm" }: {
  onPick: (symbol: string) => void; current?: string | null; disabled?: boolean; field?: string;
}) {
  const [index, setIndex] = useState("NIFTY 50");
  const [industry, setIndustry] = useState("");
  const [members, setMembers] = useState<{ index: string; list: Member[] } | null>(null);
  const [err, setErr] = useState<{ index: string; msg: string } | null>(null);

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

  return (
    <div className="flex flex-wrap items-end gap-2 text-xs">
      <label className="space-y-1"><span className="block text-muted">Index</span>
        <select aria-label="Index" className={field} value={index} onChange={(e) => { setIndex(e.target.value); setIndustry(""); }}>
          <optgroup label="Broad market">{BROAD_INDICES.map((k) => <option key={k} value={k}>{indexLabel(k)}</option>)}</optgroup>
          <optgroup label="Sectoral">{SECTORAL_INDICES.map((k) => <option key={k} value={k}>{indexLabel(k)}</option>)}</optgroup>
        </select>
      </label>
      {industries.length > 1 && (
        <label className="space-y-1"><span className="block text-muted">Industry</span>
          <select aria-label="Industry" className={field} value={industry} onChange={(e) => setIndustry(e.target.value)}>
            <option value="">All ({list.length})</option>
            {industries.map((i) => <option key={i} value={i}>{i} ({list.filter((m) => m.industry === i).length})</option>)}
          </select>
        </label>
      )}
      <label className="min-w-0 flex-1 space-y-1"><span className="block text-muted">Component stock</span>
        <select aria-label="Component stock" className={`${field} w-full max-w-sm`} disabled={disabled || loading || !shown.length}
          value={current && shown.some((m) => m.symbol === current) ? current : ""} onChange={(e) => e.target.value && onPick(e.target.value)}>
          <option value="">{loading ? "Loading…" : err?.index === index ? "Not available" : `Pick a stock (${shown.length})`}</option>
          {shown.map((m) => <option key={m.symbol} value={m.symbol}>{m.symbol} — {m.name}</option>)}
        </select>
      </label>
      {err?.index === index && <span className="w-full text-down">{err.msg}</span>}
    </div>
  );
}
