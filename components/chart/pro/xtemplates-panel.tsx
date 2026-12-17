"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  DEFAULT_PARTS, MAX_TEMPLATES, MTF_TEMPLATE, addTemplate, captureTemplate, exportTemplates, parseImport, parseStore, renameTemplate, resolveTemplate,
  type Applied, type CaptureParts, type WorkspaceState, type WorkspaceTemplate,
} from "@/lib/xchart-pro/templates/xtemplates";
import { GRID_BY_ID } from "@/lib/xchart-pro/chart-grid";

export const TEMPLATE_STORE = "txp.xpro.workspaceTemplates.v1";
const SLATE = "#64748B";

const PART_LABELS: [keyof CaptureParts, string, string][] = [
  ["chartType", "Chart type", "candles, Heikin Ashi, Renko… and its settings"],
  ["timeframe", "Timeframe", "off: the template keeps whatever timeframe you are on"],
  ["indicators", "Main chart indicators", "with their inputs, colours and precision"],
  ["layout", "Multi-chart layout", "the grid and the other charts (same instrument is stored as “main”)"],
  ["link", "Symbol and crosshair linking", ""],
  ["quick", "Quick toolbar arrangement", ""],
  ["drawStyles", "Default drawing styles", "the per-tool styles saved with “Save style as default”"],
];

function loadStore(tools: ReadonlySet<string>): WorkspaceTemplate[] {
  try { return parseStore(JSON.parse(localStorage.getItem(TEMPLATE_STORE) ?? "[]"), tools); } catch { return []; }
}

/** What a template sets, in one line. */
function contents(t: WorkspaceTemplate): string {
  const out: string[] = [];
  if (t.main.style) out.push(t.main.style);
  if (t.main.tf) out.push(t.main.tf);
  if (t.main.indicators) out.push(`${t.main.indicators.length} indicator${t.main.indicators.length === 1 ? "" : "s"}`);
  if (t.layout) out.push(t.layout.cells.length ? `${t.layout.cells.length + 1} charts (${GRID_BY_ID[t.layout.grid].label})` : "single chart");
  if (t.link) out.push(t.link.symbol || t.link.crosshair ? `linked ${[t.link.symbol && "symbol", t.link.crosshair && "crosshair"].filter(Boolean).join(" + ")}` : "linking off");
  if (t.quick) out.push("quick toolbar");
  if (t.drawStyles) out.push(`${Object.keys(t.drawStyles).length} drawing styles`);
  return out.join(" · ") || "—";
}

/**
 * XTemplates (B.67): save the current workspace as a named, versioned template, preview what applying one would
 * change, apply it, and move templates between browsers as validated JSON. Templates live in this browser only.
 */
export function XTemplatesPanel({ state, tools, onApply, onClose }: {
  state: WorkspaceState;
  tools: ReadonlySet<string>;
  /** Returns an error message when the template cannot be applied to this instrument. */
  onApply(a: Applied, name: string): string | null;
  onClose(): void;
}) {
  const [list, setList] = useState<WorkspaceTemplate[]>([]);
  const listRef = useRef<WorkspaceTemplate[]>([]);
  const [busy, setBusy] = useState(false);
  const [name, setName] = useState("");
  const [desc, setDesc] = useState("");
  const [parts, setParts] = useState<CaptureParts>(DEFAULT_PARTS);
  const [replace, setReplace] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string; detail?: string[] } | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [confirmDel, setConfirmDel] = useState<string | null>(null);
  const file = useRef<HTMLInputElement>(null);

  useEffect(() => { Promise.resolve().then(() => { listRef.current = loadStore(tools); setList(listRef.current); }); }, [tools]);

  const save = (next: WorkspaceTemplate[]) => {
    try {
      localStorage.setItem(TEMPLATE_STORE, JSON.stringify(next));
      listRef.current = next;
      setList(next);
      return true;
    } catch {
      setMsg({ ok: false, text: "Browser storage refused the write (full or blocked). Export and delete older templates." });
      return false;
    }
  };

  const all = useMemo(() => [MTF_TEMPLATE, ...list], [list]);
  const previewT = all.find((t) => t.id === preview) ?? null;
  const resolved = useMemo(() => (previewT ? resolveTemplate(previewT, state) : null), [previewT, state]);

  const create = () => {
    if (busy) return;
    const r = captureTemplate(state, { name, description: desc }, parts, tools);
    if (!r.ok) return setMsg({ ok: false, text: "Could not save the template.", detail: r.errors });
    const s = addTemplate(listRef.current, r.template, replace);
    if (!s.ok) return setMsg({ ok: false, text: s.error });
    if (save(s.list)) { setMsg({ ok: true, text: `Saved “${r.template.name}”.`, detail: r.warnings }); setName(""); setDesc(""); setReplace(false); }
  };

  const download = (fname: string, data: unknown) => {
    const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 1)], { type: "application/json" }));
    const a = document.createElement("a");
    a.href = url; a.download = fname; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  const slug = (s: string) => s.replace(/[^A-Za-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "template";

  const importFile = async (f: File | undefined) => {
    if (!f || busy) return;
    setBusy(true);
    try {
      if (f.size > 2_000_000) { setMsg({ ok: false, text: "File is larger than 2 MB; not an XChart template export." }); return; }
      const r = parseImport(await f.text(), tools);
      let next = listRef.current, added = 0;
      const rejected = [...r.rejected];
      for (const t of r.templates) {
        let cand = t, s = addTemplate(next, cand);
        if (!s.ok && /already exists/.test(s.error)) { cand = { ...t, name: `${t.name.slice(0, 50)} (imported)` }; s = addTemplate(next, cand); }
        if (s.ok) { next = s.list; added++; } else rejected.push(`“${t.name}”: ${s.error}`);
      }
      if (added && !save(next)) return;
      setMsg({
        ok: added > 0,
        text: `Imported ${added} template${added === 1 ? "" : "s"}${r.migrated ? ` (${r.migrated} converted from an older format)` : ""}${rejected.length ? `; ${rejected.length} rejected` : ""}.`,
        detail: [...rejected.map((x) => `Rejected ${x}`), ...r.warnings],
      });
    } finally {
      setBusy(false);
      if (file.current) file.current.value = "";
    }
  };

  const inp = "h-8 rounded-md border border-line bg-ink px-2 text-xs text-soft";
  const btn = "h-8 rounded-md border border-line px-2.5 text-xs font-medium hover:bg-white/5 disabled:cursor-not-allowed disabled:opacity-40";

  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/60 p-2 sm:p-4" onClick={onClose}>
      <div role="dialog" aria-modal="true" aria-label="XTemplates workspace templates" data-testid="xtemplates-panel" onClick={(e) => e.stopPropagation()}
        className="flex max-h-[92vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-line bg-panel shadow-2xl">
        <div className="flex items-start gap-3 border-b border-line px-4 py-3">
          <div className="min-w-0 flex-1">
            <h2 className="text-base font-semibold"><span style={{ color: SLATE }} className="dark:text-slate-300">XTemplates</span> workspace templates</h2>
            <p className="text-xs text-muted">Save the chart type, indicators, multi-chart layout and linking as a named template, then apply it to any instrument. Templates are checked when loaded and carry a format version. They are kept in this browser; use Export to move them.</p>
          </div>
          <button onClick={onClose} aria-label="Close" className="grid h-8 w-8 place-items-center rounded-md text-muted hover:bg-white/[0.06] hover:text-white">✕</button>
        </div>
        <div className="min-h-0 flex-1 space-y-3 overflow-auto p-4 text-xs">
          <section data-testid="xtemplates-save" className="space-y-2 rounded-md border border-line p-2">
            <p className="font-medium text-soft">Save this workspace <span className="font-normal text-muted">· {state.symbol} · {state.tf} · {state.style} · {state.indicators.length} indicators · {state.setup.cells.length} chart{state.setup.cells.length === 1 ? "" : "s"}</span></p>
            <div className="flex flex-wrap gap-2">
              <input aria-label="Template name" placeholder="Name, e.g. Swing daily + weekly" maxLength={60} className={`${inp} w-60`} value={name} onChange={(e) => setName(e.target.value)} />
              <input aria-label="Template description" placeholder="Description (optional)" maxLength={300} className={`${inp} min-w-0 flex-1`} value={desc} onChange={(e) => setDesc(e.target.value)} />
            </div>
            <fieldset className="grid gap-x-4 gap-y-1 sm:grid-cols-2">
              <legend className="mb-1 text-[10px] uppercase tracking-wider text-muted">Include</legend>
              {PART_LABELS.map(([k, label, hint]) => (
                <label key={k} className="flex items-start gap-2">
                  <input type="checkbox" className="mt-0.5" checked={parts[k]} onChange={(e) => setParts((p) => ({ ...p, [k]: e.target.checked }))} />
                  <span><span className="text-soft">{label}</span>{hint && <span className="block text-[10px] text-muted">{hint}</span>}</span>
                </label>
              ))}
            </fieldset>
            <div className="flex flex-wrap items-center gap-2">
              <button className={btn} style={{ borderColor: SLATE }} onClick={create} disabled={busy || !name.trim()}>Save template</button>
              <label className="flex items-center gap-1.5 text-muted"><input type="checkbox" checked={replace} onChange={(e) => setReplace(e.target.checked)} />Replace a template with the same name</label>
              <span className="ml-auto text-muted">{list.length}/{MAX_TEMPLATES} saved</span>
            </div>
          </section>

          {msg && (
            <div role={msg.ok ? "status" : "alert"} data-testid="xtemplates-msg" className={`rounded-md border px-2 py-1.5 ${msg.ok ? "border-up/40 text-up" : "border-down/40 text-down"}`}>
              {msg.text}
              {msg.detail && msg.detail.length > 0 && <ul className="mt-1 list-disc pl-4 text-[11px] text-muted">{msg.detail.slice(0, 12).map((d, i) => <li key={i}>{d}</li>)}</ul>}
            </div>
          )}

          <section data-testid="xtemplates-list" className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <p className="font-medium text-soft">Templates</p>
              <span className="ml-auto" />
              <button className={btn} onClick={() => file.current?.click()} disabled={busy}>{busy ? "Importing…" : "Import"}</button>
              <button className={btn} onClick={() => download(`xchart-templates-${new Date().toISOString().slice(0, 10)}.json`, exportTemplates(list))} disabled={!list.length}>Export all</button>
              <input ref={file} type="file" accept="application/json,.json" className="hidden" aria-label="Import templates file" onChange={(e) => importFile(e.target.files?.[0])} />
            </div>
            {all.map((t) => {
              const builtin = t.id === MTF_TEMPLATE.id;
              return (
                <div key={t.id} data-testid={`xtemplate-${t.id}`} className={`rounded-md border p-2 ${preview === t.id ? "border-white/25 bg-white/[0.03]" : "border-line"}`}>
                  <div className="flex flex-wrap items-center gap-2">
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-medium text-soft">{t.name}{builtin && <span className="ml-1.5 rounded px-1 py-0.5 text-[10px] font-normal" style={{ color: SLATE, border: `1px solid ${SLATE}` }}>built-in</span>}</p>
                      {t.description && <p className="text-[11px] text-muted">{t.description}</p>}
                      <p className="text-[10px] text-muted">{contents(t)}</p>
                    </div>
                    <button className={btn} onClick={() => setPreview(preview === t.id ? null : t.id)} aria-expanded={preview === t.id}>Preview & apply</button>
                    {!builtin && <button className={btn} onClick={() => setRenaming(renaming === t.id ? null : t.id)} disabled={busy}>Rename</button>}
                    <button className={btn} onClick={() => download(`xchart-template-${slug(t.name)}.json`, t)}>Export</button>
                    {!builtin && (confirmDel === t.id
                      ? <button className={`${btn} text-down`} onClick={() => { if (save(listRef.current.filter((x) => x.id !== t.id))) { setConfirmDel(null); if (preview === t.id) setPreview(null); } }}>Delete?</button>
                      : <button className={btn} onClick={() => setConfirmDel(t.id)} aria-label={`Delete template ${t.name}`}>Delete</button>)}
                  </div>
                  {renaming === t.id && !builtin && (
                    <RenameRow key={t.id} t={t} onSave={(n, d) => {
                      const r = renameTemplate(listRef.current, t.id, n, d);
                      if (!r.ok) return setMsg({ ok: false, text: r.error });
                      if (save(r.list)) { setRenaming(null); setMsg({ ok: true, text: "Template renamed." }); }
                    }} />
                  )}
                  {preview === t.id && resolved && (
                    <div data-testid="xtemplates-preview" className="mt-2 space-y-1.5 border-t border-line pt-2">
                      <p className="text-muted">Applying to <span className="text-soft">{state.symbol}</span> would change:</p>
                      {resolved.changes.length
                        ? <ul className="list-disc pl-4 text-soft">{resolved.changes.map((c, i) => <li key={i}>{c}</li>)}</ul>
                        : <p className="text-soft">Nothing; the workspace already matches this template.</p>}
                      <div className="flex gap-2">
                        <button className={btn} style={{ borderColor: SLATE }} disabled={!resolved.changes.length} onClick={() => { const err = onApply(resolved, t.name); if (err) setMsg({ ok: false, text: err }); }}>Apply</button>
                        <button className={btn} onClick={() => setPreview(null)}>Cancel</button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
            {!list.length && <p className="px-1 text-muted">No saved templates yet. Name this workspace above and save it.</p>}
          </section>
          <p className="text-[10px] text-muted">Drawings and analytical panels are not part of a template: drawings belong to an instrument, and templates are meant to be applied to any instrument. Freeze a chart with XFreeze to keep its drawings and values.</p>
        </div>
      </div>
    </div>
  );
}

function RenameRow({ t, onSave }: { t: WorkspaceTemplate; onSave(name: string, description: string): void }) {
  const [n, setN] = useState(t.name);
  const [d, setD] = useState(t.description);
  return (
    <div className="mt-2 flex flex-wrap gap-2">
      <input aria-label="New template name" maxLength={60} className="h-7 w-56 rounded-md border border-line bg-ink px-2 text-xs text-soft" value={n} onChange={(e) => setN(e.target.value)} />
      <input aria-label="New template description" maxLength={300} className="h-7 min-w-0 flex-1 rounded-md border border-line bg-ink px-2 text-xs text-soft" value={d} onChange={(e) => setD(e.target.value)} />
      <button className="h-7 rounded-md border border-line px-2.5 text-xs hover:bg-white/5 disabled:opacity-40" disabled={n === t.name && d === t.description} onClick={() => onSave(n, d)}>Save</button>
    </div>
  );
}
