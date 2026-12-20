"use client";

// Shared pieces for the market pages: movers (MKT-05), watch (MKT-09), breadth (MKT-07) and heatmap (MKT-06).
import Link from "next/link";
import { useEffect, useState } from "react";

export type Filters = {
  q?: string; index?: string; sector?: string; fno?: "fno" | "non_fno"; etf?: "include" | "only"; priceMin?: number; priceMax?: number;
  mcapMinCr?: number; mcapMaxCr?: number; volumeMin?: number; turnoverMinCr?: number; watchlistId?: number;
};

export type Row = {
  symbol: string; name: string; sector: string | null; instrumentId: number | null;
  close: number; change: number | null; changePct: number | null; open: number | null; high: number | null; low: number | null;
  prevClose: number | null; prevCloseSource: "nse" | "candles" | null;
  volume: number; turnover: number | null; trades: number | null; relVol: number | null; mcap: number | null;
  high52: number | null; low52: number | null; rangeSource: "nse" | "candles" | null;
  gapPct: number | null; bandHit: "U" | "L" | null; atrRatio: number | null; rsi: number | null;
  trend: "up" | "down" | "mixed" | null; macdHist: number | null; fno: boolean; etf: boolean; corporateAction: string | null;
  futures: { expiry: string; changePct: number | null; oiChangePct: number | null; buildup: string | null } | null;
};

export type Meta = {
  asOf: string | null; previousSession: string | null; total: number; offset: number; limit: number;
  availability: { stats: boolean; futures: boolean }; sectorCoverage: { classified: number; universe: number };
  sectors: { sector: string; count: number }[]; indices: string[];
};

export const MARKET_ACCENT = "#7C3AED";

export const f2 = (v: number | null | undefined) => (v === null || v === undefined || !Number.isFinite(v) ? "—" : v.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
export const pct = (v: number | null | undefined) => (v === null || v === undefined || !Number.isFinite(v) ? "—" : `${v > 0 ? "+" : ""}${v.toFixed(2)}%`);
export const n0 = (v: number | null | undefined) => (v === null || v === undefined || !Number.isFinite(v) ? "—" : Math.round(v).toLocaleString("en-IN"));
/** Rupees in crore (₹1 Cr = ₹10 million), the convention for Indian market cap and turnover. */
export const crore = (v: number | null | undefined) => (v === null || v === undefined || !Number.isFinite(v) ? "—" : `₹${(v / 1e7).toLocaleString("en-IN", { maximumFractionDigits: v >= 1e9 ? 0 : 2 })} Cr`);
export const tone = (v: number | null | undefined) => (v === null || v === undefined ? "text-muted" : v > 0 ? "text-up" : v < 0 ? "text-down" : "text-soft");
export const fdate = (iso: string | null) => (iso ? new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" }) : "—");

/** Heat tile background for a signed intensity in [−1, 1] (diverging, ratio) or an unsigned one in [0, 1] (sequential). */
export function shade(t: number | null, sequential: boolean): string {
  if (t === null) return "repeating-linear-gradient(45deg, rgba(127,127,127,.18) 0 6px, rgba(127,127,127,.08) 6px 12px)";
  if (sequential) return `color-mix(in srgb, ${MARKET_ACCENT} ${Math.round(15 + t * 75)}%, transparent)`;
  const c = t >= 0 ? "var(--color-up)" : "var(--color-down)";
  return `color-mix(in srgb, ${c} ${Math.round(12 + Math.abs(t) * 78)}%, transparent)`;
}

/** A single daily series (oldest first) as a line; `zero` draws and includes the zero line. */
export function SeriesLine({ dates, values, label, zero = false, digits = 1 }: { dates: string[]; values: (number | null)[]; label: string; zero?: boolean; digits?: number }) {
  const W = 720, H = 160, P = 4;
  const pts = values.map((v, i) => ({ i, v })).filter((p): p is { i: number; v: number } => p.v !== null && Number.isFinite(p.v));
  if (pts.length < 2) return <p className="text-xs text-muted">Not enough history to draw {label.toLowerCase()}.</p>;
  let lo = Math.min(...pts.map((p) => p.v)), hi = Math.max(...pts.map((p) => p.v));
  if (zero) { lo = Math.min(lo, 0); hi = Math.max(hi, 0); }
  if (hi === lo) hi = lo + 1;
  const x = (i: number) => P + (i / Math.max(1, dates.length - 1)) * (W - 2 * P);
  const y = (v: number) => H - P - ((v - lo) / (hi - lo)) * (H - 2 * P);
  const d = pts.map((p, k) => `${k ? "L" : "M"}${x(p.i).toFixed(1)},${y(p.v).toFixed(1)}`).join("");
  const last = pts[pts.length - 1];
  const first = dates[0], end = dates[dates.length - 1];
  const fmtV = (v: number) => v.toLocaleString("en-IN", { maximumFractionDigits: digits });
  return (
    <figure>
      <svg viewBox={`0 0 ${W} ${H}`} className="h-40 w-full" role="img" aria-label={`${label}: ${dates.length} sessions from ${fdate(first)} to ${fdate(end)}, latest ${fmtV(last.v)}`} preserveAspectRatio="none">
        {zero ? <line x1={P} x2={W - P} y1={y(0)} y2={y(0)} stroke="currentColor" strokeOpacity={0.25} strokeDasharray="4 4" /> : null}
        <path d={d} fill="none" stroke={MARKET_ACCENT} strokeWidth={1.75} vectorEffect="non-scaling-stroke" />
      </svg>
      <figcaption className="mt-1 flex justify-between gap-2 text-[11px] text-muted">
        <span>{fdate(first)}</span>
        <span>{label} · latest <b className={zero ? tone(last.v) : "text-soft"}>{fmtV(last.v)}</b></span>
        <span>{fdate(end)}</span>
      </figcaption>
    </figure>
  );
}

const CA: Record<string, string> = { XB: "ex-bonus", XS: "ex-split", XR: "ex-rights", XO: "ex-date (other action)", XD: "ex-dividend", XI: "ex-interest" };
export const corpActionLabel = (c: string) => CA[c] ?? `corporate action ${c}`;

export function SymbolCell({ r }: { r: Row }) {
  return (
    <div className="min-w-0">
      <Link href={`/charts?symbol=${encodeURIComponent(`NSE:${r.symbol}`)}`} className="font-mono text-xs font-medium hover:underline" title="Open in XChart">
        {r.symbol}
      </Link>
      {r.fno && <span className="ml-1 rounded bg-white/5 px-1 text-[9px] text-soft" title="Has listed futures and options">F&amp;O</span>}
      {r.etf && <span className="ml-1 rounded bg-white/5 px-1 text-[9px] text-soft">ETF</span>}
      {r.corporateAction && (
        <span
          className={`ml-1 rounded px-1 text-[9px] ${r.corporateAction === "XD" || r.corporateAction === "XI" ? "bg-white/5 text-soft" : "bg-gold/15 text-gold"}`}
          title={r.corporateAction === "XD" || r.corporateAction === "XI" ? `${corpActionLabel(r.corporateAction)} today` : `${corpActionLabel(r.corporateAction)} today: NSE's previous close is not adjusted, so the day's change is not shown`}
        >
          {r.corporateAction}
        </span>
      )}
      <div className="truncate text-[11px] text-muted" title={r.name}>{r.name}</div>
    </div>
  );
}

type Watchlist = { id: number; name: string };

export function useWatchlists() {
  const [lists, setLists] = useState<Watchlist[]>([]);
  useEffect(() => {
    let alive = true;
    fetch("/api/watchlists")
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => alive && d?.watchlists && setLists(d.watchlists.map((w: Watchlist) => ({ id: w.id, name: w.name }))))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);
  return lists;
}

/** "+ list" menu for one row: adds the NSE instrument to one of the user's watchlists. */
export function AddToWatchlist({ r, lists }: { r: Row; lists: Watchlist[] }) {
  const [msg, setMsg] = useState<string | null>(null);
  if (!r.instrumentId || !lists.length) return null;
  return (
    <span className="relative">
      <select
        aria-label={`Add ${r.symbol} to a watchlist`}
        className="w-14 rounded border border-line bg-panel px-1 py-0.5 text-[10px]"
        value=""
        onChange={async (e) => {
          const id = Number(e.target.value);
          if (!id) return;
          const res = await fetch(`/api/watchlists/${id}/items`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ instrumentId: r.instrumentId }) });
          const d = await res.json().catch(() => ({}));
          setMsg(res.ok ? "Added" : d.error || "Failed");
          setTimeout(() => setMsg(null), 2000);
        }}
      >
        <option value="">+ list</option>
        {lists.map((l) => (
          <option key={l.id} value={l.id}>{l.name}</option>
        ))}
      </select>
      {msg && <span className="absolute -top-4 right-0 whitespace-nowrap text-[10px] text-soft">{msg}</span>}
    </span>
  );
}

const numIn = (v: string) => (v.trim() === "" || !Number.isFinite(Number(v)) ? undefined : Number(v));

export function FilterBar({ f, set, meta, lists, search = false }: { f: Filters; set: (f: Filters) => void; meta: Meta | null; lists: Watchlist[]; search?: boolean }) {
  const [q, setQ] = useState(f.q ?? "");
  useEffect(() => {
    const t = setTimeout(() => {
      if ((f.q ?? "") !== q) set({ ...f, q: q || undefined });
    }, 300);
    return () => clearTimeout(t);
  }, [q, f, set]);
  const sel = "rounded-lg border border-line bg-panel px-2 py-1.5 text-xs";
  const num = (k: keyof Filters, label: string, w = "w-24") => (
    <label className="flex items-center gap-1 text-[11px] text-muted">
      {label}
      <input
        type="number" min={0} inputMode="decimal" className={`${w} rounded-lg border border-line bg-panel px-2 py-1.5 text-xs text-fg`}
        defaultValue={(f[k] as number | undefined) ?? ""}
        onBlur={(e) => set({ ...f, [k]: numIn(e.target.value) })}
        onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
      />
    </label>
  );
  return (
    <div className="flex flex-wrap items-end gap-2" role="group" aria-label="Filters">
      {search && (
        <input
          type="search" placeholder="Search symbol or company" aria-label="Search symbol or company" value={q} onChange={(e) => setQ(e.target.value)}
          className="w-full rounded-lg border border-line bg-panel px-3 py-1.5 text-sm sm:w-64"
        />
      )}
      <select aria-label="Index" className={sel} value={f.index ?? ""} onChange={(e) => set({ ...f, index: e.target.value || undefined })}>
        <option value="">All NSE equities</option>
        {(meta?.indices ?? []).map((k) => (
          <option key={k} value={k}>{k}</option>
        ))}
      </select>
      <select aria-label="Sector" className={sel} value={f.sector ?? ""} onChange={(e) => set({ ...f, sector: e.target.value || undefined })}>
        <option value="">All sectors</option>
        {(meta?.sectors ?? []).map((s) => (
          <option key={s.sector} value={s.sector}>{s.sector} ({s.count})</option>
        ))}
      </select>
      <select aria-label="F&O eligibility" className={sel} value={f.fno ?? ""} onChange={(e) => set({ ...f, fno: (e.target.value || undefined) as Filters["fno"] })}>
        <option value="">F&amp;O and cash</option>
        <option value="fno">F&amp;O stocks only</option>
        <option value="non_fno">Cash only (no F&amp;O)</option>
      </select>
      <select aria-label="ETFs" className={sel} value={f.etf ?? ""} onChange={(e) => set({ ...f, etf: (e.target.value || undefined) as Filters["etf"] })} disabled={meta ? !meta.availability.stats : false}>
        <option value="">Exclude ETFs</option>
        <option value="include">Include ETFs</option>
        <option value="only">ETFs only</option>
      </select>
      {lists.length > 0 && (
        <select aria-label="Watchlist" className={sel} value={f.watchlistId ?? ""} onChange={(e) => set({ ...f, watchlistId: Number(e.target.value) || undefined })}>
          <option value="">Any watchlist</option>
          {lists.map((l) => (
            <option key={l.id} value={l.id}>★ {l.name}</option>
          ))}
        </select>
      )}
      {num("priceMin", "Price ≥", "w-20")}
      {num("priceMax", "≤", "w-20")}
      {num("mcapMinCr", "M-cap ≥ ₹Cr")}
      {num("volumeMin", "Volume ≥")}
      {num("turnoverMinCr", "Turnover ≥ ₹Cr", "w-20")}
    </div>
  );
}

/** Source, session and coverage disclosure shown under both tables. */
export type SourceMeta = Pick<Meta, "asOf" | "previousSession" | "availability" | "sectorCoverage">;

export function SourceNote({ meta }: { meta: SourceMeta | null }) {
  if (!meta) return null;
  return (
    <div className="space-y-1 text-[11px] text-muted" data-testid="market-source-note">
      <p>
        <b className="text-soft">End of day · NSE session {fdate(meta.asOf)}</b> (previous session {fdate(meta.previousSession)}). Prices and volume: NSE daily
        equity bhavcopy. {meta.availability.stats
          ? "Previous close, turnover, trades, 52-week range, market cap, price-band hits, ETF list and corporate-action flags: NSE daily PR bundle."
          : "Turnover, market cap, price-band hits and corporate-action flags need migration 015 (awaiting owner approval); the 52-week range falls back to our own candles."}{" "}
        {meta.availability.futures ? "Build-up: NSE F&O bhavcopy, near-month stock futures." : ""}
      </p>
      <p>
        Sector: NSE&apos;s industry classification from its index lists (NIFTY Total Market first, then NIFTY 500 and the other loaded lists), available for {meta.sectorCoverage.classified.toLocaleString("en-IN")} of{" "}
        {meta.sectorCoverage.universe.toLocaleString("en-IN")} stocks; others show &quot;—&quot;. NSE files are public end-of-day data; redistribution terms are
        being confirmed with NSE before public release.
      </p>
    </div>
  );
}
