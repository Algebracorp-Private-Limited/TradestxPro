"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { PriceChart, type ActiveIndicator, type ChartStyle } from "../price-chart";
import { ALL_VISIBLE } from "@/lib/ta/indicator-settings";
import type { Bar } from "@/lib/ta/catalog";
import type { DrawingInstance } from "@/lib/xchart-pro/instance";
import { fmtPrice } from "../engine";
import {
  MAX_SNAPSHOTS, addToStore, compareWithLive, freezeChart, parseBundles, relabel, verifyBundle,
  type FrozenBundle, type LiveComparison, type Verification,
} from "@/lib/xchart-pro/freeze/xfreeze";

const STORE = "txp.xpro.freeze.v1";
const SLATE = "#475569";

export type FreezeLive = {
  symbol: string; timeframe: string; style: string; typeSettings?: Record<string, unknown>; bars: Bar[]; source: string; name: string; delayed: string | null; intraday: boolean;
  replay: boolean; indicators: ActiveIndicator[]; drawings: DrawingInstance[]; modules: string[]; ready: boolean;
};

const split = (s: string) => { const i = s.indexOf(":"); return i > 0 ? { exchange: s.slice(0, i), symbol: s.slice(i + 1) } : { exchange: "", symbol: s }; };
const when = (t: number, intraday: boolean) => new Date(t * 1000).toLocaleString("en-IN", intraday ? { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" } : { dateStyle: "medium", timeZone: "Asia/Kolkata" });
const created = (ms: number) => new Date(ms).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" });
const v = (x: number | null | undefined) => (x === null || x === undefined || !Number.isFinite(x) ? "—" : fmtPrice(x));

function loadStore(): FrozenBundle[] {
  try { return parseBundles(JSON.parse(localStorage.getItem(STORE) ?? "[]")).bundles; } catch { return []; }
}

/** XFreeze (B.66): freeze the chart into a hashed, immutable snapshot; reopen it with checks; compare it with live data. */
export function XFreezePanel({ live, onClose }: { live: FreezeLive; onClose(): void }) {
  const [list, setList] = useState<FrozenBundle[]>([]);
  const [label, setLabel] = useState("");
  const [note, setNote] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const [check, setCheck] = useState<{ id: string; v: Verification } | null>(null);
  const [cmp, setCmp] = useState<{ id: string; c: LiveComparison } | null>(null);
  const file = useRef<HTMLInputElement>(null);
  // The latest list, so an asynchronous freeze or import commits against it rather than the list it started from.
  const listRef = useRef<FrozenBundle[]>([]);
  useEffect(() => { Promise.resolve().then(() => { listRef.current = loadStore(); setList(listRef.current); }); }, []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    globalThis.addEventListener("keydown", onKey);
    return () => globalThis.removeEventListener("keydown", onKey);
  }, [onClose]);
  const save = (next: FrozenBundle[]) => {
    try { localStorage.setItem(STORE, JSON.stringify(next)); listRef.current = next; setList(next); return true; } catch { setMsg({ ok: false, text: "Browser storage refused the write (full or blocked). Export and delete older snapshots." }); return false; }
  };
  const open = useMemo(() => list.find((b) => b.id === openId) ?? null, [list, openId]);
  const liveRef = useMemo(() => ({ ...split(live.symbol), timeframe: live.timeframe, bars: live.bars, indicators: live.indicators, drawings: live.drawings }), [live.symbol, live.timeframe, live.bars, live.indicators, live.drawings]);

  // Reopening verifies the bundle; comparison runs against whatever the live chart shows now.
  useEffect(() => {
    if (!open) return;
    let gone = false;
    verifyBundle(open).then((r) => { if (!gone) setCheck({ id: open.id, v: r }); });
    compareWithLive(open, liveRef).then((r) => { if (!gone) setCmp({ id: open.id, c: r }); });
    return () => { gone = true; };
  }, [open, liveRef]);

  const freeze = async () => {
    if (busy || !live.ready || !live.bars.length) return;
    setBusy(true); setMsg(null);
    try {
      const b = await freezeChart({
        ...split(live.symbol), timeframe: live.timeframe, style: live.style, typeSettings: live.typeSettings, bars: live.bars, source: live.source, name: live.name, delayed: live.delayed,
        intraday: live.intraday, indicators: live.indicators.map((i) => ({ uid: i.uid, id: i.id, params: i.params })), drawings: live.drawings, replay: live.replay,
        modules: live.modules, createdAt: Date.now(),
      }, { label: label.trim() || `${split(live.symbol).symbol} ${live.timeframe}`, note: note.trim() });
      const r = addToStore(listRef.current, b);
      if (!r.ok) setMsg({ ok: false, text: r.error });
      else if (save(r.list)) { setMsg({ ok: true, text: `Frozen ${b.bars.length} bars as of ${when(b.snapshot.asOf, live.intraday)} · hash ${b.hash.slice(0, 12)}…` }); setLabel(""); setNote(""); setOpenId(b.id); }
    } catch (e) { setMsg({ ok: false, text: (e as Error).message }); }
    setBusy(false);
  };
  const remove = (id: string) => { if (busy) return; if (save(listRef.current.filter((b) => b.id !== id)) && openId === id) setOpenId(null); };
  const exportOne = (b: FrozenBundle) => {
    const url = URL.createObjectURL(new Blob([JSON.stringify(b, null, 1)], { type: "application/json" }));
    const a = document.createElement("a");
    a.href = url; a.download = `xfreeze-${b.snapshot.instrument.symbol.replace(/[^A-Za-z0-9]+/g, "-")}-${b.id}.json`; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  const importFile = async (f: File | undefined) => {
    if (!f || busy) return;
    setMsg(null);
    if (f.size > 3_000_000) { setMsg({ ok: false, text: "File too large for a snapshot." }); return; }
    setBusy(true);
    try {
      const { bundles, rejected } = parseBundles(JSON.parse(await f.text()));
      const ok: FrozenBundle[] = [];
      const failed = [...rejected];
      for (const b of bundles) {
        const r = await verifyBundle(b);
        if (!r.hashOk || !r.checksumOk) { failed.push("hash or bar checksum does not match its content"); continue; }
        if (r.contract.length) { failed.push(`snapshot contract: ${r.contract[0]}`); continue; }
        ok.push(b);
      }
      let next = listRef.current, added = 0;
      for (const b of ok) {
        const s = addToStore(next, b);
        if (s.ok) { if (s.list !== next) added++; next = s.list; } else failed.push(s.error);
      }
      if (added) save(next);
      setMsg({ ok: !failed.length, text: `${added} snapshot${added === 1 ? "" : "s"} imported${failed.length ? `; ${failed.length} rejected (${failed[0]})` : ""}.` });
    } catch { setMsg({ ok: false, text: "Not a valid JSON file." }); }
    setBusy(false);
    if (file.current) file.current.value = "";
  };

  const frozenIndicators = useMemo<ActiveIndicator[]>(() => (open ? open.studies.filter((s) => !s.error).map((s) => ({ uid: s.uid, id: s.id, params: { ...s.params }, styles: {}, fills: {}, visibility: ALL_VISIBLE, scaleLabels: true, statusValues: true, statusInputs: true })) : []), [open]);
  const frozenBars = useMemo(() => (open ? open.bars.map((b) => ({ ...b })) : []), [open]);
  const ver = check && open && check.id === open.id ? check.v : null;
  const c = cmp && open && cmp.id === open.id ? cmp.c : null;
  const btn = "h-7 rounded-md border border-line px-2.5 hover:border-accent disabled:opacity-40";
  const inp = "h-7 rounded-md border border-line bg-panel-2 px-1.5 text-xs";
  const badge = (ok: boolean, text: string) => <span className={`rounded px-1.5 py-0.5 ${ok ? "bg-up/15 text-up" : "bg-down/15 text-down"}`}>{ok ? "✓" : "✗"} {text}</span>;
  const reproduced = ver ? ver.studies.filter((s) => s.status === "reproduced").length : 0;

  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/60 p-2 sm:p-4" onClick={onClose}>
      <div role="dialog" aria-modal="true" aria-label="XFreeze snapshots" data-testid="xfreeze-panel" onClick={(e) => e.stopPropagation()}
        className="flex max-h-[92vh] w-full max-w-6xl flex-col overflow-hidden rounded-2xl border border-line bg-panel shadow-2xl">
        <div className="flex items-start gap-3 border-b border-line px-4 py-3">
          <div className="min-w-0 flex-1">
            <h2 className="text-base font-semibold"><span style={{ color: SLATE }} className="dark:text-slate-300">XFreeze</span> analytical snapshots</h2>
            <p className="text-xs text-muted">Freeze what the chart shows now (bars, chart type, indicators and drawings) into a hashed snapshot that cannot change. Reopen it later to check that it reproduces the same values, and compare it with the live chart.</p>
          </div>
          <button onClick={onClose} aria-label="Close" className="grid h-8 w-8 place-items-center rounded-md text-muted hover:bg-white/[0.06] hover:text-white">✕</button>
        </div>
        <div className="min-h-0 flex-1 space-y-3 overflow-auto p-4 text-xs">
          <section data-testid="xfreeze-new" className="space-y-1.5 rounded-md border border-line p-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-medium text-soft">Freeze now</span>
              <span className="text-muted">{live.symbol} · {live.timeframe} · {live.bars.length} bars{live.replay ? " · replay (bars end at the cursor)" : ""} · {live.indicators.length} indicators · {live.drawings.length} drawings</span>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <input aria-label="Snapshot label" placeholder="Label (optional)" maxLength={80} className={`${inp} w-48`} value={label} onChange={(e) => setLabel(e.target.value)} />
              <input aria-label="Snapshot note" placeholder="Note (optional)" maxLength={500} className={`${inp} min-w-0 flex-1 sm:w-72 sm:flex-none`} value={note} onChange={(e) => setNote(e.target.value)} />
              <button className={btn} style={{ borderColor: SLATE }} onClick={freeze} disabled={busy || !live.ready || !live.bars.length}>{busy ? "Freezing…" : "Freeze chart"}</button>
              <button className={btn} onClick={() => file.current?.click()} disabled={busy}>Import snapshot</button>
              <input ref={file} type="file" accept="application/json,.json" className="hidden" aria-label="Import snapshot file" onChange={(e) => importFile(e.target.files?.[0])} />
              <span className="text-muted">{list.length} / {MAX_SNAPSHOTS} kept in this browser</span>
            </div>
            {msg && <p data-testid="xfreeze-msg" className={msg.ok ? "text-up" : "text-down"}>{msg.text}</p>}
            {live.modules.length > 0 && <p className="text-muted">Also switched on: {live.modules.join(", ")}. These are recorded by name only; their outputs are not frozen.</p>}
          </section>

          <section data-testid="xfreeze-list" className="space-y-1">
            <div className="font-medium text-soft">Snapshots</div>
            {!list.length ? <p className="text-soft">No snapshots yet. Freeze the chart to keep an exact record of it.</p> : (
              <div className="overflow-x-auto"><table className="w-full min-w-[640px] whitespace-nowrap">
                <thead><tr className="text-left text-muted"><th className="py-1 pr-2 font-normal">Label</th><th className="px-2 font-normal">Instrument</th><th className="px-2 font-normal">As of</th><th className="px-2 font-normal">Frozen</th><th className="px-2 text-right font-normal">Bars</th><th className="px-2 font-normal">Hash</th><th className="px-2 font-normal"></th></tr></thead>
                <tbody>{list.map((b) => (
                  <tr key={b.id} className={`border-t border-line ${b.id === openId ? "bg-white/[0.04]" : ""}`}>
                    <td className="max-w-[14rem] truncate py-0.5 pr-2" title={b.meta.note || undefined}>{b.meta.label || "—"}</td>
                    <td className="px-2">{b.snapshot.instrument.exchange}:{b.snapshot.instrument.symbol} · {b.snapshot.chart.timeframe}</td>
                    <td className="px-2 tabular-nums">{when(b.snapshot.asOf, b.context.intraday)}</td>
                    <td className="px-2 tabular-nums">{created(b.snapshot.createdAt)}</td>
                    <td className="px-2 text-right tabular-nums">{b.bars.length}</td>
                    <td className="px-2 font-mono">{b.hash.slice(0, 12)}</td>
                    <td className="space-x-1 px-2 text-right">
                      <button className={btn} onClick={() => setOpenId(b.id === openId ? null : b.id)}>{b.id === openId ? "Close" : "Open"}</button>
                      <button className={btn} onClick={() => exportOne(b)}>Export</button>
                      <button className={btn} onClick={() => remove(b.id)} disabled={busy} aria-label={`Delete snapshot ${b.meta.label}`}>Delete</button>
                    </td>
                  </tr>
                ))}</tbody>
              </table></div>
            )}
          </section>

          {open && (
            <section data-testid="xfreeze-open" className="space-y-2 rounded-md border-2 border-dashed p-2" style={{ borderColor: SLATE }}>
              <div className="flex flex-wrap items-center gap-2">
                <span className="rounded px-1.5 py-0.5 font-semibold text-white" style={{ background: SLATE }}>FROZEN</span>
                <span className="font-medium">{open.meta.label || open.id}</span>
                <span className="text-muted">{open.snapshot.instrument.exchange}:{open.snapshot.instrument.symbol} · {open.snapshot.chart.timeframe} · as of {when(open.snapshot.asOf, open.context.intraday)} · source {open.context.source}{open.context.delayed ? ` (${open.context.delayed})` : ""}{open.context.replay ? " · taken in replay" : ""}</span>
              </div>
              {open.meta.note && <p className="text-soft">{open.meta.note}</p>}
              <div data-testid="xfreeze-verify" className="flex flex-wrap gap-1.5">
                {!ver ? <span className="text-muted">Checking…</span> : (<>
                  {badge(ver.hashOk, "SHA-256 matches content")}
                  {badge(ver.checksumOk, "Bar checksum matches")}
                  {badge(!ver.contract.length, ver.contract.length ? `Contract: ${ver.contract[0]}` : "Snapshot contract valid")}
                  {badge(reproduced === ver.studies.length, `${reproduced} of ${ver.studies.length} indicator outputs reproduced`)}
                </>)}
              </div>
              <div className="h-64 overflow-hidden rounded-md border border-line sm:h-80">
                <PriceChart bars={frozenBars} style={open.snapshot.chart.style as ChartStyle} indicators={frozenIndicators} typeSettings={open.chartSettings ?? undefined} tf={open.snapshot.chart.timeframe} intraday={open.context.intraday} className="h-full" />
              </div>
              <p className="text-muted">The frozen chart is drawn from the stored bars and indicator parameters. It does not update. {open.snapshot.drawings.length} drawing{open.snapshot.drawings.length === 1 ? " is" : "s are"} stored with it{open.snapshot.drawings.length ? ` (${[...new Set(open.snapshot.drawings.map((d) => d.tool))].join(", ")})` : ""}. Indicator colours are not frozen.{open.truncated ? ` The chart had ${open.truncated} more older bars than the ${open.bars.length} kept.` : ""}</p>

              <div data-testid="xfreeze-values" className="overflow-x-auto"><table className="w-full min-w-[560px] whitespace-nowrap">
                <thead><tr className="text-left text-muted"><th className="py-1 pr-2 font-normal">Indicator output</th><th className="px-2 text-right font-normal">Frozen value</th><th className="px-2 text-right font-normal">Live (bars to as-of)</th><th className="px-2 text-right font-normal">Difference</th><th className="px-2 font-normal">Reopened</th></tr></thead>
                <tbody>{open.studies.flatMap((s) => s.error ? [<tr key={s.uid} className="border-t border-line"><td className="py-0.5 pr-2">{s.name}</td><td colSpan={4} className="px-2 text-down">{s.error}</td></tr>] : s.outputs.map((o) => {
                  const cs = c?.studies.find((x) => x.uid === s.uid && x.key === o.key);
                  const vs = ver?.studies.find((x) => x.uid === s.uid && x.key === o.key);
                  return (
                    <tr key={`${s.uid}-${o.key}`} className="border-t border-line">
                      <td className="py-0.5 pr-2">{s.name} · {o.label}</td>
                      <td className="px-2 text-right tabular-nums">{v(o.last)}</td>
                      <td className="px-2 text-right tabular-nums">{c?.sameInstrument ? v(cs?.live) : "—"}</td>
                      <td className="px-2 text-right tabular-nums">{c?.sameInstrument ? (cs?.diff === 0 ? "0" : v(cs?.diff)) : "—"}</td>
                      <td className="px-2">{vs ? (vs.status === "reproduced" ? "identical" : vs.status) : "…"}</td>
                    </tr>
                  );
                }))}</tbody>
              </table></div>

              <div data-testid="xfreeze-compare" className="space-y-1 rounded-md border border-line p-2">
                <div className="font-medium text-soft">Compared with the live chart</div>
                {!c ? <p className="text-muted">Comparing…</p> : !c.sameInstrument ? (
                  <p className="text-soft">The live chart shows {live.symbol} · {live.timeframe}. Open {open.snapshot.instrument.exchange}:{open.snapshot.instrument.symbol} on {open.snapshot.chart.timeframe} to compare prices and values.</p>
                ) : (<>
                  <div className="grid gap-2 sm:grid-cols-4">
                    {[
                      ["Frozen close", v(c.frozenClose)],
                      ["Live close", v(c.liveClose)],
                      ["Change since freeze", c.change === null ? "—" : `${c.change >= 0 ? "+" : ""}${fmtPrice(c.change)} (${c.changePct === null ? "—" : `${c.changePct >= 0 ? "+" : ""}${c.changePct.toFixed(2)}%`})`],
                      ["Bars after as-of", String(c.newBars)],
                    ].map(([k, x]) => <div key={k} className="rounded-md border border-line p-2"><div className="text-muted">{k}</div><div className="text-sm font-medium tabular-nums">{x}</div></div>)}
                  </div>
                  <p className={c.sameData ? "text-up" : "text-soft"}>
                    {c.sameData ? "The live source still has exactly the frozen bars, so the live values up to the as-of time equal the frozen ones."
                      : `${c.matched} of ${open.bars.length} frozen bars are still in the live history; ${c.revised.length} of them differ${c.missing ? ` and ${c.missing} are no longer returned` : ""}. A difference means the source revised or adjusted its data (for example for a corporate action), not that the snapshot changed.`}
                  </p>
                  {c.revised.length > 0 && <p className="text-muted">Revised bars: {c.revised.slice(0, 5).map((r) => `${when(r.t, open.context.intraday)} (${r.fields.join(", ")})`).join("; ")}{c.revised.length > 5 ? ` and ${c.revised.length - 5} more` : ""}.</p>}
                  <p className="text-muted">Chart state since the freeze: indicators {c.indicators.added.length ? `added ${c.indicators.added.join(", ")}` : "none added"}{c.indicators.removed.length ? `, removed ${c.indicators.removed.join(", ")}` : ""}; drawings {c.drawings.added} added, {c.drawings.removed} removed, {c.drawings.changed} changed.</p>
                </>)}
              </div>
              <p className="font-mono text-[11px] text-muted break-all">SHA-256 {open.hash}</p>
              <RelabelRow key={open.id} b={open} busy={busy} onSave={(m) => save(listRef.current.map((x) => (x.id === open.id ? relabel(x, m) : x)))} />
            </section>
          )}
          <p data-testid="xfreeze-notes" className="text-muted">Snapshots stay in this browser until you export them. An exported file contains the bars from {live.source || "the data source"}; check your data provider&apos;s terms before sharing it. Renaming a snapshot changes only its label and note, which are not part of the hash.</p>
        </div>
      </div>
    </div>
  );
}

function RelabelRow({ b, busy, onSave }: { b: FrozenBundle; busy: boolean; onSave(m: { label: string; note: string }): void }) {
  const [label, setLabel] = useState(b.meta.label);
  const [note, setNote] = useState(b.meta.note);
  const inp = "h-7 rounded-md border border-line bg-panel-2 px-1.5 text-xs";
  return (
    <div className="flex flex-wrap items-center gap-2">
      <input aria-label="Rename snapshot" maxLength={80} className={`${inp} w-48`} value={label} onChange={(e) => setLabel(e.target.value)} />
      <input aria-label="Edit note" maxLength={500} className={`${inp} min-w-0 flex-1`} value={note} onChange={(e) => setNote(e.target.value)} />
      <button className="h-7 rounded-md border border-line px-2.5 hover:border-accent disabled:opacity-40" disabled={busy || (label === b.meta.label && note === b.meta.note)} onClick={() => onSave({ label: label.trim(), note: note.trim() })}>Save label</button>
    </div>
  );
}
