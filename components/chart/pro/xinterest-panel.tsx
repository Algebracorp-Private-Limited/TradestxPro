"use client";

import { MODULE_COLORS } from "@/lib/xchart-pro/tokens";
import type { XInterestSummary } from "@/lib/xchart-pro/analytics/xinterest";
import { fmtPrice } from "../engine";
import type { XInterestSettings } from "./use-chart-xinterest";

const qty = (x: number | null | undefined) => (x === null || x === undefined || !Number.isFinite(x) ? "–" : Math.round(x).toLocaleString("en-IN"));
const signed = (x: number) => (Number.isFinite(x) ? `${x >= 0 ? "+" : "−"}${Math.abs(Math.round(x)).toLocaleString("en-IN")}` : "–");
const pctS = (x: number) => (Number.isFinite(x) ? `${x >= 0 ? "+" : ""}${x.toFixed(2)}%` : "–");

/** XInterest strip: panes and profile settings, the latest session's OI read-out and the data notice. */
export function XInterestStrip({ summary, underlying, settings, onSettings, onClose }: {
  summary: XInterestSummary | null; underlying: string | null; settings: XInterestSettings; onSettings(s: XInterestSettings): void; onClose(): void;
}) {
  const ok = summary?.status === "ok" ? summary : null;
  const L = ok?.last, P = ok?.profile;
  return (
    <div role="region" aria-label="Open interest intelligence" className="flex items-start gap-3 border-b border-line bg-panel px-3 py-1.5 text-[11px]">
      <div className="min-w-0 flex-1 space-y-0.5">
        <p className="flex flex-wrap items-center gap-2">
          <span className="font-medium" style={{ color: MODULE_COLORS.XInterest }}>Open interest{underlying ? ` · ${underlying}` : ""}</span>
          {([["oiPane", "Futures OI"], ["changePane", "OI change"], ["pcrPane", "Put-call OI ratio"], ["events", "Unusual OI changes"]] as const).map(([k, label]) => (
            <label key={k} className="flex items-center gap-1 text-muted">
              <input type="checkbox" checked={settings[k]} onChange={(e) => onSettings({ ...settings, [k]: e.target.checked })} />
              {label}
            </label>
          ))}
          <label className="sr-only" htmlFor="xi-profile">Strike profile</label>
          <select id="xi-profile" value={settings.profile} onChange={(e) => onSettings({ ...settings, profile: e.target.value as XInterestSettings["profile"] })} className="rounded border border-line bg-transparent px-1 py-0.5 text-[11px]">
            <option value="off">Strike profile off</option>
            <option value="oi">Strike OI profile</option>
            <option value="change">Strike OI change</option>
          </select>
          {ok && ok.expiries.length > 0 && (
            <>
              <label className="sr-only" htmlFor="xi-expiry">Expiry</label>
              <select id="xi-expiry" value={settings.expiry ?? ok.expiries[0]} onChange={(e) => onSettings({ ...settings, expiry: e.target.value })} className="rounded border border-line bg-transparent px-1 py-0.5 text-[11px]">
                {ok.expiries.map((e) => <option key={e} value={e}>Expiry {e}</option>)}
              </select>
            </>
          )}
        </p>
        {!summary && <p className="text-muted">Loading open interest…</p>}
        {summary?.status === "unavailable" && <p className="text-gold">Unavailable: {summary.reason}</p>}
        {ok && L && (
          <>
            <p className="font-mono text-muted">
              Session {L.date}{L.stale ? " (latest loaded F&O session; the newest bar has none yet)" : ""}: futures OI {qty(L.futOi)} ({signed(L.futChange)}, {pctS(L.futChangePct)}) · {Number.isFinite(L.futPercentile) ? `${L.futPercentile} percentile of the last 250 sessions` : "percentile needs 20 sessions"}
              {L.pattern ? ` · ${L.pattern.label}${L.pattern.conventional ? ` ("${L.pattern.conventional}")` : ""}` : ""} · put-call OI ratio {Number.isFinite(L.pcr) ? L.pcr.toFixed(2) : "–"}{Number.isFinite(L.pcrPercentile) ? ` (${L.pcrPercentile} pct.)` : ""}
            </p>
            {P && (
              <p className="font-mono text-muted">
                Strikes {P.d}, expiry {P.expiry}: largest call OI {P.topCalls.map((x) => `${fmtPrice(x.strike)} (${x.sharePct}%)`).join(", ") || "–"} · largest put OI {P.topPuts.map((x) => `${fmtPrice(x.strike)} (${x.sharePct}%)`).join(", ") || "–"} · session change calls {signed(P.ceChange)}, puts {signed(P.peChange)} · max pain {P.maxPain !== null ? fmtPrice(P.maxPain) : "–"}
              </p>
            )}
            <p className="text-muted" title={ok.notes.join(" ")}>End-of-day NSE F&amp;O data. OI does not show who is long or short; strike OI is a snapshot, not support or resistance, and max pain is not a forecast.</p>
          </>
        )}
      </div>
      <button onClick={onClose} aria-label="Hide open interest" className="rounded px-1.5 text-muted hover:bg-white/5">✕</button>
    </div>
  );
}

/** Side-panel detail: recent sessions with price/OI combinations and unusual changes. */
export function XInterestDetails({ summary, enabled, onEnable, times }: { summary: XInterestSummary | null; enabled: boolean; onEnable(): void; times: readonly number[] }) {
  if (!enabled) return <button onClick={onEnable} className="rounded-md border border-line px-2 py-1 hover:bg-white/5">Turn on open-interest intelligence</button>;
  if (!summary) return <p className="text-muted">Loading open interest…</p>;
  if (summary.status !== "ok") return <p className="text-gold">Unavailable: {summary.reason}</p>;
  const ev = new Map(summary.events.map((e) => [e.index, e]));
  const rows = summary.pattern.slice(-15).reverse();
  return (
    <div className="space-y-2">
      <p className="text-muted">Recent sessions, newest first. Price is the chart&apos;s close; OI is futures OI summed across expiries.</p>
      <table className="w-full font-mono text-[10px]">
        <thead className="text-muted"><tr><th className="text-left">Session</th><th className="text-right">Price</th><th className="text-right">OI</th><th className="pl-1 text-left">Combination</th></tr></thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.index} className="border-t border-line/50">
              <td>{summary.aligned.date[r.index] ?? new Date(times[r.index] * 1000).toISOString().slice(0, 10)}</td>
              <td className="text-right">{pctS(r.priceChangePct)}</td>
              <td className="text-right">{pctS(r.oiChangePct)}{ev.has(r.index) ? "*" : ""}</td>
              <td className="pl-1">{r.conventional ?? r.label}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="text-muted">* unusual OI change (|z| ≥ 2 against the previous 50 sessions). {summary.notes.join(" ")}</p>
    </div>
  );
}
