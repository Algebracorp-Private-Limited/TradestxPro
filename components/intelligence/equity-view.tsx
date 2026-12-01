"use client";

import { useRef, useState } from "react";
import { InstrumentSearch } from "@/components/instrument-search";
import { IndexStockPicker, type PickerSelection } from "@/components/index-stock-picker";
import { SetupDetail, type SetupView } from "./setup-detail";
import { Card, Loading, Notice, StatusBadge, inr, fmt, type Prov } from "./ui";

type Row = { symbol: string; setup: SetupView };
const STATUS_RANK: Record<string, number> = { "ENTER IF CONFIRMED": 0, "WAIT FOR CONFIRMATION": 1, WATCHLIST: 2, "NO TRADE": 3, AVOID: 4, "INSUFFICIENT DATA": 5 };
const CHUNK = 50;

export function EquityAI() {
  // What the Analyse button will run: one stock (search or picker) or all stocks of the picked index.
  const [target, setTarget] = useState<{ kind: "one"; symbol: string; label: string } | { kind: "many"; all: boolean; symbols: string[]; label: string } | null>(null);
  const [symbol, setSymbol] = useState<string | null>(null);
  const [horizon, setHorizon] = useState("swing");
  const [capital, setCapital] = useState(500000);
  const [maxRisk, setMaxRisk] = useState(5000);
  const [explain, setExplain] = useState(true);
  const [res, setRes] = useState<{ setup: SetupView; provenance: Prov; analysisId: number | null } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [track, setTrack] = useState<string | null>(null);
  const [batch, setBatch] = useState<{ label: string; total: number; done: number; rows: Row[]; errors: { symbol: string; error: string }[]; running: boolean } | null>(null);
  const [filter, setFilter] = useState<"setups" | "all">("setups");
  const [open, setOpen] = useState<string | null>(null);
  const stop = useRef(false);
  const req = useRef(0); // only the latest single-stock request may update the result
  const searchAt = useRef(0); // a search pick wins over picker updates the user didn't make after it

  const trackPlan = () => {
    if (!res) return;
    setTrack("Saving…");
    fetch("/api/intelligence/plans", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ fromEngine: true, symbol: res.setup.symbol, horizon }) })
      .then(async (r) => { const j = await r.json().catch(() => ({})); setTrack(r.ok ? "Tracking: see Monitor & backtest → Plans." : j.error ?? "Could not track this plan."); }, () => setTrack("Network error"));
  };
  const analyze = async (sym: string, fresh = false) => {
    const id = ++req.current;
    setBusy(true);
    setErr(null);
    setSymbol(sym);
    setTrack(null);
    try {
      const r = await fetch(`/api/intelligence/equity/analyze?symbol=${encodeURIComponent(sym)}&horizon=${horizon}&capital=${capital}&maxRisk=${maxRisk}${explain ? "&explain=1" : ""}${fresh ? "&fresh=1" : ""}`);
      const j = await r.json();
      if (id !== req.current) return;
      if (!r.ok) throw new Error(j.error ?? "Analysis failed");
      setRes(j);
    } catch (e) {
      if (id === req.current) setErr((e as Error).message);
    } finally {
      if (id === req.current) setBusy(false);
    }
  };
  const analyzeAll = async (symbols: string[], label: string) => {
    stop.current = false;
    setErr(null);
    setRes(null);
    setOpen(null);
    setBatch({ label, total: symbols.length, done: 0, rows: [], errors: [], running: true });
    for (let i = 0; i < symbols.length && !stop.current; i += CHUNK) {
      const part = symbols.slice(i, i + CHUNK);
      try {
        const r = await fetch("/api/intelligence/equity/batch", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ symbols: part, horizon, capital, maxRisk }) });
        const j = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(j.error ?? "Analysis failed");
        setBatch((b) => b && { ...b, done: b.done + part.length, rows: [...b.rows, ...(j.results as Row[])], errors: [...b.errors, ...(j.errors ?? [])] });
      } catch (e) {
        setErr((e as Error).message);
        break;
      }
    }
    setBatch((b) => b && { ...b, running: false });
  };
  const run = () => {
    if (!target) return;
    if (target.kind === "one") {
      setBatch(null);
      analyze(target.symbol);
    } else analyzeAll(target.symbols, target.label);
  };
  const onPicker = (s: PickerSelection) => {
    if (s.touchedAt < searchAt.current) return; // e.g. members finished loading after a search pick
    setTarget(s.symbol ? { kind: "one", symbol: s.symbol, label: s.label } : s.members.length ? { kind: "many", all: s.all, symbols: s.members.map((m) => m.symbol), label: s.label } : null);
  };

  const field = "rounded-lg border border-line bg-panel px-2 py-1.5 text-sm";
  const working = busy || Boolean(batch?.running);
  const rows = (batch?.rows ?? [])
    .filter((r) => filter === "all" || ["ENTER IF CONFIRMED", "WAIT FOR CONFIRMATION"].includes(r.setup.status))
    .sort((a, b) => (STATUS_RANK[a.setup.status] ?? 9) - (STATUS_RANK[b.setup.status] ?? 9) || (b.setup.score?.total ?? 0) - (a.setup.score?.total ?? 0));
  const counts = (batch?.rows ?? []).reduce<Record<string, number>>((m, r) => ({ ...m, [r.setup.status]: (m[r.setup.status] ?? 0) + 1 }), {});
  return (
    <div className="space-y-4">
      <Card title="Analyse a stock, or a whole index">
        <div className="space-y-3">
          <InstrumentSearch placeholder="Search an NSE stock — e.g. RELIANCE" onPick={(r) => { searchAt.current = Date.now(); setTarget({ kind: "one", symbol: r.symbol, label: r.symbol }); }} />
          <div className="border-t border-line pt-3">
            <p className="mb-2 text-xs text-muted">…or browse an index (broad market or sectoral). Tick one or more stocks, or leave <b>All stocks</b> to analyse every member.</p>
            <IndexStockPicker disabled={working} field={field} onChange={onPicker} />
          </div>
          <div className="flex flex-wrap items-end gap-2 border-t border-line pt-3 text-xs">
            <label className="space-y-1"><span className="block text-muted">Horizon</span><select className={field} value={horizon} onChange={(e) => setHorizon(e.target.value)}><option value="swing">Swing</option><option value="positional">Positional</option><option value="short-term-investment">Short-term investment</option><option value="intraday">Intraday</option></select></label>
            <label className="space-y-1"><span className="block text-muted">Capital ₹</span><input type="number" className={`${field} w-28`} value={capital} onChange={(e) => setCapital(Number(e.target.value))} /></label>
            <label className="space-y-1"><span className="block text-muted">Max risk ₹</span><input type="number" className={`${field} w-24`} value={maxRisk} onChange={(e) => setMaxRisk(Number(e.target.value))} /></label>
            <label className="flex items-center gap-1.5 pb-2" title="Applies to single-stock analysis"><input type="checkbox" checked={explain} onChange={(e) => setExplain(e.target.checked)} />AI explanation (single stock)</label>
            <button onClick={run} disabled={!target || working} className="rounded-lg bg-accent px-4 py-1.5 text-sm font-semibold text-ink hover:opacity-90 disabled:opacity-50">
              {target?.kind === "many" ? (target.all ? `Analyse all ${target.symbols.length}` : `Analyse ${target.symbols.length} selected`) : "Analyse"}
            </button>
            {batch?.running && <button className="rounded-lg border border-line px-3 py-1.5" onClick={() => { stop.current = true; }}>Stop</button>}
            {symbol && !batch && <button className="rounded-lg border border-line px-3 py-1.5" onClick={() => analyze(symbol, true)} disabled={working}>Refresh</button>}
          </div>
          <p className="text-xs text-muted">{target ? <>Selected: <b className="text-soft">{target.label}</b></> : "Pick a stock or an index, then press Analyse."}</p>
        </div>
      </Card>
      {err && <Notice tone="error">{err}</Notice>}
      {busy && <Loading label="Analysing…" />}

      {batch && (
        <Card title={<span>Results: {batch.label}</span>} right={<span className="text-xs text-muted">{batch.running ? `Analysing… ${batch.done}/${batch.total}` : `${batch.done}/${batch.total} analysed`}</span>}>
          {batch.running && <div className="mb-3 h-1.5 rounded bg-ink"><div className="h-1.5 rounded bg-accent transition-all" style={{ width: `${(batch.done / Math.max(1, batch.total)) * 100}%` }} /></div>}
          <div className="mb-3 flex flex-wrap items-center gap-2 text-xs">
            {Object.entries(counts).sort((a, b) => (STATUS_RANK[a[0]] ?? 9) - (STATUS_RANK[b[0]] ?? 9)).map(([s, n]) => <span key={s} className="flex items-center gap-1"><StatusBadge status={s} /> {n}</span>)}
            <span className="ml-auto flex gap-1">
              <button onClick={() => setFilter("setups")} className={`rounded-md border px-2 py-0.5 ${filter === "setups" ? "border-accent text-accent" : "border-line"}`}>Setups only</button>
              <button onClick={() => setFilter("all")} className={`rounded-md border px-2 py-0.5 ${filter === "all" ? "border-accent text-accent" : "border-line"}`}>All results</button>
            </span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px] text-sm">
              <thead><tr className="text-left text-xs text-muted"><th className="py-1">Stock</th><th>Status</th><th>Setup</th><th className="text-right">Score</th><th className="text-right">Price</th><th className="text-right">Entry</th><th className="text-right">Stop</th><th className="text-right">Target</th><th className="text-right">R:R</th><th /></tr></thead>
              <tbody>
                {rows.map(({ symbol: sym, setup: s }) => (
                  <FragmentRow key={sym} busy={working} open={open === sym} onToggle={() => setOpen(open === sym ? null : sym)} s={s} onFull={() => { setOpen(null); analyze(sym); }} />
                ))}
              </tbody>
            </table>
          </div>
          {!rows.length && !batch.running && <p className="py-3 text-sm text-muted">{filter === "setups" ? "No stock has an entry setup right now. Switch to All results to see why each was skipped." : "No results."}</p>}
          {batch.errors.length > 0 && <p className="mt-2 text-xs text-muted">Not analysed: {batch.errors.map((e) => `${e.symbol} (${e.error})`).join(", ")}</p>}
          <p className="mt-2 text-[11px] text-muted">Ranked by status, then score. Click a row for the full setup; “Full analysis” adds the AI explanation and stores the analysis.</p>
        </Card>
      )}

      {res && !busy && (
        <Card title={<span>{res.setup.name} <span className="font-mono text-xs text-muted">NSE:{res.setup.symbol}{res.setup.sector ? ` · ${res.setup.sector}` : ""}</span></span>} right={res.analysisId ? <span className="text-[10px] text-muted">analysis #{res.analysisId} (stored, immutable)</span> : null}>
          <SetupDetail s={res.setup} provenance={res.provenance} />
          {res.setup.entry && res.setup.stop && (
            <div className="mt-3 flex flex-wrap items-center gap-2 text-xs">
              <button onClick={trackPlan} className="rounded-md border border-line px-3 py-1.5 hover:bg-white/5">Track this plan (paper)</button>
              {track && <span className="text-muted">{track} <a href="/ai-intelligence/monitor?tab=plans" className="text-accent hover:underline">Open monitor</a></span>}
            </div>
          )}
        </Card>
      )}
      <p className="text-[11px] leading-5 text-muted">Conditional setups from end-of-day data. A setup is not a prediction or a recommendation: act only after the stated confirmation, and only after confirming prices with your broker. Stops are not guaranteed fills; gaps can exceed the planned risk.</p>
    </div>
  );
}

function FragmentRow({ s, busy, open, onToggle, onFull }: { s: SetupView; busy: boolean; open: boolean; onToggle: () => void; onFull: () => void }) {
  return (
    <>
      <tr className="cursor-pointer border-t border-line hover:bg-white/5" onClick={onToggle}>
        <td className="py-1.5"><b>{s.symbol}</b><span className="block max-w-48 truncate text-xs text-muted">{s.name}</span></td>
        <td><StatusBadge status={s.status} /></td>
        <td className="max-w-56 truncate text-xs" title={s.setup}>{s.setup}</td>
        <td className="text-right font-mono">{s.score ? fmt(s.score.total, 0) : "—"}</td>
        <td className="text-right font-mono">{inr(s.price)}</td>
        <td className="text-right font-mono text-xs">{s.entry ? `${fmt(s.entry.low)}–${fmt(s.entry.high)}` : "—"}</td>
        <td className="text-right font-mono text-xs">{s.stop ? fmt(s.stop) : "—"}</td>
        <td className="text-right font-mono text-xs">{s.targets?.[0] ? fmt(s.targets[0].price) : "—"}</td>
        <td className="text-right font-mono text-xs">{s.rewardRisk ? fmt(s.rewardRisk, 1) : "—"}</td>
        <td className="text-right text-xs text-muted">{open ? "▲" : "▼"}</td>
      </tr>
      {open && (
        <tr><td colSpan={10} className="border-t border-line bg-ink/40 p-3">
          <SetupDetail s={s} />
          <button onClick={onFull} disabled={busy} className="mt-3 rounded-md border border-line px-3 py-1.5 text-xs hover:bg-white/5 disabled:opacity-50">Full analysis (with AI explanation)</button>
        </td></tr>
      )}
    </>
  );
}
