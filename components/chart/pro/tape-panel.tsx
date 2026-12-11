"use client";

import { useEffect, useMemo, useState } from "react";
import { MAX_IMPORT_BYTES, parseRecording, parseTradesCsv, type RecordingImport, type TradesImport } from "@/lib/xchart-pro/flow/import";
import { filterTape, qtyQuantiles, tapeFromIntervals, tapeFromTrades, tapeWindow, type Tape, type TapeFilter, type TapeRow } from "@/lib/xchart-pro/flow/tape";
import { inferFlowFromSnapshots } from "@/lib/xchart-pro/microstructure/trades";

/**
 * XTape Time and Sales (B.37). Lists trades from a file the user loads (or, from a B.33 recording, the volume
 * change between snapshots, labelled as approximate). The file is read in this browser only — it is not uploaded,
 * stored or shared. No live feed is connected (see Data capability).
 */
type Source = { kind: "trades"; name: string; data: TradesImport } | { kind: "recording"; name: string; data: RecordingImport };

const PAGE = 200;
const WINDOWS = [[60, "1 min"], [300, "5 min"], [900, "15 min"], [3600, "1 hour"]] as const;
const QUANTS = [0.9, 0.99, 0.999] as const;

const istTime = (t: number) => {
  const ms = Math.round(t * 1000) + 19_800_000;
  const d = new Date(ms);
  return `${String(d.getUTCHours()).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")}:${String(d.getUTCSeconds()).padStart(2, "0")}.${String(d.getUTCMilliseconds()).padStart(3, "0")}`;
};
const istDate = (t: number) => new Date((t + 19_800) * 1000).toISOString().slice(0, 10);
const fmt = (v: number) => (Number.isInteger(v) ? v.toLocaleString("en-IN") : v.toLocaleString("en-IN", { maximumFractionDigits: 2 }));
const sideShort = (s: TapeRow["side"]) => (s === "buy-aggressor" ? "Buy" : s === "sell-aggressor" ? "Sell" : "—");

function toCsv(t: Tape, rows: TapeRow[]): string {
  const out = [`# ${t.label}`, `# kind=${t.kind} instrument=${t.instrument} version=${t.version}`, "time_utc,from_utc,price,qty,side,method,id"];
  for (const r of rows) out.push([new Date(r.t * 1000).toISOString(), r.from !== undefined ? new Date(r.from * 1000).toISOString() : "", r.price, r.qty, r.side, r.method, r.id].join(","));
  return out.join("\n") + "\n";
}

export function TapePanel({ onClose, instrument }: { onClose(): void; instrument: string }) {
  const [src, setSrc] = useState<Source | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pick, setPick] = useState("");
  const [minQ, setMinQ] = useState(0);
  const [side, setSide] = useState<NonNullable<TapeFilter["side"]>>("all");
  const [large, setLarge] = useState(1); // index into QUANTS
  const [win, setWin] = useState(300);
  const [page, setPage] = useState(0);
  const [at, setAt] = useState<number | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const load = async (f: File | undefined) => {
    setError(null);
    if (!f) return;
    if (f.size > MAX_IMPORT_BYTES) { setError("The file is larger than 50 MB."); return; }
    const text = await f.text();
    setPage(0); setAt(null); setMinQ(0);
    if (text.trimStart().startsWith("{")) {
      const r = parseRecording(text);
      if ("error" in r) { setError(r.error); return; }
      if (!r.quotes.size) { setError("The recording has no quote snapshots."); return; }
      setPick([...r.quotes.keys()][0]);
      setSrc({ kind: "recording", name: f.name, data: r });
    } else {
      const r = parseTradesCsv(text, instrument || "file", f.name);
      if ("error" in r) { setError(r.error); return; }
      if (!r.trades.length) { setError(`No valid trades (${r.rejected.length} rows rejected; first: ${r.rejected[0]?.reason ?? "—"}).`); return; }
      setSrc({ kind: "trades", name: f.name, data: r });
    }
  };

  const tape = useMemo((): Tape | null => {
    if (!src) return null;
    if (src.kind === "trades") return tapeFromTrades(src.data.trades, instrument || undefined);
    return tapeFromIntervals(inferFlowFromSnapshots(src.data.quotes.get(pick) ?? []).intervals, pick);
  }, [src, pick, instrument]);
  const quants = useMemo(() => (tape ? qtyQuantiles(tape.rows, [...QUANTS]) : []), [tape]);
  const rows = useMemo(() => (tape ? filterTape(tape.rows, { minQty: minQ, side }) : []), [tape, minQ, side]);
  const largeQty = quants[large] ?? Infinity;
  const pages = Math.max(1, Math.ceil(rows.length / PAGE));
  const shown = useMemo(() => {
    const end = rows.length - page * PAGE;
    return rows.slice(Math.max(0, end - PAGE), Math.max(0, end)).reverse();
  }, [rows, page]);
  const end = at ?? tape?.rows.at(-1)?.t ?? 0;
  const w = useMemo(() => (tape && tape.rows.length ? tapeWindow(tape.rows, end, win) : null), [tape, end, win]);
  const approx = tape?.kind === "interval";

  const download = () => {
    if (!tape) return;
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([toCsv(tape, rows)], { type: "text/csv" }));
    a.download = `tape-${tape.instrument.replace(/[^\w.-]+/g, "_")}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };
  const sel = "h-7 rounded-md border border-line bg-panel-2 px-1.5 text-xs";

  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/60 p-2 sm:p-4" onClick={onClose}>
      <div role="dialog" aria-modal="true" aria-label="Time and Sales" onClick={(e) => e.stopPropagation()}
        className="flex max-h-[92vh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl border border-line bg-panel shadow-2xl">
        <div className="flex items-start gap-3 border-b border-line px-4 py-3">
          <div className="min-w-0 flex-1">
            <h2 className="text-base font-semibold">Time and Sales</h2>
            <p className="text-xs text-muted">Every trade in time order, with size, price and aggressor side. Built from a file you load; it stays in this browser.</p>
          </div>
          <button onClick={onClose} aria-label="Close" className="grid h-8 w-8 place-items-center rounded-md text-muted hover:bg-white/[0.06] hover:text-white">✕</button>
        </div>

        <div className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-2 text-xs">
          <label className="inline-flex h-7 cursor-pointer items-center rounded-md border border-line bg-panel-2 px-2.5 font-medium hover:border-accent">
            {src ? "Load another file" : "Load file"}
            <input type="file" accept=".csv,.txt,.jsonl" className="sr-only" aria-label="Load trades CSV or recording" onChange={(e) => { void load(e.target.files?.[0]); e.target.value = ""; }} />
          </label>
          {src?.kind === "recording" && src.data.quotes.size > 1 && (
            <select aria-label="Instrument" className={sel} value={pick} onChange={(e) => { setPick(e.target.value); setPage(0); setAt(null); }}>
              {[...src.data.quotes.keys()].map((k) => <option key={k} value={k}>{k}</option>)}
            </select>
          )}
          {tape && (<>
            <label className="inline-flex items-center gap-1 text-muted">Min size
              <select aria-label="Minimum size" className={sel} value={minQ} onChange={(e) => { setMinQ(Number(e.target.value)); setPage(0); }}>
                <option value={0}>All</option>
                {QUANTS.map((p, i) => <option key={p} value={quants[i]}>≥ {fmt(quants[i])} ({p * 100}th pct)</option>)}
              </select>
            </label>
            <label className="inline-flex items-center gap-1 text-muted">Side
              <select aria-label="Side" className={sel} value={side} onChange={(e) => { setSide(e.target.value as typeof side); setPage(0); }}>
                <option value="all">All</option><option value="buy">Buy</option><option value="sell">Sell</option><option value="unknown">Unknown</option>
              </select>
            </label>
            <label className="inline-flex items-center gap-1 text-muted">Highlight
              <select aria-label="Highlight large sizes" className={sel} value={large} onChange={(e) => setLarge(Number(e.target.value))}>
                {QUANTS.map((p, i) => <option key={p} value={i}>≥ {fmt(quants[i])} ({p * 100}th pct)</option>)}
              </select>
            </label>
            <label className="inline-flex items-center gap-1 text-muted">Window
              <select aria-label="Statistics window" className={sel} value={win} onChange={(e) => setWin(Number(e.target.value))}>{WINDOWS.map(([s, l]) => <option key={s} value={s}>{l}</option>)}</select>
            </label>
          </>)}
        </div>

        <div className="min-h-0 flex-1 overflow-auto">
          {error && <p role="alert" className="m-4 rounded-md border border-down/40 bg-down/10 px-3 py-2 text-xs text-down">{error}</p>}
          {!src && !error && (
            <div className="space-y-3 p-4 text-xs text-muted">
              <p className="text-sm text-soft">No tape yet. TradestXPro has no live trade feed: Dhan does not publish individual trades. Load one of these files:</p>
              <ul className="list-disc space-y-1.5 pl-5">
                <li><b className="text-soft">Trades CSV</b> — one row per executed trade with columns <code>time, price, qty, trade_id</code> and optionally <code>side</code> (B/S). Without a side column the tick rule is applied.</li>
                <li><b className="text-soft">TradestXPro recording</b> (<code>txp-microstructure-v1</code>) — quote snapshots. Each row then shows the <b className="text-soft">volume change between two snapshots</b>, which may hold several trades; it is not an identified trade.</li>
              </ul>
              <p>Times without a zone are read as IST. Only load data you are entitled to use. Nothing is uploaded.</p>
            </div>
          )}
          {tape && (
            <div className="space-y-3 p-3">
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span data-testid="tape-basis" className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${approx ? "bg-gold/15 text-gold" : "bg-up/15 text-up"}`}>{approx ? "Approximation" : "Trades"}</span>
                <span className="text-soft">{tape.label}</span>
              </div>
              <p className="text-[11px] text-muted">
                {tape.instrument} · {tape.rows.length.toLocaleString("en-IN")} {approx ? "intervals" : "trades"}{tape.rows[0] ? ` · ${istDate(tape.rows[0].t)} IST` : ""}
                {src?.kind === "trades" && src.data.rejected.length > 0 ? ` · ${src.data.rejected.length} file rows rejected` : ""}
                {tape.rejected.length > 0 ? ` · ${tape.rejected.length} out of order` : ""}
                {rows.length !== tape.rows.length ? ` · ${rows.length.toLocaleString("en-IN")} after filters` : ""}
              </p>
              {w && (
                <div data-testid="tape-window" className="grid grid-cols-2 gap-2 rounded-lg border border-line p-2.5 text-[11px] sm:grid-cols-4 lg:grid-cols-7">
                  <div className="col-span-2 sm:col-span-4 lg:col-span-7 text-muted">
                    Last {WINDOWS.find(([s]) => s === win)?.[1]} to {istTime(end)} IST{at !== null ? <> (selected row) <button onClick={() => setAt(null)} className="ml-1 text-accent hover:underline">use latest</button></> : " (latest row)"}
                  </div>
                  <Stat k={approx ? "Intervals" : "Trades"} v={`${w.rows} · ${w.ratePerMin.toFixed(1)}/min`} />
                  <Stat k="Volume" v={fmt(w.volume)} />
                  <Stat k="Buy" v={fmt(w.buy)} cls="text-up" />
                  <Stat k="Sell" v={fmt(w.sell)} cls="text-down" />
                  <Stat k="Delta" v={`${w.delta > 0 ? "+" : ""}${fmt(w.delta)}`} cls={w.delta >= 0 ? "text-up" : "text-down"} />
                  <Stat k="VWAP" v={w.vwap === null ? "—" : w.vwap.toFixed(2)} />
                  <Stat k="Largest" v={w.largest ? `${fmt(w.largest.qty)} @ ${w.largest.price}` : "—"} />
                </div>
              )}
              <div className="overflow-hidden rounded-lg border border-line">
                <table className="w-full text-left font-mono text-[11px]">
                  <thead className="bg-panel-2 text-muted">
                    <tr><th className="px-2 py-1.5 font-medium">Time (IST)</th><th className="px-2 py-1.5 text-right font-medium">Price</th><th className="px-2 py-1.5 text-right font-medium">{approx ? "Volume" : "Size"}</th><th className="px-2 py-1.5 font-medium">Side</th><th className="hidden px-2 py-1.5 font-medium sm:table-cell">Side method</th></tr>
                  </thead>
                  <tbody>
                    {shown.map((r) => {
                      const big = r.qty >= largeQty, col = r.side === "buy-aggressor" ? "text-up" : r.side === "sell-aggressor" ? "text-down" : "text-muted";
                      const bg = big ? (r.side === "buy-aggressor" ? "bg-up/15" : r.side === "sell-aggressor" ? "bg-down/15" : "bg-white/10") : "";
                      return (
                        <tr key={r.id + r.t} onClick={() => setAt(r.t)} title="Show window statistics up to this row" className={`cursor-pointer border-t border-line hover:bg-white/[0.04] ${bg} ${at === r.t ? "outline outline-1 -outline-offset-1 outline-accent" : ""}`}>
                          <td className="whitespace-nowrap px-2 py-1 text-muted">{r.from !== undefined ? `${istTime(r.from).slice(0, 8)}–` : ""}{istTime(r.t)}</td>
                          <td className={`whitespace-nowrap px-2 py-1 text-right ${r.tick === "up" ? "text-up" : r.tick === "down" ? "text-down" : ""}`}>{r.tick === "up" ? "▲ " : r.tick === "down" ? "▼ " : ""}{r.price.toFixed(2)}</td>
                          <td className={`px-2 py-1 text-right ${big ? "font-bold" : ""}`}>{fmt(r.qty)}</td>
                          <td className={`px-2 py-1 ${col}`}>{sideShort(r.side)}</td>
                          <td className="hidden px-2 py-1 text-muted sm:table-cell">{r.method}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
                {!shown.length && <p className="p-3 text-xs text-muted">No rows match the filters.</p>}
              </div>
              <div className="flex flex-wrap items-center gap-2 text-[11px] text-muted">
                <button disabled={page === 0} onClick={() => setPage((p) => Math.max(0, p - 1))} className="rounded-md border border-line px-2 py-1 disabled:opacity-40">Newer</button>
                <span>Page {page + 1} of {pages} (newest first, {PAGE} per page)</span>
                <button disabled={page >= pages - 1} onClick={() => setPage((p) => Math.min(pages - 1, p + 1))} className="rounded-md border border-line px-2 py-1 disabled:opacity-40">Older</button>
                <span className="hidden sm:inline">· ▲/▼ price up/down from the previous row in the file (which a filter may hide) · bold, tinted = size at or above the highlight threshold · click a row for statistics up to it</span>
                <button onClick={download} className="ml-auto rounded-md border border-line px-2 py-1 text-xs text-soft hover:border-accent">Download CSV</button>
              </div>
              {approx && <p className="text-[11px] text-gold">Approximate: each row is the change in cumulative volume between two snapshots. It may hold several trades and is not an identified trade; its side comes from the price or quote move.</p>}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function Stat({ k, v, cls = "" }: { k: string; v: string; cls?: string }) {
  return <div><div className="text-muted">{k}</div><div className={`font-mono text-soft ${cls}`}>{v}</div></div>;
}
