"use client";

// MKT-02 / MKT-03 index hub: every NSE index from the daily index file, by family, as a performance heatmap and table.
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { intensity } from "@/lib/market/heat-scale";
import { f2, fdate, pct, shade, tone } from "./equity-bits";

type PeriodId = "1d" | "1w" | "1m" | "3m" | "6m" | "1y" | "ytd";
type Period = { id: PeriodId; label: string; sessions: number | null };
type Listing = {
  key: string; name: string; category: string; lastDate: string | null; stale: boolean;
  close: number | null; changePct: number | null; pe: number | null; pb: number | null; divYield: number | null;
  perf: Record<PeriodId, number | null>; constituents: boolean; underlying: string | null;
};
type Data = {
  asOf: string | null; anchors: { asOf: string; dates: Record<PeriodId, string | null> } | null;
  categories: string[]; indices: Listing[]; periods: Period[]; benchmark: string; contributionUnavailable: string;
};

/** Colour range (±%) at which a tile is fully saturated, by period: longer periods move further. */
const RANGE: Record<PeriodId, number> = { "1d": 3, "1w": 5, "1m": 8, "3m": 15, "6m": 20, ytd: 30, "1y": 30 };

export const indexHref = (key: string) => `/markets/indices/${encodeURIComponent(key)}`;

export function IndexHub({ category: fixed }: { category?: string }) {
  const [d, setD] = useState<Data | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [cat, setCat] = useState(fixed ?? "");
  const [q, setQ] = useState("");
  const [period, setPeriod] = useState<PeriodId>("1d");
  const [view, setView] = useState<"heatmap" | "table">("heatmap");

  useEffect(() => {
    let live = true;
    fetch("/api/markets/indices", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" })
      .then(async (r) => { const j = await r.json(); if (!r.ok) throw new Error(j.error); return j as Data; })
      .then((j) => { if (live) { setD(j); setErr(null); } })
      .catch((e) => { if (live) setErr((e as Error).message || "Could not load the indices."); });
    return () => { live = false; };
  }, []);

  const shown = useMemo(() => {
    if (!d) return [];
    const needle = q.trim().toUpperCase();
    return d.indices
      .filter((i) => (!cat || i.category === cat) && (!needle || i.key.includes(needle) || i.name.toUpperCase().includes(needle)))
      .sort((a, b) => (b.perf[period] ?? -Infinity) - (a.perf[period] ?? -Infinity));
  }, [d, cat, q, period]);

  const p = d?.periods.find((x) => x.id === period);
  const from = d?.anchors?.dates[period] ?? null;
  const sel = "rounded-lg border border-line bg-panel px-2 py-1.5 text-sm";
  const counts = useMemo(() => {
    const m = new Map<string, number>();
    for (const i of d?.indices ?? []) m.set(i.category, (m.get(i.category) ?? 0) + 1);
    return m;
  }, [d]);

  return (
    <section className="space-y-3" aria-label={fixed ? `${fixed} indices` : "NSE indices"} aria-busy={!d && !err}>
      {!fixed ? (
        <nav aria-label="Index family" className="flex flex-wrap gap-1">
          {["", ...(d?.categories ?? [])].map((c) => (
            <button key={c || "all"} type="button" aria-pressed={cat === c} onClick={() => setCat(c)}
              className={`rounded-full border px-3 py-1 text-xs ${cat === c ? "border-accent/50 bg-accent/15 text-accent" : "border-line text-soft hover:bg-white/5"}`}>
              {c || "All"} <span className="text-muted">{c ? counts.get(c) ?? 0 : d?.indices.length ?? 0}</span>
            </button>
          ))}
        </nav>
      ) : null}

      <div className="flex flex-wrap items-end gap-2">
        <label className="grid gap-0.5 text-[11px] text-muted">Search
          <input aria-label="Search indices" value={q} onChange={(e) => setQ(e.target.value)} placeholder="e.g. BANK" className={`${sel} w-44`} />
        </label>
        <label className="grid gap-0.5 text-[11px] text-muted">Period
          <select aria-label="Period" value={period} onChange={(e) => setPeriod(e.target.value as PeriodId)} className={sel}>
            {(d?.periods ?? []).map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}
          </select>
        </label>
        <div role="group" aria-label="View" className="flex overflow-hidden rounded-lg border border-line text-sm">
          {(["heatmap", "table"] as const).map((v) => (
            <button key={v} type="button" aria-pressed={view === v} onClick={() => setView(v)} className={`px-3 py-1.5 capitalize ${view === v ? "bg-white/10" : "text-soft hover:bg-white/5"}`}>{v}</button>
          ))}
        </div>
        {!d && !err ? <span className="pb-2 text-xs text-muted">Loading…</span> : null}
      </div>

      {err ? <p role="alert" className="rounded-lg border border-down/40 bg-down/10 px-3 py-2 text-sm text-down">{err}</p> : null}

      {d && view === "heatmap" ? (
        <>
          <ul className="grid grid-cols-2 gap-1 sm:grid-cols-3 lg:grid-cols-5 xl:grid-cols-6" data-testid="index-heatmap">
            {shown.map((i) => {
              const v = i.perf[period];
              const label = `${i.key}: ${p?.label ?? period} ${v === null ? "not available" : pct(v)}${i.stale ? `, stale (last ${fdate(i.lastDate)})` : ""}. Open the index.`;
              return (
                <li key={i.key}>
                  <Link href={indexHref(i.key)} aria-label={label} title={label}
                    className="block h-16 rounded-md border border-black/20 p-1.5 leading-tight outline-offset-[-2px] hover:brightness-110 focus-visible:outline-2"
                    style={{ background: shade(intensity(v, { kind: "diverging", range: RANGE[period] }, 0), false) }}>
                    <span className="block truncate text-xs font-medium">{i.name}</span>
                    <span className="block font-mono text-[11px] opacity-80">{v === null ? "n/a" : pct(v)}{i.stale ? " · stale" : ""}</span>
                  </Link>
                </li>
              );
            })}
          </ul>
          <div className="flex flex-wrap items-center gap-3 text-[11px] text-muted" data-testid="index-heatmap-legend">
            <span className="flex items-center gap-1">≤ −{RANGE[period]}%
              <span className="inline-block h-2 w-28 rounded" style={{ background: `linear-gradient(90deg, ${shade(-1, false)}, ${shade(0, false)}, ${shade(1, false)})` }} />
              ≥ +{RANGE[period]}%</span>
            <span className="flex items-center gap-1"><span className="inline-block h-2 w-4 rounded" style={{ background: shade(null, false) }} /> no value</span>
            <span>Equal-size tiles, sorted by {p?.label ?? period} return.</span>
          </div>
        </>
      ) : null}

      {d && view === "table" ? (
        <div className="overflow-auto rounded-xl border border-line" data-testid="index-table">
          <table className="w-full min-w-[860px] text-sm">
            <thead className="bg-panel text-left text-[11px] uppercase tracking-wide text-muted">
              <tr>
                <th className="px-3 py-2">Index</th><th className="px-3 py-2">Family</th>
                <th className="px-3 py-2 text-right">Close</th><th className="px-3 py-2 text-right">1D</th>
                {period !== "1d" ? <th className="px-3 py-2 text-right">{p?.label}</th> : null}
                <th className="px-3 py-2 text-right">P/E</th><th className="px-3 py-2 text-right">P/B</th><th className="px-3 py-2 text-right">Div yield</th>
                <th className="px-3 py-2">Data</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((i) => (
                <tr key={i.key} className="border-t border-line">
                  <td className="px-3 py-1.5"><Link href={indexHref(i.key)} className="hover:underline">{i.name}</Link></td>
                  <td className="px-3 py-1.5 text-xs text-muted">{i.category}</td>
                  <td className="px-3 py-1.5 text-right font-mono">{f2(i.close)}</td>
                  <td className={`px-3 py-1.5 text-right font-mono ${tone(i.perf["1d"])}`}>{pct(i.perf["1d"])}</td>
                  {period !== "1d" ? <td className={`px-3 py-1.5 text-right font-mono ${tone(i.perf[period])}`}>{pct(i.perf[period])}</td> : null}
                  <td className="px-3 py-1.5 text-right font-mono">{f2(i.pe)}</td>
                  <td className="px-3 py-1.5 text-right font-mono">{f2(i.pb)}</td>
                  <td className="px-3 py-1.5 text-right font-mono">{i.divYield === null ? "—" : `${f2(i.divYield)}%`}</td>
                  <td className="px-3 py-1.5 text-[11px] text-muted">
                    {[i.stale ? `stale · ${fdate(i.lastDate)}` : null, i.constituents ? "members" : null, i.underlying ? "F&O" : null].filter(Boolean).join(" · ") || "—"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}

      {d && !shown.length ? <p className="text-sm text-muted">No index matches this selection.</p> : null}

      {d ? (
        <div className="space-y-1 rounded-xl border border-line bg-panel/40 p-3 text-xs text-muted" data-testid="index-source-note">
          <p>
            <b className="text-soft">End of day · NSE session {fdate(d.asOf)}.</b> {d.indices.length} indices from NSE&apos;s daily index file; families follow NSE&apos;s
            index naming. {p ? `${p.label} return: close on ${fdate(d.asOf)} against the close on ${fdate(from)}${p.sessions ? ` (${p.sessions} session${p.sessions === 1 ? "" : "s"} earlier)` : " (last session of the previous year)"}.` : ""}{" "}
            An index that did not print on either date shows n/a; one whose last print is older than the session is marked stale.
          </p>
          <p>P/E, P/B and dividend yield are NSE&apos;s latest published values for the session (no valuation history is stored). &quot;Members&quot; means NSE publishes a constituent list the terminal loads; &quot;F&amp;O&quot; means the index has listed derivatives.</p>
          <p><b className="text-soft">Contribution analysis:</b> {d.contributionUnavailable}</p>
        </div>
      ) : null}
    </section>
  );
}
