"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { resolveSelection, scanEstimate, type Universe } from "@/lib/agent/scanplan";
import type { ScanRow } from "@/lib/agent/service";
import type { ScanSettings, TelegramSettings } from "@/lib/agent/store";
import { api, post, fmt, Badge, Conviction, input, btn, primary, type SettingsView } from "./ui";

// Option universe pickers, scan controls (start / stop / pause until), scan selection and alert settings.

export function useUniverse() {
  const [u, setU] = useState<Universe | null>(null);
  const [err, setErr] = useState("");
  useEffect(() => {
    api<Universe>("/api/agent/universe").then(setU).catch((e) => setErr((e as Error).message));
  }, []);
  return { universe: u, error: err };
}

type QuickRow = Omit<ScanRow, "msg" | "sigKey">;

// ------------------------------------------------------------------ results table
export function ScanResults({ rows, onAnalyse, title }: { rows: QuickRow[]; onAnalyse?: (symbol: string) => void; title?: string }) {
  const sorted = [...rows].sort((a, b) => b.conviction - a.conviction || Math.abs(b.score) - Math.abs(a.score));
  return (
    <div className="overflow-x-auto">
      {title && <p className="mb-2 text-xs text-muted">{title}</p>}
      <table className="w-full text-sm">
        <thead className="text-left text-xs text-muted">
          <tr><th className="p-1.5">Symbol</th><th className="p-1.5">Style</th><th className="p-1.5">Bias</th><th className="p-1.5">Rules</th><th className="p-1.5">Claude</th><th className="p-1.5" title="Rule strength and Claude's confidence combined; not a win probability">Conviction</th><th className="p-1.5">Pick</th><th className="p-1.5" title="Model chance of finishing beyond the expiry breakeven">Model odds</th><th className="p-1.5">Notes</th><th /></tr>
        </thead>
        <tbody>
          {sorted.map((r) => (
            <tr key={`${r.symbol}${r.style}`} className="border-t border-line">
              <td className="p-1.5 font-semibold">{r.symbol}</td>
              <td className="p-1.5 text-muted">{r.style}</td>
              <td className={`p-1.5 font-mono ${r.score >= 22 ? "text-up" : r.score <= -22 ? "text-down" : ""}`}>{r.score > 0 ? "+" : ""}{r.score}</td>
              <td className="p-1.5"><Badge v={r.action} /></td>
              <td className="p-1.5">{r.claude ? <Badge v={r.claude} /> : "–"}</td>
              <td className="p-1.5">{r.signal ? <Conviction v={r.conviction} /> : "–"}</td>
              <td className="p-1.5 font-mono">{r.pick ?? "–"}</td>
              <td className="p-1.5 font-mono">{r.probProfit !== null ? `${r.probProfit}%` : "–"}</td>
              <td className="p-1.5 text-xs">{r.error ?? r.summary} {r.status && <b>{r.status}</b>}</td>
              <td className="p-1.5">{onAnalyse && !r.error && <button className={`${btn} px-2 py-1 text-xs`} onClick={() => onAnalyse(r.symbol)}>Analyse</button>}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// ------------------------------------------------------------------ Analyse tab: two lists
export function UniversePicker({ universe, error, style, onPick }: { universe: Universe | null; error: string; style: "intraday" | "positional"; onPick: (symbol: string) => void }) {
  const [sector, setSector] = useState("");
  const [q, setQ] = useState("");
  const [rows, setRows] = useState<QuickRow[]>([]);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [scanErr, setScanErr] = useState("");
  const stop = useRef(false);

  const stocks = useMemo(() => {
    if (!universe) return [];
    const list = sector ? universe.sectors.find((s) => s.sector === sector)?.stocks ?? [] : universe.sectors.flatMap((s) => s.stocks);
    const needle = q.trim().toUpperCase();
    return needle ? list.filter((s) => s.symbol.includes(needle) || s.name.toUpperCase().includes(needle)) : list;
  }, [universe, sector, q]);
  const total = universe?.sectors.reduce((a, s) => a + s.stocks.length, 0) ?? 0;

  const scanList = async (symbols: string[]) => {
    stop.current = false;
    setRows([]);
    setScanErr("");
    setProgress({ done: 0, total: symbols.length });
    for (let i = 0; i < symbols.length && !stop.current; i += 4) {
      const batch = symbols.slice(i, i + 4);
      try {
        const r = await post<{ rows: QuickRow[] }>("/api/agent/scan", { action: "quick", symbols: batch, styles: [style] });
        setRows((prev) => [...prev, ...r.rows]);
      } catch (e) {
        setScanErr((e as Error).message);
        break;
      }
      setProgress({ done: Math.min(i + 4, symbols.length), total: symbols.length });
    }
    setProgress(null);
  };

  if (error) return <p className="text-sm text-down">{error}</p>;
  if (!universe) return <p className="text-sm text-muted">Loading the F&amp;O list…</p>;
  return (
    <div className="space-y-4">
      <div>
        <p className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-muted">Index options</p>
        <div className="flex flex-wrap gap-1.5">
          {universe.indices.map((i) => <button key={i.symbol} title={i.name} className={`${btn} px-2.5 py-1 text-xs`} onClick={() => onPick(i.symbol)}>{i.symbol}</button>)}
        </div>
      </div>
      <div>
        <p className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-muted">Stock options ({total} F&amp;O stocks, by sector)</p>
        <div className="grid gap-2 sm:grid-cols-[minmax(0,18rem)_minmax(0,14rem)_auto]">
          <select className={input} value={sector} onChange={(e) => { setSector(e.target.value); setRows([]); }} aria-label="Sector">
            <option value="">All sectors ({total})</option>
            {universe.sectors.map((s) => <option key={s.sector} value={s.sector}>{s.sector} ({s.stocks.length})</option>)}
          </select>
          <input className={input} placeholder="Search stock" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search stock" />
          {sector && (progress
            ? <button className={btn} onClick={() => { stop.current = true; }}>Stop ({progress.done}/{progress.total})</button>
            : <button className={btn} onClick={() => scanList(stocks.map((s) => s.symbol))} title="Quick rules-only scan of every stock in this sector (no Claude cost)">Scan this sector ({stocks.length})</button>)}
        </div>
        <div className="mt-2 flex max-h-40 flex-wrap gap-1.5 overflow-y-auto">
          {stocks.map((s) => <button key={s.symbol} title={s.name} className={`${btn} px-2 py-1 text-xs`} onClick={() => onPick(s.symbol)}>{s.symbol}</button>)}
          {!stocks.length && <p className="text-xs text-muted">No matching F&amp;O stock.</p>}
        </div>
      </div>
      {scanErr && <p className="text-sm text-down">{scanErr}</p>}
      {rows.length > 0 && <ScanResults rows={rows} onAnalyse={onPick} title={`${sector} · quick scan (rules only, ${style}). Click Analyse for the full recommendation with Claude and trade math.`} />}
    </div>
  );
}

// ------------------------------------------------------------------ scan controls
export function ScanControls({ view, onChange }: { view: SettingsView; onChange: (v: SettingsView) => void }) {
  const [until, setUntil] = useState("");
  const [send, setSend] = useState(true);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const control = async (body: Record<string, unknown>) => {
    setBusy(true); setMsg("");
    try { onChange(await post<SettingsView>("/api/agent/settings", body)); } catch (e) { setMsg((e as Error).message); }
    setBusy(false);
  };
  const runNow = async () => {
    setBusy(true); setMsg("");
    try {
      const r = await post<{ total: number; done?: boolean; remaining?: number }>("/api/agent/scan", { action: "run", send });
      setMsg(r.done ? `Scanned ${r.total}. ${send ? "Results sent to Telegram." : ""} See "Last scan" below.` : `Scanned ${r.total - (r.remaining ?? 0)} of ${r.total}; the scheduler finishes the rest in market hours.`);
      onChange(await api<SettingsView>("/api/agent/settings"));
    } catch (e) { setMsg((e as Error).message); }
    setBusy(false);
  };
  const st = view.run.state;
  const tone = st === "running" ? "border-up text-up" : st === "paused" ? "border-gold text-gold" : "border-down text-down";
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-3">
        <span className={`rounded-full border px-3 py-1 text-sm font-semibold ${tone}`}>{st === "running" ? "● " : st === "paused" ? "❚❚ " : "■ "}{view.run.label}</span>
        <span className="text-sm text-muted">{view.selection.count} symbols × {view.scan.styles.length} style(s) · every {view.scan.interval} min · ~{view.selection.minutes} min per scan · next {view.status.nextScan}</span>
      </div>
      <div className="flex flex-wrap items-end gap-2">
        {st === "stopped" ? <button className={primary} disabled={busy} onClick={() => control({ control: "start" })}>▶ Start scans</button>
          : <button className={`${btn} border-down text-down`} disabled={busy} onClick={() => control({ control: "stop" })}>■ Stop scans</button>}
        {st === "paused" && <button className={btn} disabled={busy} onClick={() => control({ control: "resume" })}>Resume now</button>}
        <label className="text-xs text-muted">Pause until (inclusive)
          <input type="date" className={input} value={until} onChange={(e) => setUntil(e.target.value)} />
        </label>
        <button className={btn} disabled={busy || !until} onClick={() => control({ control: "pause", until })}>❚❚ Pause</button>
      </div>
      <p className="text-xs text-muted">Stopped or paused: no scans and no Claude cost. Open positions are still monitored. A pause resumes automatically the day after the chosen date.</p>
      <div className="flex flex-wrap items-center gap-3 border-t border-line pt-3">
        <button className={btn} disabled={busy} onClick={runNow}>{busy ? "Working…" : "Run a full scan now"}</button>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={send} onChange={(e) => setSend(e.target.checked)} /> send results to Telegram</label>
        {view.job && (
          <span className="text-sm text-gold">Scanning {view.job.done}/{view.job.total}…
            <button className={`${btn} ml-2 px-2 py-0.5 text-xs`} onClick={async () => { await post("/api/agent/scan", { action: "cancel" }); onChange(await api<SettingsView>("/api/agent/settings")); }}>Cancel</button>
          </span>
        )}
      </div>
      {msg && <p className="text-sm text-soft">{msg}</p>}
    </div>
  );
}

// ------------------------------------------------------------------ scan selection
export function SelectionBuilder({ view, universe, onSave }: { view: SettingsView; universe: Universe | null; onSave: (scan: Partial<ScanSettings>) => Promise<void> }) {
  const [v, setV] = useState<ScanSettings>({ ...view.scan });
  const [q, setQ] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const count = universe ? resolveSelection(v, universe).length : 0;
  const est = scanEstimate(count, v.styles.length);
  const toggle = (list: string[], x: string) => (list.includes(x) ? list.filter((y) => y !== x) : [...list, x]);
  const allStocks = useMemo(() => universe?.sectors.flatMap((s) => s.stocks.map((st) => ({ ...st, sector: s.sector }))) ?? [], [universe]);
  const matches = q.trim() ? allStocks.filter((s) => s.symbol.includes(q.trim().toUpperCase()) || s.name.toUpperCase().includes(q.trim().toUpperCase())).slice(0, 30) : [];
  if (!universe) return <p className="text-sm text-muted">Loading the F&amp;O list…</p>;
  return (
    <form className="space-y-4" onSubmit={async (e) => { e.preventDefault(); await onSave(v); }}>
      <div>
        <p className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-muted">Index options</p>
        <div className="flex flex-wrap gap-3">
          {universe.indices.map((i) => (
            <label key={i.symbol} className="flex items-center gap-1.5 text-sm"><input type="checkbox" checked={v.indices.includes(i.symbol)} onChange={() => setV({ ...v, indices: toggle(v.indices, i.symbol) })} />{i.symbol}</label>
          ))}
        </div>
      </div>
      <div>
        <p className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-muted">Whole sectors (every F&amp;O stock in the sector)</p>
        <div className="grid gap-1 sm:grid-cols-2 lg:grid-cols-3">
          {universe.sectors.map((s) => (
            <div key={s.sector} className="text-sm">
              <label className="flex items-center gap-1.5"><input type="checkbox" checked={v.sectors.includes(s.sector)} onChange={() => setV({ ...v, sectors: toggle(v.sectors, s.sector) })} />{s.sector} <span className="text-muted">({s.stocks.length})</span>
                <button type="button" className="ml-1 text-xs text-accent" onClick={() => setOpen(open === s.sector ? null : s.sector)}>{open === s.sector ? "hide" : "pick stocks"}</button>
              </label>
              {open === s.sector && (
                <div className="mb-2 ml-5 mt-1 flex flex-wrap gap-1">
                  {s.stocks.map((st) => (
                    <button type="button" key={st.symbol} title={st.name} onClick={() => setV({ ...v, stocks: toggle(v.stocks, st.symbol) })}
                      className={`rounded border px-1.5 py-0.5 text-xs ${v.stocks.includes(st.symbol) || v.sectors.includes(s.sector) ? "border-accent text-accent" : "border-line text-muted"}`}>{st.symbol}</button>
                  ))}
                </div>
              )}
            </div>
          ))}
        </div>
      </div>
      <div>
        <p className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-muted">Individual stocks</p>
        <input className={`${input} max-w-xs`} placeholder="Search to add a stock" value={q} onChange={(e) => setQ(e.target.value)} />
        {matches.length > 0 && (
          <div className="mt-1.5 flex flex-wrap gap-1">
            {matches.map((s) => <button type="button" key={s.symbol} title={`${s.name} · ${s.sector}`} className={`${btn} px-2 py-0.5 text-xs`} onClick={() => { setV({ ...v, stocks: [...new Set([...v.stocks, s.symbol])] }); setQ(""); }}>+ {s.symbol}</button>)}
          </div>
        )}
        <div className="mt-2 flex flex-wrap gap-1">
          {v.stocks.map((s) => <button type="button" key={s} className="rounded border border-accent px-2 py-0.5 text-xs text-accent" onClick={() => setV({ ...v, stocks: v.stocks.filter((x) => x !== s) })} aria-label={`Remove ${s}`}>{s} ✕</button>)}
          {!v.stocks.length && <span className="text-xs text-muted">None added.</span>}
        </div>
      </div>
      <div className="grid items-end gap-3 border-t border-line pt-3 sm:grid-cols-3 lg:grid-cols-6">
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={v.styles.includes("intraday")} onChange={(e) => setV({ ...v, styles: e.target.checked ? [...new Set([...v.styles, "intraday" as const])] : v.styles.filter((x) => x !== "intraday") })} /> Intraday</label>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={v.styles.includes("positional")} onChange={(e) => setV({ ...v, styles: e.target.checked ? [...new Set([...v.styles, "positional" as const])] : v.styles.filter((x) => x !== "positional") })} /> Positional</label>
        <label className="text-xs text-muted">Every (min)<input className={input} type="number" min={5} step={5} value={v.interval} onChange={(e) => setV({ ...v, interval: Number(e.target.value) })} /></label>
        <label className="text-xs text-muted lg:col-span-2">Window (IST)<span className="flex gap-1"><input aria-label="Scan start" className={input} value={v.start} onChange={(e) => setV({ ...v, start: e.target.value })} /><input aria-label="Scan end" className={input} value={v.end} onChange={(e) => setV({ ...v, end: e.target.value })} /></span></label>
        <label className="text-xs text-muted">No intraday entries after<input className={input} value={v.intradayCutoff} onChange={(e) => setV({ ...v, intradayCutoff: e.target.value })} /></label>
        <label className="text-xs text-muted">Claude in scans
          <select className={input} value={v.llm} onChange={(e) => setV({ ...v, llm: e.target.value as ScanSettings["llm"] })}>
            <option value="on_signal">Only on signals</option><option value="always">Every symbol</option><option value="never">Never (free)</option>
          </select>
        </label>
        <label className="text-xs text-muted">Max Claude reviews per scan<input className={input} type="number" min={0} max={30} value={v.maxClaude} onChange={(e) => setV({ ...v, maxClaude: Number(e.target.value) })} /></label>
        <label className="flex items-center gap-2 text-sm lg:col-span-2"><input type="checkbox" checked={v.quiet} onChange={(e) => setV({ ...v, quiet: e.target.checked })} /> Quiet: skip the digest when there&apos;s no new trade</label>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <button className={primary} type="submit" disabled={!count || count > 120}>Save selection</button>
        <span className={`text-sm ${count > 120 ? "text-down" : "text-muted"}`}>
          {count} symbols · ~{est.minutes} min per scan · up to {v.maxClaude} Claude review{v.maxClaude === 1 ? "" : "s"} (≈₹{v.maxClaude * 4}) per scan{count > 120 ? " · limit is 120" : ""}
        </span>
      </div>
    </form>
  );
}

// ------------------------------------------------------------------ alerts
export function AlertSettings({ view, onSave }: { view: SettingsView; onSave: (t: Partial<TelegramSettings>, monitor?: { autoClaude: boolean }) => Promise<void> }) {
  const t = view.telegram;
  const [conv, setConv] = useState(t.minConviction);
  const box = (k: keyof TelegramSettings, label: React.ReactNode, hint?: string) => (
    <label className="flex items-start gap-2 text-sm" title={hint}>
      <input type="checkbox" className="mt-1" checked={Boolean(t[k])} onChange={(e) => onSave({ [k]: e.target.checked })} />
      <span>{label}{hint && <span className="block text-xs text-muted">{hint}</span>}</span>
    </label>
  );
  return (
    <div className="grid gap-5 lg:grid-cols-2">
      <div className="space-y-2">
        <p className="text-xs font-semibold uppercase tracking-wide text-muted">New trade ideas (from scans)</p>
        {box("newIntraday", "New intraday trades")}
        {box("newPositional", "New positional trades (1–5 days)")}
        <label className="block text-sm">Only when conviction is at least <b className="font-mono">{conv}</b>
          <input type="range" min={50} max={100} step={5} value={conv} onChange={(e) => setConv(Number(e.target.value))} onMouseUp={() => onSave({ minConviction: conv })} onTouchEnd={() => onSave({ minConviction: conv })} onKeyUp={() => onSave({ minConviction: conv })} className="mt-1 w-full" aria-label="Minimum conviction" />
        </label>
        <p className="text-xs text-muted">Conviction (0–100) blends the rule-engine strength with Claude&apos;s confidence. It is not a win probability: an option buy rarely has better than ~50% model odds, because time decay works against the buyer. At 90+ expect very few alerts.</p>
        {box("digest", "Market digest after each scan")}
      </div>
      <div className="space-y-2">
        <p className="text-xs font-semibold uppercase tracking-wide text-muted">Your open positions</p>
        {box("exits", "Exit signals", "Stop loss hit, target 2, square-off time, expiry. Recommended: these protect money already in a trade.")}
        {box("warnings", "Warnings", "Target 1 / trail stop loss, IV crush, trend flip, stagnation.")}
        {box("info", "Confirmations", "Tracking started / position closed.")}
        <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" className="mt-1" checked={view.monitor.autoClaude} onChange={(e) => onSave({}, { autoClaude: e.target.checked })} />
          <span>Ask Claude automatically on position alerts<span className="block text-xs text-muted">At most once per scheduler run.</span></span>
        </label>
      </div>
    </div>
  );
}

export { fmt };
