"use client";

import { useMemo, useState } from "react";
import { FEATURES, RADAR_LIMITS, parseSymbols, type FeatureId, type RadarRow } from "@/lib/xchart-pro/studies/xradar";
import type { RadarScan } from "@/lib/xchart-pro/studies/xradar-run";

/**
 * XMarket Radar (B.54): the same features for a list of instruments, ranked across them and against each one's own
 * history. Sort by any feature; there is no blended score. One scan per click; nothing is polled.
 */
const DEFAULT_LIST = ["NSEIDX:NIFTY 50", "NSEIDX:NIFTY BANK", "NSE:RELIANCE", "NSE:HDFCBANK", "NSE:ICICIBANK", "NSE:INFY", "NSE:TCS", "NSE:SBIN"];
const COLS: FeatureId[] = ["buyPressure", "sellPressure", "relVolume", "oiChangePct", "trendScore", "volRegime", "abnormalZ", "return20"];
const fmt = (f: FeatureId, x: number | undefined) => {
  if (x === undefined) return "—";
  if (f === "buyPressure" || f === "sellPressure") return `${Math.round(x * 100)}%`;
  if (f === "oiChangePct" || f === "return20" || f === "volRegime") return `${x > 0 && f !== "volRegime" ? "+" : ""}${x.toFixed(f === "volRegime" ? 1 : 2)}%`;
  if (f === "relVolume") return `${x.toFixed(2)}×`;
  return String(x);
};

export function RadarPanel({ symbol, tf, onOpen, onClose }: { symbol: string; tf: string; onOpen(symbol: string): void; onClose(): void }) {
  const [text, setText] = useState(() => [symbol, ...DEFAULT_LIST.filter((s) => s !== symbol)].join(", "));
  const [scan, setScan] = useState<RadarScan | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sort, setSort] = useState<FeatureId>("relVolume");
  const [rankBy, setRankBy] = useState<"rank" | "history">("rank");
  const label = useMemo(() => Object.fromEntries(FEATURES.map((f) => [f.id, f.label])) as Record<FeatureId, string>, []);

  const run = async () => {
    const p = parseSymbols(text);
    if (p.error) { setError(p.error); return; }
    setBusy(true); setError(null);
    try {
      const res = await fetch("/api/intelligence/radar", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ symbols: p.symbols, tf }) });
      const j = (await res.json().catch(() => ({}))) as { ok?: boolean; scan?: RadarScan; error?: string };
      if (!res.ok || !j.scan) setError(res.status === 401 ? "Sign in to run the radar." : j.error ?? `Radar failed (${res.status}).`);
      else setScan(j.scan);
    } catch {
      setError("The radar is unavailable right now.");
    } finally {
      setBusy(false);
    }
  };

  const rows = useMemo(() => {
    if (!scan) return [];
    const ok = scan.rows.filter((r) => r.status === "ok");
    const bad = scan.rows.filter((r) => r.status !== "ok");
    ok.sort((a, b) => (b.values[sort] ?? -Infinity) - (a.values[sort] ?? -Infinity));
    return [...ok, ...bad];
  }, [scan, sort]);
  const alerts = scan ? scan.rows.flatMap((r) => r.alerts.map((a) => ({ symbol: r.symbol, ...a }))) : [];

  const cell = (r: RadarRow, f: FeatureId) => {
    const p = rankBy === "rank" ? r.rank[f] : r.history[f];
    return (
      <td key={f} className="px-2 py-1 text-right tabular-nums">
        <div>{fmt(f, r.values[f])}</div>
        {p !== undefined && <div className="text-[10px] text-muted">{rankBy === "rank" ? "rank" : "own"} {Math.round(p)}</div>}
      </td>
    );
  };

  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/60 p-2 sm:p-4" onClick={onClose}>
      <div role="dialog" aria-modal="true" aria-label="XMarket Radar" onClick={(e) => e.stopPropagation()}
        className="flex max-h-[92vh] w-full max-w-6xl flex-col overflow-hidden rounded-2xl border border-line bg-panel shadow-2xl">
        <div className="flex items-start justify-between gap-3 border-b border-line px-4 py-3">
          <div>
            <h2 className="font-semibold">XMarket Radar</h2>
            <p className="text-xs text-muted">Original TradestXPro study (B.54). The same features for every instrument at its last completed {tf} bar, ranked across the list and against each instrument&apos;s own past. No blended score and no probabilities.</p>
          </div>
          <button onClick={onClose} aria-label="Close XMarket Radar" className="text-muted hover:text-white">✕</button>
        </div>
        <div className="space-y-2 overflow-y-auto px-4 py-3 text-xs">
          <label className="block text-muted">Instruments (NSE:, NSEIDX: or BSEIDX:, at most {RADAR_LIMITS.maxSymbols})
            <textarea aria-label="Radar symbols" value={text} onChange={(e) => setText(e.target.value)} rows={2}
              className="mt-1 w-full rounded border border-line bg-panel-2 px-2 py-1 font-mono text-[11px] text-soft" />
          </label>
          <div className="flex flex-wrap items-center gap-2">
            <button onClick={run} disabled={busy} className="rounded bg-accent px-3 py-1 font-medium text-white disabled:opacity-50">{busy ? "Scanning…" : "Scan"}</button>
            <label className="inline-flex items-center gap-1 text-muted">Sort by
              <select aria-label="Sort radar by" value={sort} onChange={(e) => setSort(e.target.value as FeatureId)} className="h-6 rounded border border-line bg-panel-2 px-1">
                {FEATURES.map((f) => <option key={f.id} value={f.id}>{f.label}</option>)}
              </select>
            </label>
            <label className="inline-flex items-center gap-1 text-muted">Percentile shown
              <select aria-label="Percentile basis" value={rankBy} onChange={(e) => setRankBy(e.target.value as "rank" | "history")} className="h-6 rounded border border-line bg-panel-2 px-1">
                <option value="rank">across the list</option>
                <option value="history">against its own past</option>
              </select>
            </label>
            {scan && <span className="text-muted">As of {scan.asOf ? new Date(scan.asOf * 1000).toISOString().slice(0, 16).replace("T", " ") : "—"} UTC · source {scan.sources.join(", ") || "—"}{scan.stale.length ? ` · stale (not ranked): ${scan.stale.join(", ")}` : ""}</span>}
          </div>
          {error && <p className="text-gold">{error}</p>}
          {scan && (
            <div className="overflow-x-auto">
              <table data-testid="radar-table" className="w-full min-w-[860px] text-[11px]">
                <thead className="text-muted">
                  <tr>
                    <th className="px-2 py-1 text-left">Instrument</th>
                    {COLS.map((f) => <th key={f} className="px-2 py-1 text-right font-normal">{label[f]}</th>)}
                    <th className="px-2 py-1 text-left font-normal">Trend</th>
                    <th className="px-2 py-1 text-left font-normal">Conflicts</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.symbol} className="border-t border-line align-top">
                      <td className="px-2 py-1">
                        <button onClick={() => onOpen(r.symbol)} className="text-left hover:text-white" title="Open on the chart">
                          <span className="font-medium">{r.symbol}</span>{r.stale && <span className="ml-1 text-gold">stale</span>}
                        </button>
                        {r.status !== "ok" && <div className="text-[10px] text-gold">{r.reason}</div>}
                        {r.oiLabel && <div className="text-[10px] text-muted">OI: conventionally {r.oiLabel}</div>}
                      </td>
                      {r.status === "ok" ? COLS.map((f) => cell(r, f)) : <td colSpan={COLS.length} />}
                      <td className="px-2 py-1">{r.status === "ok" ? (r.trendDirection === "none" ? "no significant trend" : r.trendDirection) : ""}</td>
                      <td className="px-2 py-1 text-muted">{r.conflicts.join("; ") || "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {scan && (
            <div data-testid="radar-alerts">
              <p className="font-medium">Alerts ({alerts.length})</p>
              {alerts.length ? <ul className="list-disc pl-4 text-soft">{alerts.map((a, i) => <li key={i}>{a.symbol}: {a.text}</li>)}</ul> : <p className="text-muted">None at the thresholds (relative volume ≥ 2, |abnormal z| ≥ 3, volatility ≥ 95th own percentile, |OI change z| ≥ 2).</p>}
            </div>
          )}
          {scan && (
            <p className="text-muted">
              Not on the radar: liquidity strength and gamma concentration (one depth snapshot or option chain per instrument would exceed rate limits; open the DOM or Gamma Exposure on the chart). OI is end-of-day futures OI for NSE F&amp;O underlyings; its labels are conventional names and do not show who traded. Ranks compare instruments with the same latest bar only.
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
