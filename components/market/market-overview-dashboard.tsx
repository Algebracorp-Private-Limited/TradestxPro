"use client";

// MKT-01 Market Overview: one dashboard of widgets, each filled from the same sources as its dedicated page.
// The layout (order, hidden widgets) is a per-browser convenience kept in localStorage.
import Link from "next/link";
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { AiAnalysis } from "@/components/ai-analysis";
import { intensity } from "@/lib/market/heat-scale";
import { DEFAULT_LAYOUT, moveWidget, sanitizeLayout, sessionStatus, type OverviewLayout, type OverviewWidget, type SessionStatus, type WidgetId } from "@/lib/market/overview";
import { SourceNote, crore, f2, fdate, n0, pct, shade, tone, type SourceMeta } from "./equity-bits";

type Quote = { ltp: number; change?: number | null; changePct?: number | null } | null;
type Ticker = { key: string; name: string; chartSymbol: string; live: Quote; eod: { close: number; changePct: number | null; date: string } | null };
type Mover = { symbol: string; name: string; sector: string | null; close: number; changePct: number | null; volume: number; turnover: number | null; fno: boolean };
type Share = { above: number; eligible: number; pct: number | null };
type Counts = {
  members: number; advances: number; declines: number; unchanged: number; excludedCorporateAction: number; noPreviousClose: number;
  adRatio: number | null; newHighs: number; newLows: number; above: { ema20: Share; ema50: Share; ema200: Share };
  participation: { bullishPct: number | null; bearishPct: number | null; eligible: number };
};
type FoTotal = { contracts: number; ce: number; pe: number; premium: number; pcrOi: number | null };
type Data = SourceMeta & {
  session: SessionStatus; widgets: OverviewWidget[];
  indices: { broker: string | null; brokerError: string | null; items: Ticker[] };
  breadth: Counts;
  sectors: { key: string; name: string; close: number | null; changePct: number | null; lastDate: string | null }[];
  movers: { gainers: Mover[]; losers: Mover[]; active: { by: "turnover" | "volume"; label: string; rows: Mover[] } };
  fno: { date: string | null; totals: Record<string, FoTotal> | null; buildup: { id: string; label: string; total: number }[] | null; buildupUnavailable: string | null; unavailable?: string };
  heat: { sector: string; members: number; avgChangePct: number | null; advancePct: number | null }[];
};

const KEY = "txp.market.overview.layout";
const REFRESH_MS = 60_000;
function loadLayout(): OverviewLayout {
  try {
    const raw = localStorage.getItem(KEY);
    return raw ? sanitizeLayout(JSON.parse(raw)) : DEFAULT_LAYOUT;
  } catch {
    return DEFAULT_LAYOUT;
  }
}
function saveLayout(l: OverviewLayout) {
  try { localStorage.setItem(KEY, JSON.stringify(l)); } catch { /* storage blocked: layout lasts for this visit */ }
}

const WIDE: Partial<Record<WidgetId, boolean>> = { indices: true, heatmap: true, ai: true };

function Card({ w, children, controls }: { w: OverviewWidget; children: ReactNode; controls?: ReactNode }) {
  return (
    <section aria-labelledby={`w-${w.id}`} data-widget={w.id} className={`flex min-w-0 flex-col rounded-xl border border-line bg-panel/60 p-4 ${WIDE[w.id] ? "md:col-span-2" : ""}`}>
      <div className="mb-3 flex items-start justify-between gap-2">
        <div className="min-w-0">
          <h2 id={`w-${w.id}`} className="text-sm font-medium">{w.label}</h2>
          <p className="text-[11px] text-muted">{w.source}</p>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {controls}
          {w.href ? <Link href={w.href} className="rounded-md border border-line px-2 py-1 text-[11px] text-soft hover:bg-white/5">Open →</Link> : null}
        </div>
      </div>
      {w.unavailable ? <p className="rounded-lg border border-dashed border-line p-3 text-xs text-muted" data-unavailable>{w.unavailable}</p> : children}
    </section>
  );
}

function MoverList({ rows, value }: { rows: Mover[]; value: (r: Mover) => ReactNode }) {
  if (!rows.length) return <p className="text-xs text-muted">No stocks in this list for the session.</p>;
  return (
    <ol className="divide-y divide-line/60 text-xs">
      {rows.map((r, i) => (
        <li key={r.symbol} className="flex items-center justify-between gap-2 py-1.5">
          <Link href={`/charts?symbol=NSE:${encodeURIComponent(r.symbol)}`} className="flex min-w-0 items-baseline gap-2 hover:underline">
            <span className="w-4 shrink-0 text-right text-muted">{i + 1}</span>
            <span className="font-mono">{r.symbol}</span>
            <span className="truncate text-muted">{r.name}</span>
          </Link>
          <span className="shrink-0 text-right font-mono">{value(r)}</span>
        </li>
      ))}
    </ol>
  );
}

function Stat({ label, value, cls }: { label: string; value: string; cls?: string }) {
  return (
    <div className="rounded-lg border border-line/70 p-2">
      <div className="text-[10px] text-muted">{label}</div>
      <div className={`font-mono text-sm ${cls ?? ""}`}>{value}</div>
    </div>
  );
}

const share = (s: Share) => (s.pct === null ? "—" : `${s.pct.toFixed(0)}%`);

function body(id: WidgetId, d: Data): ReactNode {
  switch (id) {
    case "indices":
      return (
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
          {d.indices.items.map((t) => {
            const live = t.live && Number.isFinite(t.live.ltp) ? t.live : null;
            const v = live ? live.ltp : t.eod?.close ?? null, c = live ? live.changePct ?? null : t.eod?.changePct ?? null;
            return (
              <Link key={t.key} href={`/charts?symbol=${encodeURIComponent(t.chartSymbol)}`} className="rounded-lg border border-line/70 p-2 hover:border-white/25">
                <div className="truncate text-[11px] text-muted">{t.name}</div>
                <div className="font-mono text-sm">{f2(v)}</div>
                <div className={`font-mono text-[11px] ${tone(c)}`}>{pct(c)} <span className="text-muted">{live ? "live" : t.eod ? `EOD ${fdate(t.eod.date)}` : "no data"}</span></div>
              </Link>
            );
          })}
          {d.indices.brokerError ? <p className="col-span-full text-[11px] text-muted">Live quotes unavailable: {d.indices.brokerError}</p> : null}
        </div>
      );
    case "session": {
      const s = d.session; // recomputed on the client every 30 s (see MarketOverviewDashboard)
      return (
        <div className="space-y-2 text-xs">
          <div className="flex items-center gap-2">
            <span className={`inline-block h-2.5 w-2.5 rounded-full ${s.state === "regular" ? "bg-up" : s.state === "closed" ? "bg-down" : "bg-amber-400"}`} aria-hidden />
            <span className="text-base font-medium" data-testid="session-label">{s.label}</span>
          </div>
          <p className="text-soft">{fdate(s.localDate)} · {s.localTime}</p>
          {s.nextOpen ? <p className="text-soft">Next open: {new Date(s.nextOpen).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", weekday: "short", day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" })} IST</p> : null}
          {s.day === "unknown" ? <p className="text-muted">Exchange holidays are not verified: no NSE holiday calendar is loaded, so a weekday holiday would still show as a trading day.</p> : null}
          <p className="text-muted">{s.note}</p>
        </div>
      );
    }
    case "breadth": {
      const b = d.breadth;
      return (
        <div className="space-y-2">
          <div className="grid grid-cols-3 gap-2">
            <Stat label="Advances" value={n0(b.advances)} cls="text-up" />
            <Stat label="Declines" value={n0(b.declines)} cls="text-down" />
            <Stat label="Unchanged" value={n0(b.unchanged)} />
            <Stat label="A/D ratio" value={b.adRatio === null ? "—" : b.adRatio.toFixed(2)} />
            <Stat label="New 52w highs" value={n0(b.newHighs)} />
            <Stat label="New 52w lows" value={n0(b.newLows)} />
          </div>
          <p className="text-[11px] text-muted">Above EMA20 {share(b.above.ema20)} · EMA50 {share(b.above.ema50)} · EMA200 {share(b.above.ema200)} of {n0(b.members)} stocks.{b.excludedCorporateAction ? ` ${n0(b.excludedCorporateAction)} left out for a corporate action.` : ""}</p>
        </div>
      );
    }
    case "sectors":
      if (!d.sectors.length) return <p className="text-xs text-muted">NSE&apos;s daily index file has not been loaded yet.</p>;
      return (
        <ul className="max-h-80 space-y-1 overflow-y-auto pr-1 text-xs" aria-label="NSE sectoral indices, best to worst">
          {d.sectors.map((s) => {
            const w = s.changePct === null ? 0 : Math.min(100, Math.abs(s.changePct) * 25);
            return (
              <li key={s.key}>
                <Link href={`/markets/indices/${encodeURIComponent(s.key)}`} className="grid grid-cols-[minmax(0,1fr)_4.5rem] items-center gap-2 hover:underline">
                  <span className="truncate">{s.name}</span>
                  <span className={`text-right font-mono ${tone(s.changePct)}`}>{pct(s.changePct)}</span>
                </Link>
                <div className="mt-0.5 h-1 overflow-hidden rounded bg-white/10" aria-hidden><div className={`h-full ${s.changePct !== null && s.changePct < 0 ? "bg-down" : "bg-up"}`} style={{ width: `${w}%` }} /></div>
              </li>
            );
          })}
        </ul>
      );
    case "gainers": return <MoverList rows={d.movers.gainers} value={(r) => <span className={tone(r.changePct)}>{pct(r.changePct)}</span>} />;
    case "losers": return <MoverList rows={d.movers.losers} value={(r) => <span className={tone(r.changePct)}>{pct(r.changePct)}</span>} />;
    case "active":
      return (
        <>
          <p className="mb-1 text-[11px] text-muted">{d.movers.active.label}{d.movers.active.by === "volume" ? " (turnover needs migration 015)" : ""}</p>
          <MoverList rows={d.movers.active.rows} value={(r) => (d.movers.active.by === "turnover" ? crore(r.turnover) : n0(r.volume))} />
        </>
      );
    case "fno": {
      const f = d.fno;
      if (!f.date || !f.totals) return <p className="text-xs text-muted">{f.unavailable ?? "No F&O data."}</p>;
      const T = f.totals;
      const row = (label: string, t?: FoTotal, opt = false) => t ? (
        <tr key={label}><td className="py-1 text-soft">{label}</td><td className="py-1 text-right font-mono">{n0(t.contracts)}</td><td className="py-1 text-right font-mono">{opt ? (t.pcrOi === null ? "—" : t.pcrOi.toFixed(2)) : ""}</td></tr>
      ) : null;
      return (
        <div className="space-y-2 text-xs">
          <p className="text-[11px] text-muted">Session {fdate(f.date)} (NSE F&amp;O bhavcopy)</p>
          <table className="w-full"><thead><tr className="text-[10px] text-muted"><th className="text-left font-normal">Segment</th><th className="text-right font-normal">Contracts</th><th className="text-right font-normal">PCR (OI)</th></tr></thead>
            <tbody>{[row("Index options", T.IDO, true), row("Stock options", T.STO, true), row("Index futures", T.IDF), row("Stock futures", T.STF)]}</tbody></table>
          {f.buildup ? (
            <div className="grid grid-cols-2 gap-2">{f.buildup.map((b) => <Stat key={b.id} label={b.label} value={n0(b.total)} />)}</div>
          ) : <p className="text-[11px] text-muted">{f.buildupUnavailable}</p>}
          <p className="text-[11px] text-muted">The put-call ratio is put open interest ÷ call open interest. It describes positioning, not dealer exposure or a forecast.</p>
        </div>
      );
    }
    case "heatmap":
      if (!d.heat.length) return <p className="text-xs text-muted">No sector data for the session.</p>;
      return (
        <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3 lg:grid-cols-5">
          {d.heat.map((h) => (
            <Link key={h.sector} href={`/markets/heatmap`} className="rounded-md p-2 text-[11px]" style={{ background: shade(intensity(h.avgChangePct, { kind: "diverging", range: 3 }, 0), false) }}>
              <div className="truncate font-medium">{h.sector}</div>
              <div className="font-mono">{pct(h.avgChangePct)} <span className="text-muted">· {n0(h.members)}</span></div>
            </Link>
          ))}
        </div>
      );
    case "ai": return <AiAnalysis scope="market" target="NIFTY 50" />;
    default: return null;
  }
}

export function MarketOverviewDashboard() {
  const [d, setD] = useState<Data | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [layout, setLayout] = useState<OverviewLayout>(DEFAULT_LAYOUT);
  const [editing, setEditing] = useState(false);

  useEffect(() => { Promise.resolve().then(() => setLayout(loadLayout())); }, []);
  const update = useCallback((l: OverviewLayout) => { setLayout(l); saveLayout(l); }, []);

  // Data refreshes every minute while the tab is visible (live broker quotes, a new session's figures); a failed
  // refresh keeps the last data and shows the error. The session clock is recomputed locally every 30 seconds.
  const [now, setNow] = useState<Date | null>(null);
  useEffect(() => {
    let alive = true;
    const load = () => {
      if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
      fetch("/api/markets/dashboard")
        .then(async (r) => {
          const j = await r.json();
          if (!alive) return;
          if (!r.ok) setErr(j.error || "The market overview could not be loaded.");
          else { setD(j); setErr(null); setNow(new Date()); }
        })
        .catch(() => alive && setErr("The market overview could not be refreshed."));
    };
    load();
    const data = setInterval(load, REFRESH_MS);
    const clock = setInterval(() => setNow(new Date()), 30_000);
    const onShow = () => { if (document.visibilityState === "visible") { setNow(new Date()); load(); } };
    document.addEventListener("visibilitychange", onShow);
    return () => { alive = false; clearInterval(data); clearInterval(clock); document.removeEventListener("visibilitychange", onShow); };
  }, []);
  const view = useMemo(() => (d && now ? { ...d, session: sessionStatus(now) } : d), [d, now]);

  const byId = useMemo(() => new Map((d?.widgets ?? []).map((w) => [w.id, w])), [d]);
  const hidden = new Set(layout.hidden);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-muted">{view ? <>NSE session {fdate(view.asOf)} · {view.session.label} · refreshes every minute</> : "Loading the market overview…"}</p>
        <button type="button" onClick={() => setEditing((v) => !v)} aria-pressed={editing} className={`rounded-lg border px-3 py-1.5 text-xs ${editing ? "border-accent bg-accent/10" : "border-line hover:bg-white/5"}`}>
          {editing ? "Done" : "Customize widgets"}
        </button>
      </div>

      {editing && d ? (
        <div className="rounded-xl border border-line bg-panel/60 p-3" data-testid="overview-customize">
          <div className="mb-2 flex items-center justify-between gap-2">
            <p className="text-xs text-soft">Show, hide and reorder widgets. Saved in this browser.</p>
            <button type="button" onClick={() => update(DEFAULT_LAYOUT)} className="rounded-md border border-line px-2 py-1 text-[11px] hover:bg-white/5">Reset</button>
          </div>
          <ul className="grid gap-1 sm:grid-cols-2">
            {layout.order.map((id, i) => {
              const w = byId.get(id);
              if (!w) return null;
              return (
                <li key={id} className="flex items-center justify-between gap-2 rounded-lg border border-line/70 px-2 py-1 text-xs">
                  <label className="flex min-w-0 items-center gap-2">
                    <input type="checkbox" checked={!hidden.has(id)} onChange={(e) => update({ ...layout, hidden: e.target.checked ? layout.hidden.filter((h) => h !== id) : [...layout.hidden, id] })} />
                    <span className="truncate">{w.label}</span>
                  </label>
                  <span className="flex shrink-0 gap-1">
                    <button type="button" aria-label={`Move ${w.label} up`} disabled={i === 0} onClick={() => update(moveWidget(layout, id, -1))} className="h-7 w-7 rounded border border-line disabled:opacity-30">↑</button>
                    <button type="button" aria-label={`Move ${w.label} down`} disabled={i === layout.order.length - 1} onClick={() => update(moveWidget(layout, id, 1))} className="h-7 w-7 rounded border border-line disabled:opacity-30">↓</button>
                  </span>
                </li>
              );
            })}
          </ul>
        </div>
      ) : null}

      {err ? <p className="rounded-xl border border-down/40 p-4 text-sm text-down">{err}</p> : null}
      {view ? (
        <>
          <div className="grid items-start gap-4 md:grid-cols-2 xl:grid-cols-3">
            {layout.order.filter((id) => !hidden.has(id)).map((id) => {
              const w = byId.get(id);
              return w ? <Card key={id} w={w}>{body(id, view)}</Card> : null;
            })}
          </div>
          <SourceNote meta={view} />
        </>
      ) : null}
    </div>
  );
}
