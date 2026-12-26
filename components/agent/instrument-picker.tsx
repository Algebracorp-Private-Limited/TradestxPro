"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { loadCatalog, type CatalogItem } from "@/components/index-picker";

/**
 * Dropdown instrument picker for the agent pages, in place of typing symbols.
 * - mode "equity": choose an index, then tick its components (or the index itself, when `indexSelectable`).
 * - mode "fo": F&O underlyings: the index derivatives, then the F&O stocks by sector.
 * The choice is submitted as one comma-separated field (`name`); an index is sent as `IDX:<index key>`.
 * Search covers the open list and, in equity mode, every NIFTY Total Market stock.
 */
export type PickerMode = "equity" | "fo";
type Row = { value: string; label: string; sub?: string };
type Universe = { indices: { symbol: string; name: string }[]; sectors: { sector: string; stocks: { symbol: string; name: string }[] }[] };

const SEARCH_INDEX = "NIFTY TOTAL MARKET";
const memo = new Map<string, Promise<Row[]>>();
function components(index: string): Promise<Row[]> {
  if (!memo.has(index)) {
    memo.set(index, fetch(`/api/markets/constituents?index=${encodeURIComponent(index)}`).then(async (r) => {
      const d = await r.json();
      if (!r.ok) throw new Error(d.error ?? "Could not load the index components.");
      return (d.constituents as { symbol: string; name: string; industry: string | null }[]).map((c) => ({ value: c.symbol, label: c.symbol, sub: c.name }));
    }));
    memo.get(index)!.catch(() => memo.delete(index));
  }
  return memo.get(index)!;
}
let universe: Promise<Universe> | null = null;
function foUniverse(): Promise<Universe> {
  universe ??= fetch("/api/agent/universe").then(async (r) => {
    const d = await r.json();
    if (!r.ok) throw new Error(d.error ?? "Could not load the F&O list.");
    return d as Universe;
  });
  universe.catch(() => { universe = null; });
  return universe;
}

export const labelOf = (v: string) => (v.startsWith("IDX:") ? `${v.slice(4)} (index)` : v);

export function InstrumentPicker({ name = "symbol", mode, multiple = true, indexSelectable = false, max = 10, defaultValue = [], required = false, testId = "instrument-picker" }: {
  name?: string; mode: PickerMode; multiple?: boolean; indexSelectable?: boolean; max?: number; defaultValue?: string[]; required?: boolean; testId?: string;
}) {
  const [picked, setPicked] = useState<string[]>(defaultValue.filter(Boolean).slice(0, max));
  const [open, setOpen] = useState(false);
  const [group, setGroup] = useState<string>(mode === "fo" ? "__idx" : "NIFTY 50");
  const [rows, setRows] = useState<Row[] | null>(null);
  const [groups, setGroups] = useState<{ value: string; label: string; category?: string }[]>([]);
  const [q, setQ] = useState("");
  const [all, setAll] = useState<Row[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const box = useRef<HTMLDivElement>(null);

  // Groups: indices with member lists (equity) or index derivatives + sectors (F&O).
  useEffect(() => {
    if (!open || groups.length) return;
    if (mode === "equity") {
      loadCatalog().then((gs) => {
        const items = gs.flatMap((g) => g.items).filter((i: CatalogItem) => i.constituents && i.group === "NSE");
        setGroups(items.map((i) => ({ value: i.key, label: i.name, category: i.category })));
      }).catch((e) => setErr(e.message));
    } else {
      foUniverse().then((u) => {
        setGroups([{ value: "__idx", label: "Index derivatives (NIFTY, BANKNIFTY, …)" }, ...u.sectors.map((s) => ({ value: s.sector, label: `${s.sector} (${s.stocks.length})` }))]);
        setAll([...u.indices.map((i) => ({ value: i.symbol, label: i.symbol, sub: i.name })), ...u.sectors.flatMap((s) => s.stocks.map((x) => ({ value: x.symbol, label: x.symbol, sub: x.name })))]);
      }).catch((e) => setErr(e.message));
    }
  }, [open, mode, groups.length]);

  // Rows of the chosen group.
  useEffect(() => {
    if (!open) return;
    let live = true;
    const done = (r: Row[]) => live && setRows(r);
    const bad = (e: Error) => live && setErr(e.message);
    if (mode === "equity") components(group).then(done).catch(bad);
    else foUniverse().then((u) => done(group === "__idx"
      ? u.indices.map((i) => ({ value: i.symbol, label: i.symbol, sub: i.name }))
      : (u.sectors.find((s) => s.sector === group)?.stocks ?? []).map((x) => ({ value: x.symbol, label: x.symbol, sub: x.name })))).catch(bad);
    return () => { live = false; };
  }, [open, mode, group]);

  // Search across the whole market (equity: NIFTY Total Market; F&O: every underlying).
  useEffect(() => {
    if (mode === "equity" && open && q.trim() && !all) components(SEARCH_INDEX).then(setAll).catch(() => setAll([]));
  }, [mode, open, q, all]);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("mousedown", close); document.removeEventListener("keydown", esc); };
  }, [open]);

  const t = q.trim().toUpperCase();
  const shown = useMemo(() => {
    const src = t ? (all ?? rows ?? []) : (rows ?? []);
    const seen = new Set<string>();
    return src.filter((r) => (!t || r.value.includes(t) || (r.sub ?? "").toUpperCase().includes(t)) && !seen.has(r.value) && seen.add(r.value)).slice(0, 400);
  }, [rows, all, t]);

  const toggle = (v: string, on: boolean) => setPicked((p) => {
    if (!multiple) return on ? [v] : [];
    if (!on) return p.filter((x) => x !== v);
    return p.includes(v) || p.length >= max ? p : [...p, v];
  });
  const pickAll = () => setPicked((p) => [...new Set([...p, ...shown.map((r) => r.value)])].slice(0, max));
  const groupLabel = groups.find((g) => g.value === group)?.label ?? group;
  const indexValue = `IDX:${group}`;

  return (
    <div ref={box} className="relative" data-testid={testId}>
      <input type="hidden" name={name} value={picked.join(",")} />
      <div className="flex w-80 max-w-full flex-wrap items-center gap-1 rounded border border-line bg-panel px-1.5 py-1 text-xs">
        {picked.map((v) => (
          <span key={v} className="inline-flex items-center gap-1 rounded bg-sky-600 py-0.5 pl-1.5 font-mono text-[11px] text-white">
            {labelOf(v)}
            <button type="button" aria-label={`Remove ${labelOf(v)}`} onClick={() => toggle(v, false)} className="px-1.5">×</button>
          </span>
        ))}
        <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} aria-haspopup="dialog" data-testid={`${testId}-toggle`}
          className={`rounded px-1.5 py-0.5 text-left ${picked.length ? "text-sky-600" : "flex-1 text-muted"}`}>
          {picked.length ? (multiple ? "Add / change ▾" : "Change ▾") : mode === "fo" ? "Choose F&O underlyings ▾" : indexSelectable ? "Choose an index or its stocks ▾" : "Choose stocks from an index ▾"}
        </button>
      </div>
      {required && <input tabIndex={-1} aria-hidden className="pointer-events-none absolute h-0 w-0 opacity-0" required value={picked.join(",")} onChange={() => {}} />}
      {open && (
        <div role="dialog" aria-label="Choose instruments" className="absolute left-0 z-40 mt-1 flex max-h-[70vh] w-[min(36rem,92vw)] max-sm:fixed max-sm:inset-x-2 max-sm:top-20 max-sm:mt-0 max-sm:w-auto flex-col overflow-hidden rounded-xl border border-line bg-panel shadow-2xl" data-testid={`${testId}-panel`}>
          <div className="flex flex-wrap items-center gap-2 border-b border-line p-2">
            <select value={group} onChange={(e) => { setGroup(e.target.value); setRows(null); setQ(""); }} aria-label={mode === "fo" ? "Group" : "Index"} className="min-w-0 flex-1 rounded border border-line bg-panel px-2 py-1 text-xs" data-testid={`${testId}-group`}>
              {!groups.length && <option value={group}>{groupLabel}</option>}
              {groups.map((g, i) => (
                <option key={g.value} value={g.value}>{g.category && g.category !== groups[i - 1]?.category ? `— ${g.category} — ` : ""}{g.label}</option>
              ))}
            </select>
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search symbol or name" aria-label="Search" className="w-44 rounded border border-line bg-ink px-2 py-1 text-xs" data-testid={`${testId}-search`} />
          </div>
          {err && <p role="alert" className="p-3 text-xs text-rose-600">{err}</p>}
          <div className="min-h-0 flex-1 overflow-y-auto p-1 text-xs">
            {mode === "equity" && indexSelectable && !t && (
              <label className="flex cursor-pointer items-center gap-2 rounded px-2 py-1 font-semibold hover:bg-white/5">
                <input type="checkbox" checked={picked.includes(indexValue)} onChange={(e) => toggle(indexValue, e.target.checked)} />
                {groupLabel} <span className="font-normal text-muted">(the index itself)</span>
              </label>
            )}
            {!rows && !err && <p className="p-3 text-muted">Loading…</p>}
            {rows && multiple && !t && shown.length > 0 && (
              <p className="flex gap-3 px-2 py-1 text-[11px]"><button type="button" onClick={pickAll} className="text-sky-600 hover:underline">Select all{shown.length > max ? ` (first ${max})` : ""}</button><button type="button" onClick={() => setPicked([])} className="text-sky-600 hover:underline">Clear</button><span className="text-muted">{mode === "equity" ? "Components" : "Underlyings"}: {shown.length}</span></p>
            )}
            {shown.map((r) => (
              <label key={r.value} className="flex cursor-pointer items-baseline gap-2 rounded px-2 py-0.5 hover:bg-white/5" data-testid={`${testId}-row`}>
                <input type={multiple ? "checkbox" : "radio"} name={`${testId}-pick`} checked={picked.includes(r.value)} onChange={(e) => toggle(r.value, e.target.checked)} />
                <span className="w-28 shrink-0 font-mono">{r.label}</span><span className="truncate text-muted">{r.sub}</span>
              </label>
            ))}
            {rows && t && !shown.length && <p className="p-3 text-muted">No match for “{q}”.</p>}
          </div>
          <div className="flex items-center justify-between border-t border-line p-2 text-[11px]">
            <span className="text-muted">{picked.length} selected{multiple ? ` (up to ${max})` : ""}</span>
            <button type="button" onClick={() => setOpen(false)} className="rounded bg-sky-600 px-3 py-1 font-medium text-white" data-testid={`${testId}-done`}>Done</button>
          </div>
        </div>
      )}
    </div>
  );
}
