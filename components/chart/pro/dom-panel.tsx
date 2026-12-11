"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { DepthSnapshot, QuoteEvent } from "@/lib/xchart-pro/contracts/market-data";
import { MAX_IMPORT_BYTES, parseRecording } from "@/lib/xchart-pro/flow/import";
import { domLadder, snapshotFreshness, type DomLadder, type DomSide } from "@/lib/xchart-pro/liquidity/dom";
import { sessionState } from "@/lib/xchart-pro/microstructure/health";
import { RECORD_FORMAT, serialize, toLine } from "@/lib/xchart-pro/microstructure/recorder";
import { HeatmapView } from "./heatmap-view";
import { OrderBookView } from "./orderbook-view";

/**
 * XLiquidity Depth of Market (B.39). Keyed by symbol in the terminal, so a symbol change starts afresh. A read-only price ladder of resting orders.
 *  - Live: five-level depth from the user's own connected broker (Dhan or Angel One), asked for every few seconds
 *    while this panel is open and the tab is visible. Nothing is stored or shared.
 *  - Recording: depth snapshots in a B.33 recording file the user loads; it stays in this browser.
 * There is no order entry here: live trading stays disabled.
 *
 * Heatmap view (B.40): recorded depth over time — the loaded recording, or the snapshots this panel captured in this
 * browser while it was open (kept in memory only, up to SESSION_CAP; downloadable as a recording).
 *
 * Analysis view (B.41): touch changes, withdrawn large levels and refill episodes from the same snapshots; a
 * recording's quote snapshots add the traded volume (live depth carries none).
 */
type Source = "live" | "file";
type FileData = { name: string; depth: Map<string, DepthSnapshot[]>; quotes: Map<string, QuoteEvent[]> };
const NO_QUOTES: QuoteEvent[] = [];
const POLL_MS = 3000;
export const SESSION_CAP = 20_000;
export type DomView = "ladder" | "heatmap" | "analysis";

const istClock = (t: number) => new Date((t + 19_800) * 1000).toISOString().slice(11, 19);
const istDate = (t: number) => new Date((t + 19_800) * 1000).toISOString().slice(0, 10);
const fmtQ = (v: number) => v.toLocaleString("en-IN");
const fmtP = (v: number | null, d = 2) => (v === null ? "—" : v.toFixed(d));

export function DomPanel({ onClose, symbol, initialView = "ladder" }: { onClose(): void; symbol: string; initialView?: DomView }) {
  const [view, setView] = useState<DomView>(initialView);
  const [source, setSource] = useState<Source>("live");
  // Snapshots captured while this panel is open (this browser only), and how many were dropped at the cap.
  const [session, setSession] = useState<{ snaps: DepthSnapshot[]; dropped: number }>({ snaps: [], dropped: 0 });
  const [cum, setCum] = useState(false);
  // Live state
  const [snap, setSnap] = useState<DepthSnapshot | null>(null);
  const [prev, setPrev] = useState<DepthSnapshot | null>(null);
  const [liveMsg, setLiveMsg] = useState<string | null>(null);
  const [paused, setPaused] = useState(false);
  const [now, setNow] = useState(() => Date.now() / 1000);
  const busy = useRef(false);
  const snapRef = useRef<DepthSnapshot | null>(null);
  // File state
  const [file, setFile] = useState<FileData | null>(null);
  const [fileErr, setFileErr] = useState<string | null>(null);
  const [pick, setPick] = useState("");
  const [idx, setIdx] = useState(0);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const poll = useCallback(async () => {
    if (busy.current || document.visibilityState !== "visible") return;
    busy.current = true;
    try {
      const r = await fetch(`/api/charts/depth?symbol=${encodeURIComponent(symbol)}`, { cache: "no-store" });
      const j = (await r.json().catch(() => null)) as { ok?: boolean; status?: string; snapshot?: DepthSnapshot; reason?: string; error?: string } | null;
      if (!r.ok || !j?.ok) { setLiveMsg(j?.error ?? `Depth request failed (${r.status}).`); return; }
      if (j.status !== "ok" || !j.snapshot) { setLiveMsg(j.reason ?? "Depth is unavailable."); snapRef.current = null; setSnap(null); setPrev(null); return; }
      setLiveMsg(null);
      const cur = snapRef.current, next = j.snapshot;
      setPrev(cur && cur.p.instrument === next.p.instrument ? cur : null);
      setSnap(next);
      snapRef.current = next;
      setSession((ss) => {
        const last = ss.snaps[ss.snaps.length - 1];
        if (last && next.p.receiptTime <= last.p.receiptTime) return ss;
        const over = Math.max(0, ss.snaps.length + 1 - SESSION_CAP);
        return { snaps: [...ss.snaps.slice(over), next], dropped: ss.dropped + over };
      });
    } catch {
      setLiveMsg("Depth request failed (network).");
    } finally {
      busy.current = false;
    }
  }, [symbol]);

  useEffect(() => {
    if (source !== "live" || paused) return;
    const first = setTimeout(() => void poll(), 0);
    const id = setInterval(() => void poll(), POLL_MS);
    return () => { clearTimeout(first); clearInterval(id); };
  }, [source, paused, poll]);
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now() / 1000), 1000);
    return () => clearInterval(id);
  }, []);

  const load = async (f: File | undefined) => {
    setFileErr(null);
    if (!f) return;
    if (f.size > MAX_IMPORT_BYTES) { setFileErr("The file is larger than 50 MB."); return; }
    const r = parseRecording(await f.text());
    if ("error" in r) { setFileErr(r.error); return; }
    if (!r.depth.size) { setFileErr("The recording has no depth snapshots (it may hold quotes only). Depth is recorded from the depth feed."); return; }
    const first = [...r.depth.keys()][0];
    setFile({ name: f.name, depth: r.depth, quotes: r.quotes });
    setPick(first);
    setIdx(0);
  };

  const downloadSession = () => {
    const xs = session.snaps;
    if (!xs.length) return;
    const header = { format: RECORD_FORMAT, owner: 0, provider: xs[0].p.provider, entitlement: "user-broker-session", redistribution: "not-permitted", lttOffsetS: 0, startedAt: xs[0].p.receiptTime };
    const text = [JSON.stringify(header), ...xs.map((d) => serialize(toLine({ type: "depth", depth: d })))].join("\n") + "\n";
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([text], { type: "application/x-ndjson" }));
    a.download = `depth-${symbol.replace(/[^\w.-]+/g, "_")}-${new Date(xs[0].p.receiptTime * 1000).toISOString().slice(0, 10)}.jsonl`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };

  const series = useMemo(() => file?.depth.get(pick) ?? [], [file, pick]);
  const fileQuotes = useMemo(() => file?.quotes.get(pick) ?? NO_QUOTES, [file, pick]);
  const ladder: DomLadder | null = useMemo(() => {
    if (source === "live") return snap ? domLadder(snap, prev ?? undefined) : null;
    const s = series[idx];
    return s ? domLadder(s, idx > 0 ? series[idx - 1] : undefined) : null;
  }, [source, snap, prev, series, idx]);

  const fresh = ladder && source === "live" ? snapshotFreshness(ladder.receiptTime, now, sessionState(now) === "open") : null;
  const scale = ladder ? (cum ? ladder.maxCum : ladder.maxQty) || 1 : 1;
  const sel = "h-7 rounded-md border border-line bg-panel-2 px-1.5 text-xs";
  const m = ladder?.metrics;

  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/60 p-2 sm:p-4" onClick={onClose}>
      <div role="dialog" aria-modal="true" aria-label="Depth of Market" onClick={(e) => e.stopPropagation()}
        className="flex max-h-[92vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-line bg-panel shadow-2xl">
        <div className="flex items-start gap-3 border-b border-line px-4 py-3">
          <div className="min-w-0 flex-1">
            <h2 className="text-base font-semibold">Depth of Market</h2>
            <p className="text-xs text-muted">{view === "heatmap" ? "Recorded resting orders by price over time." : view === "analysis" ? "How the recorded book changed, and what the data cannot show." : "Resting buy and sell orders by price."} Read-only: no orders can be placed here.</p>
          </div>
          <button onClick={onClose} aria-label="Close" className="grid h-8 w-8 place-items-center rounded-md text-muted hover:bg-white/[0.06] hover:text-white">✕</button>
        </div>

        <div className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-2 text-xs">
          <div role="group" aria-label="View" className="inline-flex overflow-hidden rounded-md border border-line">
            {([["ladder", "Ladder"], ["heatmap", "Heatmap"], ["analysis", "Analysis"]] as const).map(([id, l]) => (
              <button key={id} onClick={() => setView(id)} aria-pressed={view === id} className={`h-7 px-2.5 text-xs ${view === id ? "bg-accent/15 font-medium text-accent" : "text-muted hover:text-white"}`}>{l}</button>
            ))}
          </div>
          <div role="group" aria-label="Source" className="inline-flex overflow-hidden rounded-md border border-line">
            {([["live", "Live (your broker)"], ["file", "Recording file"]] as const).map(([id, l]) => (
              <button key={id} onClick={() => { if (id !== source) { snapRef.current = null; setSnap(null); setPrev(null); setLiveMsg(null); } setSource(id); }} aria-pressed={source === id} className={`h-7 px-2.5 text-xs ${source === id ? "bg-accent/15 font-medium text-accent" : "text-muted hover:text-white"}`}>{l}</button>
            ))}
          </div>
          {source === "live" && (
            <button onClick={() => setPaused((p) => !p)} aria-pressed={paused} className="h-7 rounded-md border border-line bg-panel-2 px-2.5 hover:border-accent">{paused ? "Resume" : "Pause"}</button>
          )}
          {source === "file" && (<>
            <label className="inline-flex h-7 cursor-pointer items-center rounded-md border border-line bg-panel-2 px-2.5 font-medium hover:border-accent">
              {file ? "Load another file" : "Load recording"}
              <input type="file" accept=".jsonl,.txt" className="sr-only" aria-label="Load recording" onChange={(e) => { void load(e.target.files?.[0]); e.target.value = ""; }} />
            </label>
            {file && file.depth.size > 1 && (
              <select aria-label="Instrument" className={sel} value={pick} onChange={(e) => { setPick(e.target.value); setIdx(0); }}>
                {[...file.depth.keys()].map((k) => <option key={k} value={k}>{k}</option>)}
              </select>
            )}
          </>)}
          {source === "live" && session.snaps.length > 0 && (
            <button onClick={downloadSession} className="h-7 rounded-md border border-line bg-panel-2 px-2.5 hover:border-accent">Download session ({session.snaps.length.toLocaleString("en-IN")})</button>
          )}
          {view === "ladder" && <label className="inline-flex items-center gap-1 text-muted">
            <input type="checkbox" checked={cum} onChange={(e) => setCum(e.target.checked)} /> Cumulative bars
          </label>}
        </div>

        <div className="min-h-0 flex-1 space-y-3 overflow-auto px-4 py-3">
          {source === "live" && (
            <p data-testid="dom-source" className="text-[11px] text-soft">
              <span className="mr-1.5 rounded bg-up/15 px-1.5 py-0.5 font-medium text-up">Broker</span>
              {symbol} · {snap ? snap.p.provider : "five-level depth"} · asked every {POLL_MS / 1000} s while open{paused ? " (paused)" : ""}. A snapshot every few seconds does not show every change in between.
            </p>
          )}
          {source === "live" && liveMsg && <p role="status" className="rounded-lg border border-dashed border-line p-3 text-xs text-muted">{liveMsg}</p>}
          {source === "file" && !file && !fileErr && (
            <p className="rounded-lg border border-dashed border-line p-3 text-xs text-muted">Load a TradestXPro recording (<code>txp-microstructure-v1</code>) that holds depth snapshots. The file is read in this browser only — it is not uploaded, stored or shared.</p>
          )}
          {fileErr && source === "file" && <p role="alert" className="text-xs text-down">{fileErr}</p>}
          {source === "file" && file && series.length > 0 && (
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span data-testid="dom-source" className="rounded bg-gold/15 px-1.5 py-0.5 font-medium text-gold">Recording</span>
              <span className="text-soft">{file.name} · {pick} · {series.length.toLocaleString("en-IN")} snapshots · {istDate(series[0].p.receiptTime)} IST</span>
              {view === "ladder" && <div className="flex w-full items-center gap-2">
                <button aria-label="Previous snapshot" disabled={idx === 0} onClick={() => setIdx((i) => Math.max(0, i - 1))} className="h-7 w-7 rounded-md border border-line disabled:opacity-40">‹</button>
                <input type="range" aria-label="Snapshot" min={0} max={series.length - 1} value={idx} onChange={(e) => setIdx(Number(e.target.value))} className="min-w-0 flex-1" />
                <button aria-label="Next snapshot" disabled={idx >= series.length - 1} onClick={() => setIdx((i) => Math.min(series.length - 1, i + 1))} className="h-7 w-7 rounded-md border border-line disabled:opacity-40">›</button>
                <span className="font-mono text-muted">{istClock(series[idx].p.receiptTime)}</span>
              </div>}
            </div>
          )}

          {view === "heatmap" && (source === "live"
            ? <HeatmapView snaps={session.snaps} label={`Captured in this browser while the panel was open${session.dropped ? ` (oldest ${session.dropped.toLocaleString("en-IN")} dropped)` : ""}; not stored. Keep the panel open to build history, or load a recording`} />
            : file && series.length > 0 && <HeatmapView snaps={series} label="Recording" />)}
          {view === "analysis" && (source === "live"
            ? <OrderBookView snaps={session.snaps} quotes={NO_QUOTES} label="Captured in this browser while the panel was open" />
            : file && series.length > 0 && <OrderBookView snaps={series} quotes={fileQuotes} label="Recording" />)}
          {view === "ladder" && ladder && m && (<>
            <div data-testid="dom-metrics" className="grid grid-cols-2 gap-2 text-xs sm:grid-cols-4">
              <Stat label="Best bid / ask" value={`${fmtP(m.bestBid)} / ${fmtP(m.bestAsk)}`} />
              <Stat label="Spread" value={m.spread === null ? "—" : fmtP(m.spread)} />
              <Stat label="Mid · microprice" value={`${fmtP(m.mid)} · ${fmtP(m.microprice)}`} title="Microprice: the touch prices weighted by the opposite side's size." />
              <Stat label={`Imbalance (${m.depth} levels)`} value={m.imbalance === null ? "—" : `${m.imbalance >= 0 ? "+" : ""}${(m.imbalance * 100).toFixed(0)}%`} tone={m.imbalance === null ? undefined : m.imbalance > 0 ? "up" : m.imbalance < 0 ? "down" : undefined} title="(bid − ask) / (bid + ask) of displayed quantity. Resting orders only, not trades." />
            </div>
            <p className="text-[11px] text-muted">
              {ladder.levels.bids} bid and {ladder.levels.asks} ask levels · received {istClock(ladder.receiptTime)} IST
              {fresh && <> · <span className={fresh.state === "fresh" ? "text-up" : fresh.state === "stale" ? "text-down" : "text-soft"}>{fresh.state === "fresh" ? `${Math.round(fresh.ageS)} s old` : fresh.state === "stale" ? `stale: ${Math.round(fresh.ageS)} s old` : "market closed: last snapshot"}</span></>}
              {" "}· the provider gives no time for the book itself.
            </p>
            {!ladder.check.ok && <p role="alert" className="text-[11px] text-down">Book check: {ladder.check.problems.slice(0, 3).join("; ")}</p>}

            <div className="overflow-hidden rounded-lg border border-line">
              <table className="w-full table-fixed font-mono text-xs" aria-label="Depth ladder">
                <thead className="bg-panel-2 text-[11px] text-muted">
                  <tr>
                    <th className="hidden w-14 px-2 py-1.5 text-right font-medium sm:table-cell">Orders</th>
                    <th className="px-2 py-1.5 text-right font-medium">Bid size</th>
                    <th className="w-24 px-2 py-1.5 text-center font-medium sm:w-28">Price</th>
                    <th className="px-2 py-1.5 text-left font-medium">Ask size</th>
                    <th className="hidden w-14 px-2 py-1.5 text-left font-medium sm:table-cell">Orders</th>
                  </tr>
                </thead>
                <tbody>
                  {ladder.rows.map((r) => (
                    <tr key={r.price} className={`border-t border-line ${r.best ? "bg-white/[0.03]" : ""}`}>
                      <td className="hidden px-2 py-1 text-right text-muted sm:table-cell">{r.bid?.orders ?? ""}</td>
                      <td className="relative px-2 py-1 text-right">{r.bid && <Bar side={r.bid} cum={cum} scale={scale} dir="bid" />}</td>
                      <td className={`px-2 py-1 text-center font-semibold ${r.best === "bid" ? "text-up" : r.best === "ask" ? "text-down" : ""}`}>{r.price.toFixed(2)}</td>
                      <td className="relative px-2 py-1 text-left">{r.ask && <Bar side={r.ask} cum={cum} scale={scale} dir="ask" />}</td>
                      <td className="hidden px-2 py-1 text-left text-muted sm:table-cell">{r.ask?.orders ?? ""}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="text-[11px] text-muted">
              Sizes are resting orders at the time of the snapshot, not traded volume. {ladder.changeBasis ? "+/− is the change in displayed size since the previous snapshot at that price: it may be fills, cancellations or new orders, which the data cannot tell apart. Prices that were outside the previous snapshot's levels show no change." : "Changes appear from the second snapshot."} Only the levels the source sends are shown; gaps between prices are not filled.
            </p>
          </>)}
        </div>
      </div>
    </div>
  );
}

function Bar({ side, cum, scale, dir }: { side: DomSide; cum: boolean; scale: number; dir: "bid" | "ask" }) {
  const v = cum ? side.cum : side.qty;
  const pct = Math.max(2, Math.min(100, (100 * v) / scale));
  const ch = side.change;
  return (
    <>
      <span aria-hidden className={`absolute inset-y-0.5 ${dir === "bid" ? "right-0 bg-up/15" : "left-0 bg-down/15"} rounded-sm`} style={{ width: `${pct}%` }} />
      <span className={`relative inline-flex items-baseline gap-1 ${dir === "bid" ? "flex-row-reverse" : ""}`}>
        <span className="font-semibold">{fmtQ(v)}</span>
        {ch !== null && ch !== 0 && !cum && <span className={`text-[10px] ${ch > 0 ? "text-up" : "text-down"}`} title="Change in displayed size since the previous snapshot">{ch > 0 ? "+" : "−"}{fmtQ(Math.abs(ch))}</span>}
      </span>
    </>
  );
}

function Stat({ label, value, tone, title }: { label: string; value: string; tone?: "up" | "down"; title?: string }) {
  return (
    <div className="rounded-lg border border-line bg-panel-2 px-2.5 py-1.5" title={title}>
      <div className="text-[10px] uppercase tracking-wide text-muted">{label}</div>
      <div className={`font-mono text-sm ${tone === "up" ? "text-up" : tone === "down" ? "text-down" : ""}`}>{value}</div>
    </div>
  );
}
