"use client";

import { MODULE_COLORS } from "@/lib/xchart-pro/tokens";
import { PROFILE_PERIODS, type ProfilePeriod, type XVolumeSummary } from "@/lib/xchart-pro/analytics/xvolume";
import { fmtPrice } from "../engine";
import type { XVolumeSettings } from "./use-chart-xvolume";
import { COMPOSITE_RANGES, type CompositeProfile, type CompositeRange } from "@/lib/xchart-pro/analytics/composite-profile";

type CompositeState = { status: "ok"; value: CompositeProfile; developing: boolean } | { status: "unavailable"; reason: string } | null;

const ratio = (x: number) => (Number.isFinite(x) ? `${x.toFixed(2)}×` : "–");
const EVENT_LABEL = { spike: "volume spike", "climax-up": "high-volume up extreme", "climax-down": "high-volume down extreme", "dry-up": "volume dry-up" } as const;

/** XVolume strip under the toolbar: settings, the key levels and the approximation notice. */
export function XVolumeStrip({ summary, composite = null, settings, onSettings, onClose, intraday, times }: {
  summary: XVolumeSummary | null; composite?: CompositeState; settings: XVolumeSettings; onSettings(s: XVolumeSettings): void; onClose(): void; intraday: boolean; times: readonly number[];
}) {
  const ok = summary?.status === "ok" ? summary : null;
  const cur = ok?.current?.profile, prev = ok?.previous?.profile;
  const lastMig = ok?.migration.at(-1);
  const day = (i: number) => (times[i] ? new Date((times[i] + 19800) * 1000).toISOString().slice(0, intraday ? 16 : 10).replace("T", " ") : "");
  return (
    <div role="region" aria-label="Volume intelligence" className="flex items-start gap-3 border-b border-line bg-panel px-3 py-1.5 text-[11px]">
      <div className="min-w-0 flex-1 space-y-0.5">
        <p className="flex flex-wrap items-center gap-2">
          <span className="font-medium" style={{ color: MODULE_COLORS.XVolume }}>Volume</span>
          <label className="sr-only" htmlFor="xv-period">Profile period</label>
          <select id="xv-period" value={settings.period ?? ""} onChange={(e) => onSettings({ ...settings, period: (e.target.value || null) as ProfilePeriod | null })} className="rounded border border-line bg-transparent px-1 py-0.5 text-[11px]">
            <option value="">Profiles off</option>
            {PROFILE_PERIODS.map((p) => <option key={p.id} value={p.id}>{p.label} profiles</option>)}
          </select>
          <label className="sr-only" htmlFor="xv-composite">Composite profile range</label>
          <select id="xv-composite" aria-label="Composite profile range" value={settings.composite ?? ""} onChange={(e) => onSettings({ ...settings, composite: (e.target.value || null) as CompositeRange | null })} className="rounded border border-line bg-transparent px-1 py-0.5 text-[11px]">
            <option value="">Composite off</option>
            {COMPOSITE_RANGES.map((r) => <option key={r.id} value={r.id}>Composite: {r.label.toLowerCase()}</option>)}
          </select>
          {([["valueArea", "Value area"], ["naked", "Naked POCs"], ["events", "Volume events"]] as const).map(([k, label]) => (
            <label key={k} className="flex items-center gap-1 text-muted">
              <input type="checkbox" checked={settings[k]} onChange={(e) => onSettings({ ...settings, [k]: e.target.checked })} />
              {label}
            </label>
          ))}
        </p>
        {summary?.status === "unavailable" && <p className="text-gold">Unavailable: {summary.reason}</p>}
        {settings.composite && composite?.status === "unavailable" && <p className="text-gold">Composite profile unavailable: {composite.reason}</p>}
        {settings.composite && composite?.status === "ok" && <CompositeLine c={composite.value} developing={composite.developing} day={(i) => (times[i] ? new Date((times[i] + 19800) * 1000).toISOString().slice(0, intraday ? 16 : 10).replace("T", " ") : "")} />}
        {ok && (
          <>
            <p className="font-mono text-muted">
              {settings.period && ok.periodReason ? <span className="text-gold">{settings.period === "session" && !intraday ? SESSION_NEEDS_INTRADAY : `${ok.periodReason}.`} </span> : null}
              {cur ? <>Developing {ok.current!.key}: POC {fmtPrice(cur.pocPrice)} · value area {fmtPrice(cur.val)}–{fmtPrice(cur.vah)} · </> : null}
              {prev ? <>previous {ok.previous!.key}: POC {fmtPrice(prev.pocPrice)}, VA {fmtPrice(prev.val)}–{fmtPrice(prev.vah)} · </> : null}
              {lastMig ? <>value {lastMig.relation} vs previous · </> : null}
              nearest naked POC above {ok.nearestNakedAbove ? fmtPrice(ok.nearestNakedAbove.price) : "–"}, below {ok.nearestNakedBelow ? fmtPrice(ok.nearestNakedBelow.price) : "–"}
            </p>
            <p className="font-mono text-muted">
              Relative volume (last completed bar) {ratio(ok.rvol.bar)}{intraday ? ` · session to date ${ratio(ok.rvol.session)} vs the same time on prior sessions` : " vs the prior 20 bars"} · price move per unit volume {ratio(ok.efficiency)} of its 50-bar median
              {ok.recentEvents.length ? ` · last event: ${EVENT_LABEL[ok.recentEvents.at(-1)!.kind]} (z ${ok.recentEvents.at(-1)!.z}) ${day(ok.recentEvents.at(-1)!.index)}` : " · no volume events in the last 50 bars"}
            </p>
            <p className="text-muted" title={ok.notes.join(" ")}>Approximation from OHLCV bars (volume spread over each bar&apos;s range), not traded volume at price; events are statistics of bar volume, not identified trades or buyer/seller activity.</p>
          </>
        )}
      </div>
      <button onClick={onClose} aria-label="Hide volume intelligence" className="rounded px-1.5 text-muted hover:bg-white/5">✕</button>
    </div>
  );
}

/** B.46 composite profile: range, POC and value area, and the high- and low-volume nodes. */
function CompositeLine({ c, developing, day }: { c: CompositeProfile; developing: boolean; day(i: number): string }) {
  const p = c.profile;
  const list = (xs: CompositeProfile["hvn"]) => (xs.length ? xs.map((n) => fmtPrice(n.price)).join(", ") : "none");
  return (
    <p data-testid="xv-composite" className="font-mono text-muted">
      <span style={{ color: MODULE_COLORS.XVolume }}>Composite</span> {day(c.from)} → {day(c.to)} ({c.bars} bars{developing ? ", developing" : ""}): POC {fmtPrice(p.pocPrice)} · value area {fmtPrice(p.val)}–{fmtPrice(p.vah)} ({Math.round(p.valueArea * 100)}%) · POC at {Math.round(c.pocPosition * 100)}% of the range
      {" "}· HVN {list(c.hvn)} · LVN {list(c.lvn)} <span title={`Nodes: peaks and troughs of the ${p.rows.length}-row histogram after a ${2 * c.settings.window + 1}-row moving average, with prominence of at least ${Math.round(c.settings.prominence * 100)}% of the largest smoothed row. Descriptive levels; no study of price reaction at them has been run.`}>ⓘ</span>
    </p>
  );
}

/** A session (daily) profile is built from one day's intraday bars; a daily chart has one bar per day. */
export const SESSION_NEEDS_INTRADAY = "Session (daily) profiles are built from a day's intraday bars, and this chart has one bar per day. Pick a 1–60 minute timeframe. If only 1D, 1W and 1M are offered, your broker login has expired: reconnect Dhan or ICICI Direct on the Brokers page.";

/** Side-panel detail: recent periods, migration and POC tests. */
export function XVolumeDetails({ summary, enabled, onEnable }: { summary: XVolumeSummary | null; enabled: boolean; onEnable(): void }) {
  if (!enabled) return <button onClick={onEnable} className="rounded-md border border-line px-2 py-1 hover:bg-white/5">Turn on volume intelligence</button>;
  if (!summary) return <p className="text-muted">Waiting for bars…</p>;
  if (summary.status !== "ok") return <p className="text-gold">Unavailable: {summary.reason}</p>;
  const rel = Object.fromEntries(summary.migration.map((m) => [m.key, m.relation]));
  const tests = Object.fromEntries(summary.pocTests.map((t) => [t.key, t]));
  const rows = summary.periods.filter((q) => q.profile).slice(-12).reverse();
  return (
    <div className="space-y-2">
      <p className="text-muted">{PROFILE_PERIODS.find((p) => p.id === summary.period)?.label} profiles, newest first. VA = value area ({Math.round((rows[0]?.profile?.valueArea ?? 0.7) * 100)}% of period volume).</p>
      <table className="w-full font-mono text-[10px]">
        <thead className="text-muted"><tr><th className="text-left">Period</th><th className="text-right">POC</th><th className="text-right">VA</th><th className="text-left pl-1">vs prev</th><th className="text-left pl-1">POC</th></tr></thead>
        <tbody>
          {rows.map((q) => (
            <tr key={q.key} className="border-t border-line/50">
              <td>{q.key}{q.developing ? "*" : ""}</td>
              <td className="text-right">{fmtPrice(q.profile!.pocPrice)}</td>
              <td className="text-right">{fmtPrice(q.profile!.val)}–{fmtPrice(q.profile!.vah)}</td>
              <td className="pl-1">{rel[q.key] ?? "–"}</td>
              <td className="pl-1">{q.developing ? "developing" : tests[q.key]?.testedAt === null ? "naked" : "tested"}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="text-muted">* developing: changes as bars arrive. Naked = no later bar&apos;s range has touched the POC yet. {summary.notes.join(" ")}</p>
    </div>
  );
}
