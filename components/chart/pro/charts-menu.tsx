"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { belowMenuPosition } from "@/lib/xchart-pro/popover-position";
import { useAnchoredMenu } from "./use-anchored-menu";
import { GRIDS, MAX_CHARTS, cleanName, gridsFor, nameTaken, newSavedId, type ChartSetup, type GridDef, type GridId, type SavedChart } from "@/lib/xchart-pro/chart-grid";
import type { ChartStore } from "./use-saved-charts";

/** A small picture of a grid: one rectangle per chart, laid out as the grid places them. */
function GridIcon({ g }: { g: GridDef }) {
  const W = 22, H = 16, gap = 1.5;
  const cw = (W - gap * (g.cols - 1)) / g.cols, rh = (H - gap * (g.rows - 1)) / g.rows;
  const parse = (v: string) => { const [a, b] = v.split("/").map((x) => x.trim()); return { start: Number(a) - 1, span: b ? Number(b.replace("span", "").trim()) : 1 }; };
  return (
    <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} aria-hidden className="shrink-0">
      {g.spans.map((s, i) => {
        const c = parse(s.col), r = parse(s.row);
        return <rect key={i} x={c.start * (cw + gap)} y={r.start * (rh + gap)} width={cw * c.span + gap * (c.span - 1)} height={rh * r.span + gap * (r.span - 1)} rx={1.5} className="fill-current opacity-60" />;
      })}
    </svg>
  );
}

const summary = (s: ChartSetup) => `${s.cells.length} chart${s.cells.length > 1 ? "s" : ""} · ${s.cells.map((c) => `${c.symbol.split(":").pop()} ${c.tf}`).join(", ")}`;

/**
 * Charts dropdown: start a new chart, add or delete charts in the layout (side by side, stacked or grids), name and
 * save the arrangement, and reopen or delete saved charts.
 */
export function ChartsMenu({ setup, current, saved, store, onNew, onAdd, onGrid, onOpen, onSave, onDelete }: {
  setup: ChartSetup;
  current: { id: string; name: string } | null;
  saved: SavedChart[];
  store: ChartStore;
  onNew: () => void;
  onAdd: () => void;
  onGrid: (g: GridId) => void;
  onOpen: (c: SavedChart) => void;
  onSave: (id: string, name: string) => Promise<{ ok: boolean; error?: string }>;
  onDelete: (c: SavedChart) => void;
}) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState<string | null>(null);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const down = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    const key = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", down);
    document.addEventListener("keydown", key);
    return () => { document.removeEventListener("mousedown", down); document.removeEventListener("keydown", key); };
  }, [open]);

  const closeMenu = useCallback(() => setOpen(false), []);
  const { pos, anchorTo } = useAnchoredMenu(open, ref, belowMenuPosition, closeMenu);
  const toggle = (e: React.MouseEvent<HTMLButtonElement>) => {
    if (!open) { setName(current?.name ?? ""); setError(null); setConfirm(null); anchorTo(e.currentTarget); }
    setOpen((v) => !v);
  };

  const save = async (asNew: boolean) => {
    const n = cleanName(name);
    if (!n) return setError("Enter a name (1 to 60 characters, no < or >).");
    const id = !asNew && current ? current.id : newSavedId();
    if (nameTaken(saved, n, id)) return setError(`A saved chart named "${n}" already exists.`);
    setBusy(true);
    const r = await onSave(id, n);
    setBusy(false);
    if (r.ok) { setError(null); setOpen(false); } else setError(r.error ?? "Could not save.");
  };

  const count = setup.cells.length;
  const btn = "flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-xs hover:bg-white/[0.06] disabled:cursor-not-allowed disabled:opacity-40";

  return (
    <div ref={ref} className="relative">
      <button onClick={toggle} aria-haspopup="menu" aria-expanded={open} title="Charts: new, add, layout, save and open" className="flex h-8 max-w-[22ch] items-center gap-1.5 rounded-md border border-line px-2.5 text-xs font-medium hover:border-white/20 hover:bg-white/5">
        <GridIcon g={GRIDS.find((g) => g.id === setup.grid) ?? GRIDS[0]} />
        <span className="truncate">{current?.name ?? (count > 1 ? `${count} charts` : "Charts")}</span>
        <span aria-hidden className="text-muted">▾</span>
      </button>
      {open && pos && (
        <div role="menu" aria-label="Charts" style={pos} className="fixed z-40 w-80 max-w-[calc(100vw-16px)] overflow-y-auto overscroll-contain rounded-xl border border-line bg-panel shadow-2xl">
          <div className="flex items-center gap-2 border-b border-line px-3 py-2">
            <span className="text-xs font-semibold">Charts</span>
            <span className="ml-auto text-[10px] text-muted">{store === "account" ? "Saved to your account" : "Saved in this browser only"}</span>
          </div>
          <div className="p-1">
            <button role="menuitem" className={btn} onClick={() => { onNew(); setOpen(false); }}>＋ New chart <span className="ml-auto text-[10px] text-muted">single, unsaved</span></button>
            <button role="menuitem" className={btn} disabled={count >= MAX_CHARTS} onClick={onAdd}>⊞ Add chart to this layout <span className="ml-auto text-[10px] text-muted">{count}/{MAX_CHARTS}</span></button>
          </div>
          {count > 1 && (
            <div className="border-t border-line p-2">
              <p className="px-1 pb-1 text-[10px] uppercase tracking-wider text-muted">Layout for {count} charts</p>
              <div className="flex flex-wrap gap-1">
                {gridsFor(count).map((g) => (
                  <button key={g.id} onClick={() => onGrid(g.id)} aria-pressed={setup.grid === g.id} title={g.label}
                    className={`flex items-center gap-1.5 rounded-md border px-2 py-1 text-[11px] ${setup.grid === g.id ? "border-accent/60 bg-accent/10 text-accent" : "border-line text-soft hover:bg-white/5"}`}>
                    <GridIcon g={g} />{g.label}
                  </button>
                ))}
              </div>
              <p className="px-1 pt-1 text-[10px] text-muted">Delete a chart with the ✕ on its header.</p>
            </div>
          )}
          <div className="border-t border-line p-2">
            <label htmlFor="xpro-chart-name" className="px-1 text-[10px] uppercase tracking-wider text-muted">Name</label>
            <input id="xpro-chart-name" value={name} maxLength={60} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === "Enter" && void save(!current)}
              placeholder="e.g. Nifty and Bank Nifty daily" className="mt-1 h-8 w-full rounded-md border border-line bg-ink px-2 text-xs text-soft" />
            {error && <p role="alert" className="mt-1 text-[11px] text-down">{error}</p>}
            <div className="mt-1.5 flex gap-1.5">
              {current && <button disabled={busy} onClick={() => save(false)} className="h-7 flex-1 rounded-md bg-accent/15 text-xs font-medium text-accent hover:bg-accent/25 disabled:opacity-50">Save “{current.name.length > 16 ? `${current.name.slice(0, 15)}…` : current.name}”</button>}
              <button disabled={busy} onClick={() => save(true)} className="h-7 flex-1 rounded-md border border-line text-xs font-medium hover:bg-white/5 disabled:opacity-50">{current ? "Save as new" : "Save"}</button>
            </div>
          </div>
          <div className="max-h-64 overflow-y-auto border-t border-line p-1">
            <p className="px-1.5 pb-1 pt-1 text-[10px] uppercase tracking-wider text-muted">Saved charts ({saved.length})</p>
            {!saved.length && <p className="px-2.5 pb-2 text-[11px] text-muted">No saved charts yet. Name this one above and save it.</p>}
            {saved.map((c) => (
              <div key={c.id} className={`group flex items-center gap-1 rounded-md ${current?.id === c.id ? "bg-accent/10" : ""}`}>
                <button role="menuitem" onClick={() => { onOpen(c); setOpen(false); }} className="min-w-0 flex-1 px-2.5 py-1.5 text-left text-xs hover:bg-white/[0.06]">
                  <span className="block truncate font-medium text-soft">{c.name}</span>
                  <span className="block truncate text-[10px] text-muted">{summary(c.setup)}</span>
                </button>
                {confirm === c.id ? (
                  <button onClick={() => { onDelete(c); setConfirm(null); }} className="mr-1 h-6 rounded-md bg-down/15 px-2 text-[11px] font-medium text-down">Delete?</button>
                ) : (
                  <button onClick={() => setConfirm(c.id)} aria-label={`Delete saved chart ${c.name}`} title="Delete this saved chart" className="mr-1 h-6 w-6 rounded-md text-muted hover:bg-white/5 hover:text-down">✕</button>
                )}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
