"use client";

import { useEffect, useRef, useState } from "react";
import { BROAD_INDICES, SECTORAL_INDICES, indexLabel } from "@/lib/index-groups";

/** Wall-clock time of a user action (compared with the parent's own Date.now() stamps). */
const clock = () => Date.now();

type Member = { symbol: string; name: string; industry: string | null };
/** What the picker has selected: one stock, or all stocks of the index (filtered by industry). */
/** `touchedAt`: when the user last changed the picker (0 = never), so a parent can tell it apart from newer input elsewhere. */
export type PickerSelection = { index: string; industry: string; symbol: string | null; members: Member[]; all: boolean; label: string; touchedAt: number };

/**
 * Choose stocks by index: broad or sectoral index → (optional) industry → component stocks: all of them
 * (default), one, or any number ticked. It only reports the selection; the parent's Analyse button runs it.
 */
export function IndexStockPicker({ onChange, disabled, field = "rounded-lg border border-line bg-panel px-2 py-1.5 text-sm" }: {
  onChange: (sel: PickerSelection) => void; disabled?: boolean; field?: string;
}) {
  const [index, setIndex] = useState("NIFTY 50");
  const [industry, setIndustry] = useState("");
  const [picked, setPicked] = useState<string[] | null>(null); // ticked components; null = all
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const box = useRef<HTMLDivElement>(null);
  const [members, setMembers] = useState<{ index: string; list: Member[] } | null>(null);
  const [err, setErr] = useState<{ index: string; msg: string } | null>(null);
  const [touchedAt, setTouchedAt] = useState(0);
  const touch = () => setTouchedAt(clock());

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
  const chosen = picked ? shown.filter((m) => picked.includes(m.symbol)) : shown;
  const all = chosen.length === shown.length && shown.length > 0;
  const key = loading ? `${index}|loading` : `${index}|${industry}|${all ? "*" : chosen.map((m) => m.symbol).join(",")}|${shown.length}`;
  const [reported, setReported] = useState("");
  if (loading && key !== reported) {
    setReported(key);
    queueMicrotask(() => onChange({ index, industry, symbol: null, members: [], all: false, label: `${indexLabel(index)} (loading…)`, touchedAt }));
  } else if (!loading && key !== reported) {
    setReported(key);
    const where = `${indexLabel(index)}${industry ? ` · ${industry}` : ""}`;
    const members = all ? shown : chosen;
    const sym = chosen.length === 1 ? chosen[0].symbol : null; // one stock = full single-stock analysis
    const label = all ? `all ${shown.length} stocks of ${where}` : !chosen.length ? `no stocks ticked in ${where}` : sym ?? `${chosen.length} stocks of ${where}: ${chosen.map((m) => m.symbol).join(", ")}`;
    queueMicrotask(() => onChange({ index, industry, symbol: sym, members, all, label, touchedAt }));
  }

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) { setOpen(false); setQ(""); } };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [open]);
  const toggle = (sym: string) => {
    touch();
    // In the "all" state every box is ticked: unticking one keeps all the others.
    const cur = chosen.map((m) => m.symbol);
    setPicked(cur.includes(sym) ? cur.filter((x) => x !== sym) : [...cur, sym]);
  };
  const filtered = q ? shown.filter((m) => `${m.symbol} ${m.name}`.toLowerCase().includes(q.toLowerCase())) : shown;
  const summary = loading ? "Loading…" : err?.index === index ? "Not available" : all ? `All stocks (${shown.length})` : !chosen.length ? "No stocks ticked" : chosen.length === 1 ? `${chosen[0].symbol} — ${chosen[0].name}` : `${chosen.length} of ${shown.length} stocks`;

  return (
    <div className="flex flex-wrap items-end gap-2 text-xs">
      <label className="space-y-1"><span className="block text-muted">Index</span>
        <select aria-label="Index" className={field} value={index} disabled={disabled} onChange={(e) => { touch(); setIndex(e.target.value); setIndustry(""); setPicked(null); setQ(""); }}>
          <optgroup label="Broad market">{BROAD_INDICES.map((k) => <option key={k} value={k}>{indexLabel(k)}</option>)}</optgroup>
          <optgroup label="Sectoral">{SECTORAL_INDICES.map((k) => <option key={k} value={k}>{indexLabel(k)}</option>)}</optgroup>
        </select>
      </label>
      {industries.length > 1 && (
        <label className="space-y-1"><span className="block text-muted">Industry</span>
          <select aria-label="Industry" className={field} value={industry} disabled={disabled} onChange={(e) => { touch(); setIndustry(e.target.value); setPicked(null); }}>
            <option value="">All industries ({list.length})</option>
            {industries.map((i) => <option key={i} value={i}>{i} ({list.filter((m) => m.industry === i).length})</option>)}
          </select>
        </label>
      )}
      <div ref={box} className="relative min-w-0 flex-1 space-y-1">
        <span className="block text-muted">Component stocks</span>
        <button type="button" aria-label="Component stocks" aria-haspopup="listbox" aria-expanded={open} disabled={disabled || loading || !shown.length}
          onClick={() => { setOpen((o) => !o); setQ(""); }} className={`${field} flex w-full max-w-sm items-center justify-between gap-2 text-left disabled:opacity-60`}>
          <span className="truncate">{summary}</span><span aria-hidden className="text-muted">▾</span>
        </button>
        {open && (
          <div className="absolute left-0 z-30 mt-1 w-full max-w-sm rounded-lg border border-line bg-panel p-2 shadow-xl">
            <input autoFocus aria-label="Filter stocks" placeholder="Filter, e.g. TCS or bank" value={q} onChange={(e) => setQ(e.target.value)} className={`${field} mb-2 w-full`} />
            <label className="flex cursor-pointer items-center gap-2 border-b border-line px-1 pb-2 font-semibold">
              <input type="checkbox" checked={all} onChange={() => { touch(); setPicked(all ? [] : null); }} />All stocks ({shown.length})
            </label>
            <ul role="listbox" aria-multiselectable className="max-h-64 overflow-y-auto py-1">
              {filtered.map((m) => (
                <li key={m.symbol}>
                  <label className="flex cursor-pointer items-center gap-2 rounded px-1 py-1 hover:bg-white/5">
                    <input type="checkbox" checked={chosen.some((c) => c.symbol === m.symbol)} onChange={() => toggle(m.symbol)} />
                    <span className="font-mono font-semibold">{m.symbol}</span><span className="truncate text-muted">{m.name}</span>
                  </label>
                </li>
              ))}
              {!filtered.length && <li className="px-1 py-2 text-muted">No match.</li>}
            </ul>
            <div className="flex items-center justify-between border-t border-line pt-2">
              <span className="text-muted">{all ? "All selected" : `${chosen.length} of ${shown.length} selected`}</span>
              <span className="flex gap-1">
                {chosen.length > 0 && <button type="button" className="rounded-md border border-line px-2 py-0.5" onClick={() => { touch(); setPicked([]); }}>Clear</button>}
                <button type="button" className="rounded-md border border-line px-2 py-0.5" onClick={() => { setOpen(false); setQ(""); }}>Done</button>
              </span>
            </div>
          </div>
        )}
      </div>
      {err?.index === index && <span className="w-full text-down">{err.msg}</span>}
    </div>
  );
}
