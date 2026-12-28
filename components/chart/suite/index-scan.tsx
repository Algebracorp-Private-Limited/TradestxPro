"use client";

import { useEffect, useRef, useState } from "react";
import { completedCount } from "@/lib/xchart-pro/pattern-markers";
import { exchangeOf } from "@/lib/xchart-suite/workspaces";
import { cleanParams, type ModuleEngine } from "@/lib/xchart-suite/engines";
import type { Bar, Param } from "@/lib/xchart-suite/engines/envelope";
import { indexLabel } from "@/lib/index-groups";
import { MAX_SCAN, SCAN_CONCURRENCY, contractSymbol, failedRow, indexUnderlying, runLimited, scanRow, stockSymbol, type ScanRow } from "@/lib/xchart-suite/scan";
import { loadMembers } from "./instrument-bar";

type Target = { symbol: string; name: string };
type BarsReply = { ok?: boolean; bars?: Bar[]; source?: string; error?: string; notice?: string };
type ChainReply = { exchange: "NFO" | "BFO"; selectedExpiry: string | null; chain: { strike: number; ce: { token: string } | null; pe: { token: string } | null }[] };

async function bars(symbol: string, tf: string): Promise<BarsReply> {
  const r = await fetch(`/api/charts/bars?symbol=${encodeURIComponent(symbol)}&tf=${encodeURIComponent(tf)}`);
  const j = (await r.json().catch(() => ({}))) as BarsReply;
  return r.ok ? j : { error: j.error ?? `HTTP ${r.status}` };
}

/** Strikes nearest the underlying's last close, call and put for each (at most `n` strikes). */
async function optionTargets(underlying: string, spotSymbol: string, tf: string, expiry: string, n = 10): Promise<{ targets: Target[]; note: string }> {
  const r = await fetch(`/api/derivatives/contracts?underlying=${encodeURIComponent(underlying)}${expiry ? `&expiry=${expiry}` : ""}`);
  const c = (await r.json().catch(() => ({}))) as ChainReply & { error?: string };
  if (!r.ok || !c.chain?.length) throw new Error(c.error ?? `No listed options for ${underlying}.`);
  const s = await bars(spotSymbol, tf);
  const spot = s.bars?.at(-1)?.c;
  if (!spot) throw new Error(`No price for ${underlying}, so the strikes nearest the price cannot be chosen.`);
  const near = [...c.chain].sort((a, b) => Math.abs(a.strike - spot) - Math.abs(b.strike - spot)).slice(0, n).sort((a, b) => a.strike - b.strike);
  const targets: Target[] = [];
  for (const row of near) for (const [side, leg] of [["CE", row.ce], ["PE", row.pe]] as const) if (leg) targets.push({ symbol: contractSymbol(c.exchange, leg.token), name: `${underlying} ${c.selectedExpiry} ${row.strike} ${side}` });
  return { targets, note: `${underlying} options, expiry ${c.selectedExpiry}, the ${near.length} strikes nearest ${spot.toFixed(2)}. A contract has bars only from its listing, so near expiries have short histories: pick a later expiry, or an intraday timeframe (needs a live broker login).` };
}

/**
 * Runs the workspace's module engine on every stock of the selected index, or on the option strikes nearest the
 * price, each on its own completed bars from the chart-data route. The table lists each engine's own headline and
 * metrics; nothing is re-scored, ranked by expected profit or merged.
 */
export function IndexScan({ engine, params, index, stock, tf, product, onOpen }: {
  engine: ModuleEngine; params: Record<string, Param>; index: string; stock: string | null; tf: string; product: string; onOpen: (symbol: string) => void;
}) {
  const [target, setTarget] = useState<"stocks" | "index-options" | "stock-options">("stocks");
  const [rows, setRows] = useState<(ScanRow | null)[]>([]);
  const [state, setState] = useState<{ running: boolean; note: string; error?: string }>({ running: false, note: "" });
  const stop = useRef(false);
  const idxU = indexUnderlying(index);
  const optU = target === "index-options" ? idxU : target === "stock-options" ? stock : null;
  const [expiries, setExpiries] = useState<{ u: string; list: string[] } | null>(null);
  const [expiry, setExpiry] = useState("");
  useEffect(() => {
    if (!optU) return;
    let live = true;
    fetch(`/api/derivatives/contracts?underlying=${encodeURIComponent(optU)}`).then((r) => r.json()).then((j) => live && setExpiries({ u: optU, list: j.optionExpiries ?? [] })).catch(() => live && setExpiries({ u: optU, list: [] }));
    return () => { live = false; };
  }, [optU]);
  const expList = expiries?.u === optU ? expiries.list : [];

  const run = async () => {
    stop.current = false;
    setRows([]);
    setState({ running: true, note: "Preparing…" });
    let targets: Target[] = [];
    let note = "";
    try {
      if (target === "stocks") {
        const m = await loadMembers(index);
        targets = m.slice(0, MAX_SCAN).map((x) => ({ symbol: stockSymbol(x.symbol), name: x.name }));
        note = `${indexLabel(index)}: ${targets.length}${m.length > targets.length ? ` of ${m.length}` : ""} stocks.`;
      } else if (target === "index-options" && idxU) {
        ({ targets, note } = await optionTargets(idxU, `NSEIDX:${index}`, tf, expiry));
      } else if (target === "stock-options" && stock) {
        ({ targets, note } = await optionTargets(stock, stockSymbol(stock), tf, expiry));
      }
    } catch (e) {
      setState({ running: false, note: "", error: (e as Error).message });
      return;
    }
    if (!targets.length) { setState({ running: false, note: "", error: "Nothing to scan for this choice." }); return; }
    setRows(targets.map(() => null));
    setState({ running: true, note });
    const p = cleanParams(engine, params);
    const now = Math.floor(Date.now() / 1000);
    await runLimited(targets, SCAN_CONCURRENCY, async (t) => {
      try {
        const b = await bars(t.symbol, tf);
        if (b.error) return failedRow(t.symbol, t.name, "error", b.error);
        const list = b.bars ?? [];
        if (!list.length) return failedRow(t.symbol, t.name, "no-data", b.notice ?? "No price history for this instrument and timeframe.");
        const done = completedCount(list.map((x) => x.t), tf, now);
        const out = engine.run({ instrument: t.symbol, exchange: exchangeOf(t.symbol).exchange, timeframe: tf, source: b.source || "chart data", bars: list.slice(0, done) }, p);
        return scanRow(t.symbol, t.name, out, b.source || "chart data");
      } catch (e) {
        return failedRow(t.symbol, t.name, "error", (e as Error).message);
      }
    }, (r, i) => setRows((old) => old.map((x, j) => (j === i ? r : x))), () => stop.current);
    setState((s) => ({ ...s, running: false }));
  };

  const done = rows.filter(Boolean).length;
  const ok = rows.filter((r) => r?.status === "ok").length;
  return (
    <div className="space-y-2 text-xs" data-testid="ws-scan">
      <div className="flex flex-wrap items-center gap-2">
        <label className="flex items-center gap-1 text-muted">Scan
          <select aria-label="Scan target" value={target} onChange={(e) => setTarget(e.target.value as typeof target)} className="h-7 rounded-md border border-line bg-ink px-1.5 text-soft" disabled={state.running}>
            <option value="stocks">All stocks of {indexLabel(index)}</option>
            {idxU && <option value="index-options">{indexLabel(index)} options (strikes nearest the price)</option>}
            {stock && <option value="stock-options">{stock} options (strikes nearest the price)</option>}
          </select>
        </label>
        {optU && expList.length > 0 && (
          <label className="flex items-center gap-1 text-muted">Expiry
            <select aria-label="Scan expiry" value={expList.includes(expiry) ? expiry : expList[0]} onChange={(e) => setExpiry(e.target.value)} className="h-7 rounded-md border border-line bg-ink px-1.5 text-soft" disabled={state.running}>
              {expList.map((x) => <option key={x} value={x}>{x}</option>)}
            </select>
          </label>
        )}
        <span className="text-muted">on {tf}</span>
        {state.running
          ? <button type="button" onClick={() => { stop.current = true; }} className="h-7 rounded-md border border-line px-3 text-soft hover:bg-white/5">Stop</button>
          : <button type="button" onClick={run} data-testid="ws-scan-run" className="h-7 rounded-md px-3 font-semibold text-white" style={{ background: "var(--ws-accent)" }}>Run {product} on all</button>}
        {rows.length ? <span className="text-muted" role="status">{done}/{rows.length} done · {ok} with a result{state.running ? "…" : ""}</span> : null}
      </div>
      {state.note && <p className="text-muted">{state.note} Each row is {product} on that instrument&apos;s own completed bars; open a row to see it on the chart.</p>}
      {state.error && <p className="text-gold" role="alert">{state.error}</p>}
      {rows.length > 0 && (
        <div className="max-h-[420px] overflow-auto rounded-md border border-line">
          <table className="w-full text-left">
            <thead className="sticky top-0 bg-panel text-muted"><tr><th className="px-2 py-1">Instrument</th><th className="px-2 py-1">Result</th><th className="px-2 py-1">Details</th><th className="px-2 py-1">Validation</th><th /></tr></thead>
            <tbody>
              {rows.map((r, i) => r ? (
                <tr key={r.symbol} className="border-t border-line align-top" data-testid="ws-scan-row">
                  <td className="px-2 py-1"><span className="font-mono text-soft">{r.symbol.replace(/^NSE:/, "")}</span><br /><span className="text-muted">{r.name}</span></td>
                  <td className={`px-2 py-1 ${r.status === "ok" ? "text-soft" : "text-muted"}`}>{r.headline}</td>
                  <td className="px-2 py-1 text-muted">{r.metrics.map((m) => <div key={m.label}>{m.label}: <span className="text-soft">{m.value}</span></div>)}</td>
                  <td className="px-2 py-1 text-muted">{r.validation}</td>
                  <td className="px-2 py-1"><button type="button" onClick={() => onOpen(r.symbol)} className="rounded border border-line px-2 py-0.5 text-soft hover:bg-white/5">Open</button></td>
                </tr>
              ) : (
                <tr key={i} className="border-t border-line"><td colSpan={5} className="px-2 py-1 text-muted">…</td></tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
