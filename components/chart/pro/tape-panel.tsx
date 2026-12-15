"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { MAX_IMPORT_BYTES, parseRecording, parseTradesCsv, type RecordingImport, type TradesImport } from "@/lib/xchart-pro/flow/import";
import { filterTape, qtyQuantiles, tapeFromIntervals, tapeFromTrades, tapeWindow, type Tape, type TapeFilter, type TapeRow } from "@/lib/xchart-pro/flow/tape";
import { inferFlowFromSnapshots } from "@/lib/xchart-pro/microstructure/trades";
import { aggregateTrades, bigTrades, type BigTradeRule, type Print } from "@/lib/xchart-pro/flow/big-trades";
import { TIERS, xtradeClassify, type Classified } from "@/lib/xchart-pro/flow/xtrade";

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

export type TapeMode = "tape" | "big" | "classify";
export function TapePanel({ onClose, instrument, initialMode = "tape" }: { onClose(): void; instrument: string; initialMode?: TapeMode }) {
  const [mode, setMode] = useState<TapeMode>(initialMode);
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
            <p className="text-xs text-muted">{mode === "big" ? "The largest trades by size, with same-moment fills shown together." : mode === "classify" ? "Each print classified by size tier, side, tick, clustering and what price did next (XTrade)." : "Every trade in time order, with size, price and aggressor side."} Built from a file you load; it stays in this browser.</p>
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
          <div role="group" aria-label="Mode" className="inline-flex overflow-hidden rounded-md border border-line">
            {([["tape", "Tape"], ["big", "Big trades"], ["classify", "Classify"]] as const).map(([id, l]) => (
              <button key={id} onClick={() => setMode(id)} aria-pressed={mode === id} className={`h-7 px-2.5 text-xs ${mode === id ? "bg-accent/15 font-medium text-accent" : "text-muted hover:text-white"}`}>{l}</button>
            ))}
          </div>
          {tape && mode === "tape" && (<>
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
              {mode === "classify" ? <ClassifyView tape={tape} /> : mode === "big" ? <BigTradesView tape={tape} quants={quants} /> : (<>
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
              </>)}
              {approx && <p className="text-[11px] text-gold">Approximate: each row is the change in cumulative volume between two snapshots. It may hold several trades and is not an identified trade; its side comes from the price or quote move.</p>}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

const AGG = [[-1, "Off"], [0, "Same moment"], [100, "≤ 100 ms"], [1000, "≤ 1 s"]] as const;
const RULES = [["p99", "99th pct of previous 500"], ["p995", "99.5th pct of previous 500"], ["p999", "99.9th pct of previous 500"], ["fixed", "Fixed minimum"]] as const;

function chartColors() {
  const cs = getComputedStyle(document.documentElement);
  const v = (k: string, f: string) => cs.getPropertyValue(k).trim() || f;
  return { text: v("--color-white", "#fff"), muted: v("--color-muted", "#8b95a7"), line: v("--color-line", "rgba(255,255,255,.09)"), up: v("--color-up", "#22c55e"), down: v("--color-down", "#f43f5e"), accent: v("--color-accent", "#38bdf8") };
}
const withAlpha = (c: string, a: number) => (c.startsWith("#") && c.length === 7 ? c + Math.round(a * 255).toString(16).padStart(2, "0") : c);

function BigTradesView({ tape, quants }: { tape: Tape; quants: number[] }) {
  const [agg, setAgg] = useState<number>(0);
  const [rule, setRule] = useState<(typeof RULES)[number][0]>("p99");
  const [fixedMin, setFixedMin] = useState(String(quants[1] || 1));
  const [themeTick, setThemeTick] = useState(0);
  const cvRef = useRef<HTMLCanvasElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const mo = new MutationObserver(() => setThemeTick((n) => n + 1));
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme", "class"] });
    const ro = new ResizeObserver(() => setThemeTick((n) => n + 1));
    if (boxRef.current) ro.observe(boxRef.current);
    return () => { mo.disconnect(); ro.disconnect(); };
  }, []);
  const isTrades = tape.kind === "trade";
  const prints = useMemo((): Print[] => {
    if (!isTrades) return [];
    if (agg < 0) return tape.rows.map((r) => ({ t0: r.t, t1: r.t, price: r.price, low: r.price, high: r.price, qty: r.qty, side: r.side, fills: 1, ids: [r.id] }));
    return aggregateTrades(tape.rows, { windowMs: agg });
  }, [tape, agg, isTrades]);
  const res = useMemo(() => {
    if (!isTrades || !prints.length) return null;
    const r: BigTradeRule = rule === "fixed" ? { mode: "fixed", min: Math.max(1, Number(fixedMin) || 1) } : { mode: "percentile", p: rule === "p99" ? 0.99 : rule === "p995" ? 0.995 : 0.999, lookback: 500, minHistory: 100 };
    return bigTrades(prints, r);
  }, [prints, rule, fixedMin, isTrades]);

  useEffect(() => {
    const cv = cvRef.current, box = boxRef.current;
    if (!cv || !box || !res || !prints.length) return;
    const W = Math.max(280, box.clientWidth), H = 300, dpr = window.devicePixelRatio || 1;
    cv.width = Math.ceil(W * dpr); cv.height = Math.ceil(H * dpr); cv.style.width = `${W}px`; cv.style.height = `${H}px`;
    const x = cv.getContext("2d");
    if (!x) return;
    x.setTransform(dpr, 0, 0, dpr, 0, 0); x.clearRect(0, 0, W, H);
    const C = chartColors();
    const padR = 64, padB = 20, padT = 8, pw = W - padR - 8, ph = H - padT - padB;
    const t0 = prints[0].t0, t1 = Math.max(t0 + 1, prints[prints.length - 1].t1);
    let lo = Infinity, hi = -Infinity;
    for (const p of prints) { lo = Math.min(lo, p.low); hi = Math.max(hi, p.high); }
    if (hi === lo) { hi += 1; lo -= 1; }
    const pad = (hi - lo) * 0.08; hi += pad; lo -= pad;
    const X = (t: number) => 8 + ((t - t0) / (t1 - t0)) * pw, Y = (v: number) => padT + ((hi - v) / (hi - lo)) * ph;
    x.strokeStyle = C.line; x.lineWidth = 1; x.strokeRect(8.5, padT + 0.5, pw, ph);
    x.font = "10px ui-monospace, SFMono-Regular, Menlo, monospace"; x.textBaseline = "middle"; x.fillStyle = C.muted; x.textAlign = "left";
    for (let k = 0; k <= 4; k++) { const v = lo + ((hi - lo) * k) / 4; x.fillText(v.toFixed(2), 8 + pw + 6, Y(v)); }
    const nT = pw < 420 ? 2 : 4; // fewer time labels on narrow screens so they never overlap
    for (let k = 0; k <= nT; k++) {
      const t = t0 + ((t1 - t0) * k) / nT;
      x.textAlign = k === 0 ? "left" : k === nT ? "right" : "center";
      x.fillText(istTime(t).slice(0, 8), X(t), H - padB / 2);
    }
    // Price path of all prints (downsampled), then bubbles for big prints sized by √size.
    const step = Math.max(1, Math.floor(prints.length / 3000));
    x.strokeStyle = withAlpha(C.muted, 0.7); x.beginPath();
    for (let i = 0; i < prints.length; i += step) { const p = prints[i]; if (i === 0) x.moveTo(X(p.t0), Y(p.price)); else x.lineTo(X(p.t0), Y(p.price)); }
    x.stroke();
    const maxQ = Math.max(1, ...res.trades.map((t) => t.qty));
    for (const t of res.trades) {
      const r = 3 + 15 * Math.sqrt(t.qty / maxQ), col = t.side === "buy-aggressor" ? C.up : t.side === "sell-aggressor" ? C.down : C.muted;
      x.beginPath(); x.arc(X(t.t0), Y(t.price), r, 0, Math.PI * 2);
      x.fillStyle = withAlpha(col, 0.35); x.fill(); x.strokeStyle = col; x.lineWidth = 1.25; x.stroke();
    }
  }, [res, prints, themeTick]);

  const sel = "h-7 rounded-md border border-line bg-panel-2 px-1.5 text-xs";
  if (!isTrades) return (
    <p role="status" className="rounded-lg border border-dashed border-line p-3 text-xs text-muted">Big trades need individual trades. This file is a recording of quote snapshots: a change in cumulative volume between snapshots may hold several trades, so it cannot be split into trades or aggregated as one. Load a trades CSV instead.</p>
  );
  const list = res ? res.trades.slice(-300).reverse() : [];
  const pct = (a: number, b: number) => (b > 0 ? `${((100 * a) / b).toFixed(1)}%` : "—");
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <label className="inline-flex items-center gap-1 text-muted">Aggregate
          <select aria-label="Aggregate fills" className={sel} value={agg} onChange={(e) => setAgg(Number(e.target.value))}>{AGG.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
        </label>
        <label className="inline-flex items-center gap-1 text-muted">Big if
          <select aria-label="Big trade threshold" className={sel} value={rule} onChange={(e) => setRule(e.target.value as typeof rule)}>{RULES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
        </label>
        {rule === "fixed" && <label className="inline-flex items-center gap-1 text-muted">Min size <input aria-label="Fixed minimum size" inputMode="numeric" className={`${sel} w-20`} value={fixedMin} onChange={(e) => setFixedMin(e.target.value)} /></label>}
      </div>
      {res && (
        <p data-testid="big-summary" className="text-[11px] text-soft">
          {res.trades.length.toLocaleString("en-IN")} big of {res.totals.prints.toLocaleString("en-IN")} prints{agg >= 0 ? ` (${tape.rows.length.toLocaleString("en-IN")} trades aggregated)` : ""} · {pct(res.totals.bigVolume, res.totals.volume)} of volume · big volume: buy {res.totals.bigBuy.toLocaleString("en-IN")}, sell {res.totals.bigSell.toLocaleString("en-IN")}{res.warmup ? ` · first ${res.warmup} prints not judged (warm-up)` : ""}
        </p>
      )}
      {res && <p className="text-[11px] text-muted">Rule: {res.method}. Big describes size only; it does not identify who traded, and aggregated fills are not claimed to be one order.</p>}
      <div ref={boxRef} className="rounded-lg border border-line">
        <canvas ref={cvRef} role="img" aria-label={res ? `Big trades: ${res.trades.length} bubbles over the price path` : "Big trades"} />
      </div>
      {list.length > 0 && (
        <div className="max-h-64 overflow-auto rounded-lg border border-line">
          <table className="w-full text-left font-mono text-[11px]">
            <thead className="sticky top-0 bg-panel-2 text-muted"><tr><th className="px-2 py-1.5 font-medium">Time (IST)</th><th className="px-2 py-1.5 text-right font-medium">Price</th><th className="px-2 py-1.5 text-right font-medium">Size</th><th className="px-2 py-1.5 font-medium">Side</th><th className="hidden px-2 py-1.5 text-right font-medium sm:table-cell">Fills</th><th className="hidden px-2 py-1.5 text-right font-medium sm:table-cell">Threshold</th></tr></thead>
            <tbody>
              {list.map((t) => (
                <tr key={t.index} className="border-t border-line">
                  <td className="whitespace-nowrap px-2 py-1 text-muted">{istTime(t.t0)}</td>
                  <td className="whitespace-nowrap px-2 py-1 text-right">{t.fills > 1 && t.low !== t.high ? `${t.low.toFixed(2)}–${t.high.toFixed(2)}` : t.price.toFixed(2)}</td>
                  <td className="px-2 py-1 text-right font-bold">{fmt(t.qty)}</td>
                  <td className={`px-2 py-1 ${t.side === "buy-aggressor" ? "text-up" : t.side === "sell-aggressor" ? "text-down" : "text-muted"}`}>{sideShort(t.side)}</td>
                  <td className="hidden px-2 py-1 text-right text-muted sm:table-cell">{t.fills}</td>
                  <td className="hidden px-2 py-1 text-right text-muted sm:table-cell">≥ {fmt(t.threshold)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {res && !res.trades.length && <p className="text-xs text-muted">No prints meet the rule.</p>}
    </div>
  );
}

const HORIZONS = [[10, "10 s"], [30, "30 s"], [60, "1 min"], [300, "5 min"]] as const;
const MOVES = [1, 2, 5, 10] as const;
const share = (x: number | null) => (x === null ? "—" : `${Math.round(100 * x)}%`);
const ciText = (c: [number, number] | null) => (c ? ` (${Math.round(100 * c[0])}–${Math.round(100 * c[1])}%)` : "");
const outcomeCls = (o: Classified["outcome"]) => (o === "followed through" ? "text-up" : o === "reversed" ? "text-down" : "text-muted");

/** Advanced XTrade classification (B.59): identified trades only, never snapshot intervals. */
function ClassifyView({ tape }: { tape: Tape }) {
  const [agg, setAgg] = useState<number>(0);
  const [horizon, setHorizon] = useState<number>(30);
  const [moveBps, setMoveBps] = useState<number>(2);
  const [onlyLarge, setOnlyLarge] = useState(true);
  const isTrades = tape.kind === "trade";
  const prints = useMemo((): Print[] => {
    if (!isTrades) return [];
    if (agg < 0) return tape.rows.map((r) => ({ t0: r.t, t1: r.t, price: r.price, low: r.price, high: r.price, qty: r.qty, side: r.side, fills: 1, ids: [r.id] }));
    return aggregateTrades(tape.rows, { windowMs: agg });
  }, [tape, agg, isTrades]);
  const res = useMemo(() => xtradeClassify(prints, isTrades ? "trade" : "interval", { horizonS: horizon, moveBps, lookback: 500, minHistory: Math.min(100, Math.max(10, prints.length - 1)) }), [prints, isTrades, horizon, moveBps]);
  const sel = "h-7 rounded-md border border-line bg-panel-2 px-1.5 text-xs";
  if (res.status !== "ok") return <p role="status" data-testid="xtrade-unavailable" className="rounded-lg border border-dashed border-line p-3 text-xs text-muted">{res.reason}{isTrades ? "" : " Load a trades CSV instead."}</p>;
  const list = res.prints.filter((x) => !onlyLarge || x.tier === "large" || x.tier === "very large").slice(-300).reverse();
  const cells = res.table.filter((c) => c.n > 0);
  return (
    <div data-testid="xtrade-view" className="space-y-2">
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <label className="inline-flex items-center gap-1 text-muted">Aggregate
          <select aria-label="Aggregate fills for classification" className={sel} value={agg} onChange={(e) => setAgg(Number(e.target.value))}>{AGG.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
        </label>
        <label className="inline-flex items-center gap-1 text-muted">Outcome after
          <select aria-label="Outcome horizon" className={sel} value={horizon} onChange={(e) => setHorizon(Number(e.target.value))}>{HORIZONS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
        </label>
        <label className="inline-flex items-center gap-1 text-muted">Material move
          <select aria-label="Material move in basis points" className={sel} value={moveBps} onChange={(e) => setMoveBps(Number(e.target.value))}>{MOVES.map((v) => <option key={v} value={v}>{v} bp</option>)}</select>
        </label>
        <label className="inline-flex items-center gap-1 text-muted"><input type="checkbox" checked={onlyLarge} onChange={(e) => setOnlyLarge(e.target.checked)} /> Large and very large only</label>
      </div>
      <p data-testid="xtrade-summary" className="text-[11px] text-soft">
        {res.totals.prints.toLocaleString("en-IN")} prints · {TIERS.map((t) => `${t} ${res.totals.byTier[t].toLocaleString("en-IN")}`).join(" · ")} · warm-up {res.totals.warmup} · {res.totals.clustered} in bursts · {res.totals.multiPrice} multi-price · {res.totals.pending} pending (outcome not yet known) · large prints {res.arrival.largePerMin ?? "—"}/min over {res.arrival.minutes} active min
      </p>
      <p data-testid="xtrade-baseline" className="text-[11px] text-muted">
        Baseline, all classified prints with a known side: followed through {share(res.baseline.followShare)}{ciText(res.baseline.ci)} of {res.baseline.scored}; median signed move {res.baseline.medianImpactBps === null ? "—" : res.baseline.medianImpactBps.toFixed(2)} bp after {horizon} s.
        {res.gaps.length ? ` Recording gaps over ${res.options.gapS} s: ${res.gaps.length} (largest ${Math.max(...res.gaps.map((g) => g.seconds))} s), excluded from the arrival rate.` : " No recording gaps."}
      </p>
      <div className="overflow-auto rounded-lg border border-line">
        <table data-testid="xtrade-table" className="w-full text-left font-mono text-[11px]">
          <thead className="bg-panel-2 text-muted"><tr><th className="px-2 py-1.5 font-medium">Tier</th><th className="px-2 py-1.5 font-medium">Side</th><th className="px-2 py-1.5 text-right font-medium">Prints</th><th className="px-2 py-1.5 text-right font-medium">Volume</th><th className="px-2 py-1.5 text-right font-medium">Followed through (95%)</th><th className="px-2 py-1.5 text-right font-medium">Reversed</th><th className="px-2 py-1.5 text-right font-medium">Median signed move</th></tr></thead>
          <tbody>
            {cells.map((c) => (
              <tr key={c.tier + c.side} className="border-t border-line">
                <td className="px-2 py-1">{c.tier}</td>
                <td className={`px-2 py-1 ${c.side === "buy" ? "text-up" : c.side === "sell" ? "text-down" : "text-muted"}`}>{c.side}</td>
                <td className="px-2 py-1 text-right">{c.n.toLocaleString("en-IN")}</td>
                <td className="px-2 py-1 text-right">{fmt(c.volume)}</td>
                <td className="px-2 py-1 text-right">{c.side === "unknown" ? "not scored" : c.hidden ? `n=${c.scored}, hidden` : `${share(c.followShare)}${ciText(c.ci)}`}</td>
                <td className="px-2 py-1 text-right">{c.hidden || c.side === "unknown" ? "—" : `${c.reverse}/${c.scored}`}</td>
                <td className="px-2 py-1 text-right">{c.medianImpactBps === null ? "—" : `${c.medianImpactBps.toFixed(2)} bp`}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {list.length > 0 && (
        <div className="max-h-64 overflow-auto rounded-lg border border-line">
          <table data-testid="xtrade-list" className="w-full text-left font-mono text-[11px]">
            <thead className="sticky top-0 bg-panel-2 text-muted"><tr><th className="px-2 py-1.5 font-medium">Time (IST)</th><th className="px-2 py-1.5 text-right font-medium">Price</th><th className="px-2 py-1.5 text-right font-medium">Size</th><th className="px-2 py-1.5 font-medium">Side</th><th className="px-2 py-1.5 font-medium">Tier</th><th className="hidden px-2 py-1.5 font-medium sm:table-cell">Context</th><th className="px-2 py-1.5 font-medium">Outcome</th></tr></thead>
            <tbody>
              {list.map((x) => (
                <tr key={x.index} className="border-t border-line">
                  <td className="whitespace-nowrap px-2 py-1 text-muted">{istTime(x.t0)}</td>
                  <td className="px-2 py-1 text-right">{x.price.toFixed(2)}</td>
                  <td className="px-2 py-1 text-right font-bold">{fmt(x.qty)}</td>
                  <td className={`px-2 py-1 ${x.side === "buy-aggressor" ? "text-up" : x.side === "sell-aggressor" ? "text-down" : "text-muted"}`}>{sideShort(x.side)}</td>
                  <td className="px-2 py-1">{x.tier}</td>
                  <td className="hidden px-2 py-1 text-muted sm:table-cell">{[x.tick ? (x.tick === "same" ? "same tick" : `${x.tick}tick`) : "", x.clustered ? `burst ×${x.burst}` : "", x.multiPrice ? `${x.fills} fills, multi-price` : x.fills > 1 ? `${x.fills} fills` : ""].filter(Boolean).join(" · ") || "—"}</td>
                  <td className={`whitespace-nowrap px-2 py-1 ${outcomeCls(x.outcome)}`}>{x.outcome}{x.impactBps !== null ? ` (${x.impactBps > 0 ? "+" : ""}${x.impactBps.toFixed(2)} bp)` : ""}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="text-[11px] text-muted">Tiers use the previous 500 prints only (p50, p90, p99). The outcome is the price {horizon} s later, signed by the aggressor side, shown only once that time is in the file. {res.label} Size and aggressiveness do not identify who traded, and aggregated fills are not claimed to be one order.</p>
    </div>
  );
}

function Stat({ k, v, cls = "" }: { k: string; v: string; cls?: string }) {
  return <div><div className="text-muted">{k}</div><div className={`font-mono text-soft ${cls}`}>{v}</div></div>;
}
