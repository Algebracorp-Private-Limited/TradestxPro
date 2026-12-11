"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { footprintFromIntervals, footprintFromTrades, type Footprint, type FootprintBar } from "@/lib/xchart-pro/flow/footprint";
import { MAX_IMPORT_BYTES, parseRecording, parseTradesCsv, type RecordingImport, type TradesImport } from "@/lib/xchart-pro/flow/import";
import { inferFlowFromSnapshots } from "@/lib/xchart-pro/microstructure/trades";

/**
 * XFlow → Footprint (B.34). Builds a footprint from a file the user loads: a trades CSV (true footprint, side as
 * the file gives it or by tick rule) or a B.33 recording (approximate footprint from snapshots). The file is read
 * in this browser only — it is not uploaded, stored or shared. No live feed is connected (see Data capability).
 */
export type FootprintView = "bidask" | "volume" | "delta";
type Source =
  | { kind: "trades"; name: string; data: TradesImport }
  | { kind: "recording"; name: string; data: RecordingImport };

const TIMEFRAMES = [[60, "1 min"], [180, "3 min"], [300, "5 min"], [900, "15 min"], [1800, "30 min"], [3600, "1 hour"]] as const;
const MAX_BARS = 120;
const MAX_ROWS = 600;

const compact = (v: number) => {
  const a = Math.abs(v);
  if (a >= 1e7) return `${(v / 1e7).toFixed(a >= 1e8 ? 0 : 1)}Cr`;
  if (a >= 1e5) return `${(v / 1e5).toFixed(a >= 1e6 ? 0 : 1)}L`;
  if (a >= 1e4) return `${(v / 1e3).toFixed(0)}k`;
  if (a >= 1e3) return `${(v / 1e3).toFixed(1)}k`;
  return Number.isInteger(v) ? String(v) : v.toFixed(1);
};
const ist = (t: number) => { const d = new Date((t + 19_800) * 1000); return `${String(d.getUTCHours()).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")}`; };
const istDate = (t: number) => new Date((t + 19_800) * 1000).toISOString().slice(0, 10);

function themeColors() {
  const cs = getComputedStyle(document.documentElement);
  const v = (k: string, f: string) => cs.getPropertyValue(k).trim() || f;
  return { text: v("--color-white", "#fff"), muted: v("--color-muted", "#8b95a7"), line: v("--color-line", "rgba(255,255,255,.09)"), up: v("--color-up", "#22c55e"), down: v("--color-down", "#f43f5e"), accent: v("--color-accent", "#38bdf8"), panel: v("--color-panel", "#0b0f17"), gold: v("--color-gold", "#f5c451") };
}
const alpha = (c: string, a: number) => (c.startsWith("#") && c.length === 7 ? c + Math.round(Math.max(0, Math.min(1, a)) * 255).toString(16).padStart(2, "0") : c);

type Geo = { rows: number[]; bars: FootprintBar[]; colW: number; rowH: number; axisW: number; headH: number; footH: number; width: number; height: number };

function layout(fp: Footprint, view: FootprintView): Geo | { error: string } {
  const bars = fp.bars.slice(-MAX_BARS);
  if (!bars.length) return { error: "No bars" };
  let hi = -Infinity, lo = Infinity;
  for (const b of bars) for (const c of b.cells) { hi = Math.max(hi, c.price); lo = Math.min(lo, c.price); }
  const n = Math.round((hi - lo) / fp.rowSize) + 1;
  if (n > MAX_ROWS) return { error: `${n} price rows at this row size; increase "Row size" to show fewer, larger rows.` };
  const rows = Array.from({ length: n }, (_, i) => Number((hi - i * fp.rowSize).toFixed(8)));
  const colW = view === "bidask" ? 104 : 64, rowH = 17, axisW = 64, headH = 34, footH = 3 * 17 + 6;
  return { rows, bars, colW, rowH, axisW, headH, footH, width: axisW + bars.length * colW + 8, height: headH + n * rowH + footH };
}

function draw(cv: HTMLCanvasElement, fp: Footprint, g: Geo, view: FootprintView) {
  const dpr = window.devicePixelRatio || 1;
  cv.width = Math.ceil(g.width * dpr); cv.height = Math.ceil(g.height * dpr);
  cv.style.width = `${g.width}px`; cv.style.height = `${g.height}px`;
  const x = cv.getContext("2d");
  if (!x) return;
  x.setTransform(dpr, 0, 0, dpr, 0, 0);
  const C = themeColors();
  x.clearRect(0, 0, g.width, g.height);
  x.font = "11px ui-monospace, SFMono-Regular, Menlo, monospace";
  x.textBaseline = "middle";
  const dp = Math.max(0, (String(fp.rowSize).split(".")[1] ?? "").length);
  const rowIdx = new Map(g.rows.map((p, i) => [p.toFixed(8), i]));
  const yOf = (i: number) => g.headH + i * g.rowH;
  // Price axis.
  x.fillStyle = C.muted; x.textAlign = "right";
  g.rows.forEach((p, i) => { if (g.rows.length <= 60 || i % Math.ceil(g.rows.length / 60) === 0) x.fillText(p.toFixed(dp), g.axisW - 8, yOf(i) + g.rowH / 2); });
  g.bars.forEach((b, j) => {
    const x0 = g.axisW + j * g.colW;
    // Header: time, and an "in progress" mark for a bar that has not closed.
    x.textAlign = "center"; x.fillStyle = b.final ? C.muted : C.gold;
    x.fillText(ist(b.t0) + (b.final ? "" : " •"), x0 + g.colW / 2, 10);
    x.fillStyle = b.delta >= 0 ? C.up : C.down;
    x.fillText(`Δ ${b.delta > 0 ? "+" : ""}${compact(b.delta)}`, x0 + g.colW / 2, 24);
    const maxV = Math.max(1, ...b.cells.map((c) => c.volume));
    const maxD = Math.max(1, ...b.cells.map((c) => Math.abs(c.delta)));
    // Candle body range guide (open–close) on the left edge.
    const iO = rowIdx.get(b.cells.length ? (b.cells.find((c) => c.price <= b.open + 1e-9)?.price ?? b.cells[b.cells.length - 1].price).toFixed(8) : "");
    const iC = rowIdx.get(b.cells.length ? (b.cells.find((c) => c.price <= b.close + 1e-9)?.price ?? b.cells[b.cells.length - 1].price).toFixed(8) : "");
    if (iO !== undefined && iC !== undefined) {
      x.fillStyle = b.close >= b.open ? C.up : C.down;
      x.fillRect(x0 + 1, yOf(Math.min(iO, iC)) + 1, 3, (Math.abs(iO - iC) + 1) * g.rowH - 2);
    }
    for (const c of b.cells) {
      const i = rowIdx.get(c.price.toFixed(8));
      if (i === undefined) continue;
      const y = yOf(i), cx = x0 + 6, w = g.colW - 10;
      if (view === "delta") x.fillStyle = alpha(c.delta >= 0 ? C.up : C.down, 0.12 + 0.55 * Math.abs(c.delta) / maxD);
      else x.fillStyle = alpha(C.accent, 0.06 + 0.4 * c.volume / maxV);
      x.fillRect(cx, y + 1, w, g.rowH - 2);
      if (c.price === b.poc) { x.strokeStyle = C.gold; x.lineWidth = 1.5; x.strokeRect(cx + 0.75, y + 1.75, w - 1.5, g.rowH - 3.5); }
      if (c.unknown > 0) { x.fillStyle = C.muted; x.fillRect(cx + w - 3, y + 3, 2, g.rowH - 6); }
      x.textAlign = "center";
      if (view === "bidask") {
        const mid = cx + w / 2;
        x.textAlign = "right"; x.font = `${c.sellImbalance ? "bold " : ""}11px ui-monospace, SFMono-Regular, Menlo, monospace`;
        x.fillStyle = c.sellImbalance ? C.down : C.text; x.fillText(compact(c.bid), mid - 6, y + g.rowH / 2);
        x.textAlign = "center"; x.font = "11px ui-monospace, SFMono-Regular, Menlo, monospace"; x.fillStyle = C.muted; x.fillText("×", mid, y + g.rowH / 2);
        x.textAlign = "left"; x.font = `${c.buyImbalance ? "bold " : ""}11px ui-monospace, SFMono-Regular, Menlo, monospace`;
        x.fillStyle = c.buyImbalance ? C.up : C.text; x.fillText(compact(c.ask), mid + 6, y + g.rowH / 2);
        x.font = "11px ui-monospace, SFMono-Regular, Menlo, monospace";
      } else {
        x.fillStyle = C.text;
        x.fillText(view === "delta" ? `${c.delta > 0 ? "+" : ""}${compact(c.delta)}` : compact(c.volume), cx + w / 2, y + g.rowH / 2);
      }
    }
    // Stacked imbalances: bars on the right edge of the column (outer = buy, inner = sell); the left edge shows open–close.
    for (const s of b.stacked) {
      const iTop = rowIdx.get(s.to.toFixed(8)), iBot = rowIdx.get(s.from.toFixed(8));
      if (iTop === undefined || iBot === undefined) continue;
      x.fillStyle = s.side === "buy" ? C.up : C.down;
      x.fillRect(s.side === "buy" ? x0 + g.colW - 3 : x0 + g.colW - 7, yOf(iTop) + 1, 3, (iBot - iTop + 1) * g.rowH - 2);
    }
    // Footer: volume, delta, delta %.
    const fy = g.headH + g.rows.length * g.rowH + 6;
    x.textAlign = "center"; x.fillStyle = C.text;
    x.fillText(compact(b.volume), x0 + g.colW / 2, fy + g.rowH / 2);
    x.fillStyle = b.delta >= 0 ? C.up : C.down;
    x.fillText(`${b.delta > 0 ? "+" : ""}${compact(b.delta)}`, x0 + g.colW / 2, fy + g.rowH * 1.5);
    x.fillText(b.deltaPct === null ? "—" : `${(b.deltaPct * 100).toFixed(1)}%`, x0 + g.colW / 2, fy + g.rowH * 2.5);
  });
  const fy = g.headH + g.rows.length * g.rowH + 6;
  x.strokeStyle = C.line; x.lineWidth = 1; x.beginPath(); x.moveTo(0, fy - 3); x.lineTo(g.width, fy - 3); x.stroke();
  x.textAlign = "right"; x.fillStyle = C.muted;
  ["Volume", "Delta", "Delta %"].forEach((l, k) => x.fillText(l, g.axisW - 8, fy + g.rowH * (k + 0.5)));
}

function toCsv(fp: Footprint): string {
  const out = [`# ${fp.label}`, `# basis=${fp.basis} instrument=${fp.instrument} rowSize=${fp.rowSize} timeframeS=${fp.options.timeframeS} version=${fp.version}`, "bar_start_utc,price,bid,ask,unknown,volume,delta,buy_imbalance,sell_imbalance,poc,bar_final"];
  for (const b of fp.bars) for (const c of b.cells) out.push([new Date(b.t0 * 1000).toISOString(), c.price, c.bid, c.ask, c.unknown, c.volume, c.delta, c.buyImbalance ? 1 : 0, c.sellImbalance ? 1 : 0, c.price === b.poc ? 1 : 0, b.final ? 1 : 0].join(","));
  return out.join("\n") + "\n";
}

export function FootprintPanel({ onClose, initialView = "bidask", instrument }: { onClose(): void; initialView?: FootprintView; instrument: string }) {
  const [src, setSrc] = useState<Source | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [view, setView] = useState<FootprintView>(initialView);
  const [tf, setTf] = useState(60);
  const [tick, setTick] = useState("0.05");
  const [rowTicks, setRowTicks] = useState(1);
  const [ratio, setRatio] = useState(3);
  const [stack, setStack] = useState(3);
  const [pick, setPick] = useState("");
  const cvRef = useRef<HTMLCanvasElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const [themeTick, setThemeTick] = useState(0);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    const mo = new MutationObserver(() => setThemeTick((n) => n + 1));
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme", "class"] });
    return () => { window.removeEventListener("keydown", onKey); mo.disconnect(); };
  }, [onClose]);

  const load = async (f: File | undefined) => {
    setError(null);
    if (!f) return;
    if (f.size > MAX_IMPORT_BYTES) { setError("The file is larger than 50 MB."); return; }
    const text = await f.text();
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

  const built = useMemo((): { fp: Footprint } | { error: string } | null => {
    if (!src) return null;
    const t = Number(tick);
    if (!(t > 0)) return { error: "Tick size must be a positive number." };
    const opts = { timeframeS: tf, tick: t, rowTicks, imbalanceRatio: ratio, stackedRows: stack };
    try {
      if (src.kind === "trades") return { fp: footprintFromTrades(src.data.trades, opts) };
      const quotes = src.data.quotes.get(pick) ?? [];
      return { fp: footprintFromIntervals(inferFlowFromSnapshots(quotes).intervals, opts) };
    } catch (e) {
      return { error: (e as Error).message };
    }
  }, [src, tf, tick, rowTicks, ratio, stack, pick]);

  const fp = built && "fp" in built ? built.fp : null;
  const geo = useMemo(() => (fp ? layout(fp, view) : null), [fp, view]);
  useEffect(() => {
    if (cvRef.current && fp && geo && !("error" in geo)) draw(cvRef.current, fp, geo, view);
  }, [fp, geo, view, themeTick]);
  // On a new footprint, bring the latest bar and its close into view (the newest data is on the right).
  useEffect(() => {
    const body = bodyRef.current, wrap = wrapRef.current, cv = cvRef.current;
    if (!body || !wrap || !cv || !geo || "error" in geo) return;
    const lastBar = geo.bars[geo.bars.length - 1];
    const i = geo.rows.findIndex((p) => p <= lastBar.close + 1e-9);
    wrap.scrollLeft = wrap.scrollWidth;
    const y = cv.getBoundingClientRect().top - body.getBoundingClientRect().top + body.scrollTop + geo.headH + Math.max(0, i) * geo.rowH;
    body.scrollTop = Math.max(0, y - body.clientHeight / 2);
  }, [geo]);

  const approx = fp?.basis === "snapshot-approximation";
  const sideTotal = fp ? Object.values(fp.sideMethods).reduce((a, b) => a + b, 0) : 0;
  const last = fp?.bars.at(-1);
  const download = () => {
    if (!fp) return;
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([toCsv(fp)], { type: "text/csv" }));
    a.download = `footprint-${fp.instrument.replace(/[^\w.-]+/g, "_")}-${fp.options.timeframeS}s.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };

  const sel = "h-7 rounded-md border border-line bg-panel-2 px-1.5 text-xs";
  const viewBtn = (id: FootprintView, label: string) => (
    <button key={id} onClick={() => setView(id)} aria-pressed={view === id}
      className={`h-7 px-2.5 text-xs ${view === id ? "bg-accent/15 font-medium text-accent" : "text-muted hover:text-white"}`}>{label}</button>
  );

  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/60 p-2 sm:p-4" onClick={onClose}>
      <div role="dialog" aria-modal="true" aria-label="Footprint" onClick={(e) => e.stopPropagation()}
        className="flex max-h-[92vh] w-full max-w-6xl flex-col overflow-hidden rounded-2xl border border-line bg-panel shadow-2xl">
        <div className="flex items-start gap-3 border-b border-line px-4 py-3">
          <div className="min-w-0 flex-1">
            <h2 className="text-base font-semibold">Footprint</h2>
            <p className="text-xs text-muted">Volume at each price inside each bar, split into bid (sell-initiated) and ask (buy-initiated). Built from a file you load; it stays in this browser.</p>
          </div>
          <button onClick={onClose} aria-label="Close" className="grid h-8 w-8 place-items-center rounded-md text-muted hover:bg-white/[0.06] hover:text-white">✕</button>
        </div>

        <div className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-2 text-xs">
          <label className="inline-flex h-7 cursor-pointer items-center rounded-md border border-line bg-panel-2 px-2.5 font-medium hover:border-accent">
            {src ? "Load another file" : "Load file"}
            <input type="file" accept=".csv,.txt,.jsonl" className="sr-only" aria-label="Load trades CSV or recording" onChange={(e) => { void load(e.target.files?.[0]); e.target.value = ""; }} />
          </label>
          {src?.kind === "recording" && src.data.quotes.size > 1 && (
            <select aria-label="Instrument" className={sel} value={pick} onChange={(e) => setPick(e.target.value)}>
              {[...src.data.quotes.keys()].map((k) => <option key={k} value={k}>{k}</option>)}
            </select>
          )}
          <select aria-label="Bar length" className={sel} value={tf} onChange={(e) => setTf(Number(e.target.value))}>{TIMEFRAMES.map(([s, l]) => <option key={s} value={s}>{l}</option>)}</select>
          <label className="inline-flex items-center gap-1 text-muted">Tick <input aria-label="Tick size" inputMode="decimal" className={`${sel} w-16`} value={tick} onChange={(e) => setTick(e.target.value)} /></label>
          <label className="inline-flex items-center gap-1 text-muted">Row size
            <select aria-label="Row size in ticks" className={sel} value={rowTicks} onChange={(e) => setRowTicks(Number(e.target.value))}>{[1, 2, 4, 5, 10, 20, 50].map((k) => <option key={k} value={k}>{k} tick{k > 1 ? "s" : ""}</option>)}</select>
          </label>
          <label className="inline-flex items-center gap-1 text-muted">Imbalance
            <select aria-label="Imbalance ratio" className={sel} value={ratio} onChange={(e) => setRatio(Number(e.target.value))}>{[1.5, 2, 2.5, 3, 4, 5].map((k) => <option key={k} value={k}>{k * 100}%</option>)}</select>
          </label>
          <label className="inline-flex items-center gap-1 text-muted">Stack
            <select aria-label="Stacked imbalance rows" className={sel} value={stack} onChange={(e) => setStack(Number(e.target.value))}>{[2, 3, 4, 5].map((k) => <option key={k} value={k}>{k} rows</option>)}</select>
          </label>
          <div role="group" aria-label="Cell view" className="ml-auto inline-flex overflow-hidden rounded-md border border-line">
            {viewBtn("bidask", "Bid × Ask")}{viewBtn("volume", "Volume")}{viewBtn("delta", "Delta")}
          </div>
        </div>

        <div ref={bodyRef} className="min-h-0 flex-1 overflow-auto">
          {error && <p role="alert" className="m-4 rounded-md border border-down/40 bg-down/10 px-3 py-2 text-xs text-down">{error}</p>}
          {!src && !error && (
            <div className="space-y-3 p-4 text-xs text-muted">
              <p className="text-sm text-soft">No footprint yet. TradestXPro has no live trade feed: Dhan does not publish individual trades, and the B.33 feed client is not running. Load one of these files:</p>
              <ul className="list-disc space-y-1.5 pl-5">
                <li><b className="text-soft">Trades CSV</b> — one row per executed trade with columns <code>time, price, qty, trade_id</code> and optionally <code>side</code> (B/S). This gives a true footprint. A side column is used as given (marked “file-supplied”); without one the tick rule is applied.</li>
                <li><b className="text-soft">TradestXPro recording</b> (<code>txp-microstructure-v1</code>) — quote snapshots. This gives an <b className="text-soft">approximate</b> footprint: each interval&apos;s volume is placed at its last price on one side.</li>
              </ul>
              <p>Times without a zone are read as IST. Only load data you are entitled to use. Nothing is uploaded.</p>
            </div>
          )}
          {built && "error" in built && <p role="alert" className="m-4 text-xs text-down">{built.error}</p>}
          {fp && (
            <div className="space-y-2 p-3">
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span data-testid="footprint-basis" className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${approx ? "bg-gold/15 text-gold" : "bg-up/15 text-up"}`}>{approx ? "Approximation" : "Trades"}</span>
                <span className="text-soft">{fp.label}</span>
              </div>
              <p className="text-[11px] text-muted">
                {fp.instrument} · {fp.bars.length} bar{fp.bars.length === 1 ? "" : "s"}{fp.bars.length > MAX_BARS ? ` (last ${MAX_BARS} shown)` : ""}
                {fp.bars[0] ? ` · ${istDate(fp.bars[0].t0)} IST` : ""} · row {fp.rowSize}
                {src?.kind === "trades" && src.data.rejected.length > 0 ? ` · ${src.data.rejected.length} rows rejected (first: row ${src.data.rejected[0].row}, ${src.data.rejected[0].reason})` : ""}
                {fp.rejected.length > 0 ? ` · ${fp.rejected.length} events rejected` : ""}
                {sideTotal > 0 ? ` · side: ${Object.entries(fp.sideMethods).map(([k, v]) => `${k} ${Math.round((100 * v) / sideTotal)}%`).join(", ")}` : ""}
              </p>
              {geo && "error" in geo ? <p role="alert" className="text-xs text-down">{geo.error}</p> : (
                <div ref={wrapRef} className="overflow-x-auto rounded-lg border border-line">
                  <canvas ref={cvRef} role="img" aria-label={last ? `Footprint, ${fp.bars.length} bars. Last bar ${ist(last.t0)} IST: volume ${last.volume}, delta ${last.delta}, point of control ${last.poc}.` : "Footprint"} />
                </div>
              )}
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-muted">
                <span><b className="text-up">bold green</b> ask = buy imbalance; <b className="text-down">bold red</b> bid = sell imbalance (diagonal, {ratio * 100}%)</span>
                <span><span className="inline-block h-2 w-2 border border-gold align-middle" /> point of control</span>
                <span>right-edge bars = stacked imbalance, ≥ {stack} rows (outer green buy, inner red sell); left edge = bar open–close</span>
                <span>grey tick = volume with unknown side</span>
                <span className="text-gold">•</span><span className="-ml-3">bar still forming</span>
                <button onClick={download} className="ml-auto rounded-md border border-line px-2 py-1 text-xs text-soft hover:border-accent">Download CSV</button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
