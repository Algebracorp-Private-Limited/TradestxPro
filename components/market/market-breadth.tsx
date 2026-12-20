"use client";

// MKT-07 Market Breadth: current session from the shared equity scope, history from the stored candles.
import { useCallback, useEffect, useRef, useState } from "react";
import { MARKET_ACCENT, SourceNote, fdate, n0, pct, tone } from "./equity-bits";

type Share = { above: number; eligible: number; pct: number | null };
type Counts = {
  members: number; advances: number; declines: number; unchanged: number; excludedCorporateAction: number; noPreviousClose: number;
  adRatio: number | null; newHighs: number; newLows: number; above: { ema20: Share; ema50: Share; ema200: Share };
  participation: { bullish: number; bearish: number; eligible: number; bullishPct: number | null; bearishPct: number | null };
};
type Sector = Counts & { sector: string; avgChangePct: number | null; advancePct: number | null };
type Day = { d: string; advances: number; declines: number; unchanged: number; excluded: number; compared: number; ad: number; mcclellan: number | null };
type Data = {
  universe: string; indices: string[]; asOf: string | null; previousSession: string | null; availability: { stats: boolean; futures: boolean };
  counts: Counts; sectors: Sector[]; sectorCoverage: { classified: number; members: number };
  history: { source: "stored" | "computed"; days: Day[]; mcclellanUnavailable: string | null };
  divergence: { kind: "bearish" | "bullish" | "none" | null; benchmark: string | null; lookback: number; detail: string };
};

const share = (s: Share) => (s.pct === null ? "—" : `${s.pct.toFixed(1)}%`);

function Stat({ label, value, sub, cls }: { label: string; value: string; sub?: string; cls?: string }) {
  return (
    <div className="rounded-xl border border-line bg-panel/60 p-3">
      <div className="text-[11px] text-muted">{label}</div>
      <div className={`mt-0.5 font-mono text-lg ${cls ?? ""}`}>{value}</div>
      {sub ? <div className="text-[11px] text-muted">{sub}</div> : null}
    </div>
  );
}

function Bar({ label, s }: { label: string; s: Share }) {
  return (
    <div>
      <div className="flex justify-between text-xs"><span className="text-soft">{label}</span><span className="font-mono">{share(s)} <span className="text-muted">({n0(s.above)} of {n0(s.eligible)})</span></span></div>
      <div className="mt-1 h-1.5 overflow-hidden rounded bg-white/10" aria-hidden>
        <div className="h-full" style={{ width: `${s.pct ?? 0}%`, background: MARKET_ACCENT }} />
      </div>
    </div>
  );
}

/** A small line chart for a daily series; `zero` draws the zero line (oscillators). */
function Line({ days, values, label, zero = false }: { days: Day[]; values: (number | null)[]; label: string; zero?: boolean }) {
  const W = 720, H = 160, P = 4;
  const pts = values.map((v, i) => ({ i, v })).filter((p): p is { i: number; v: number } => p.v !== null && Number.isFinite(p.v));
  if (pts.length < 2) return <p className="text-xs text-muted">Not enough history to draw {label.toLowerCase()}.</p>;
  let lo = Math.min(...pts.map((p) => p.v)), hi = Math.max(...pts.map((p) => p.v));
  if (zero) { lo = Math.min(lo, 0); hi = Math.max(hi, 0); }
  if (hi === lo) hi = lo + 1;
  const x = (i: number) => P + (i / Math.max(1, days.length - 1)) * (W - 2 * P);
  const y = (v: number) => H - P - ((v - lo) / (hi - lo)) * (H - 2 * P);
  const d = pts.map((p, k) => `${k ? "L" : "M"}${x(p.i).toFixed(1)},${y(p.v).toFixed(1)}`).join("");
  const last = pts[pts.length - 1];
  return (
    <figure>
      <svg viewBox={`0 0 ${W} ${H}`} className="h-40 w-full" role="img" aria-label={`${label}: ${days.length} sessions from ${fdate(days[0].d)} to ${fdate(days[days.length - 1].d)}, latest ${last.v.toFixed(1)}`} preserveAspectRatio="none">
        {zero ? <line x1={P} x2={W - P} y1={y(0)} y2={y(0)} stroke="currentColor" strokeOpacity={0.25} strokeDasharray="4 4" /> : null}
        <path d={d} fill="none" stroke={MARKET_ACCENT} strokeWidth={1.75} vectorEffect="non-scaling-stroke" />
      </svg>
      <figcaption className="mt-1 flex justify-between text-[11px] text-muted">
        <span>{fdate(days[0].d)}</span>
        <span>{label} · latest <b className={zero ? tone(last.v) : "text-soft"}>{last.v.toLocaleString("en-IN", { maximumFractionDigits: 1 })}</b></span>
        <span>{fdate(days[days.length - 1].d)}</span>
      </figcaption>
    </figure>
  );
}

export function MarketBreadth() {
  const [index, setIndex] = useState("");
  const [d, setD] = useState<Data | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const seq = useRef(0);

  const load = useCallback(async () => {
    const my = ++seq.current;
    setBusy(true);
    try {
      const res = await fetch("/api/markets/breadth", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ index: index || undefined }) });
      const j = await res.json();
      if (my !== seq.current) return;
      if (!res.ok) throw new Error(j.error);
      setD(j);
      setErr(null);
    } catch (e) {
      if (my === seq.current) setErr((e as Error).message || "Could not load market breadth.");
    } finally {
      if (my === seq.current) setBusy(false);
    }
  }, [index]);

  useEffect(() => {
    Promise.resolve().then(load);
  }, [load]);

  const c = d?.counts;
  const days = d?.history.days ?? [];
  const compared = c ? c.advances + c.declines + c.unchanged : 0;
  const div = d?.divergence;

  return (
    <section className="space-y-4" aria-label="Market breadth" aria-busy={busy}>
      <div className="flex flex-wrap items-center gap-2">
        <label className="text-xs text-muted" htmlFor="breadth-universe">Universe</label>
        <select id="breadth-universe" value={index} onChange={(e) => setIndex(e.target.value)} className="rounded-lg border border-line bg-panel px-2 py-1.5 text-sm">
          <option value="">All NSE equities (ETFs excluded)</option>
          {(d?.indices ?? []).map((k) => <option key={k} value={k}>{k}</option>)}
        </select>
        {busy ? <span className="text-xs text-muted">Loading…</span> : null}
      </div>
      {err ? <p role="alert" className="rounded-lg border border-down/40 bg-down/10 px-3 py-2 text-sm text-down">{err}</p> : null}

      {c ? (
        <>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-6" data-testid="breadth-counts">
            <Stat label="Advances" value={n0(c.advances)} cls="text-up" sub={compared ? `${((c.advances / compared) * 100).toFixed(1)}% of ${n0(compared)}` : undefined} />
            <Stat label="Declines" value={n0(c.declines)} cls="text-down" sub={compared ? `${((c.declines / compared) * 100).toFixed(1)}% of ${n0(compared)}` : undefined} />
            <Stat label="Unchanged" value={n0(c.unchanged)} />
            <Stat label="Advance/decline ratio" value={c.adRatio === null ? "—" : c.adRatio.toFixed(2)} sub="advances ÷ declines" />
            <Stat label="New 52-week highs" value={n0(c.newHighs)} cls="text-up" />
            <Stat label="New 52-week lows" value={n0(c.newLows)} cls="text-down" />
          </div>

          <div className="grid gap-3 lg:grid-cols-2">
            <div className="space-y-3 rounded-xl border border-line bg-panel/60 p-3">
              <h2 className="text-sm font-medium">Participation</h2>
              <Bar label="Above EMA 20" s={c.above.ema20} />
              <Bar label="Above EMA 50" s={c.above.ema50} />
              <Bar label="Above EMA 200" s={c.above.ema200} />
              <div className="grid grid-cols-2 gap-2 pt-1 text-xs">
                <div><span className="text-muted">Bullish</span> <b className="font-mono text-up">{c.participation.bullishPct === null ? "—" : `${c.participation.bullishPct.toFixed(1)}%`}</b><div className="text-[11px] text-muted">close &gt; EMA20 &gt; EMA50 &gt; EMA200</div></div>
                <div><span className="text-muted">Bearish</span> <b className="font-mono text-down">{c.participation.bearishPct === null ? "—" : `${c.participation.bearishPct.toFixed(1)}%`}</b><div className="text-[11px] text-muted">close below EMA200</div></div>
              </div>
              <p className="text-[11px] text-muted">
                Of {n0(c.participation.eligible)} stocks with all three averages. Averages are built from unadjusted candles, so a stock with a split, bonus or rights issue in the last 90 days (EMA 20/50) or year (EMA 200, trend) is left out.
              </p>
            </div>
            <div className="space-y-2 rounded-xl border border-line bg-panel/60 p-3" data-testid="breadth-divergence">
              <h2 className="text-sm font-medium">Breadth divergence ({div?.lookback ?? 20} sessions)</h2>
              <p className={`text-sm ${div?.kind === "bearish" ? "text-down" : div?.kind === "bullish" ? "text-up" : "text-soft"}`}>
                {div?.kind === "bearish" ? "Bearish divergence" : div?.kind === "bullish" ? "Bullish divergence" : div?.kind === "none" ? "No divergence" : "Not available"}
              </p>
              <p className="text-xs text-muted">{div?.detail}</p>
              <p className="text-[11px] text-muted">A description of the latest session against {div?.benchmark ?? "the benchmark"}, not a forecast or a probability.</p>
            </div>
          </div>

          <div className="grid gap-3 lg:grid-cols-2">
            <div className="rounded-xl border border-line bg-panel/60 p-3">
              <h2 className="mb-2 text-sm font-medium">Advance/decline line</h2>
              <Line days={days} values={days.map((x) => x.ad)} label="Cumulative advances − declines" />
            </div>
            <div className="rounded-xl border border-line bg-panel/60 p-3" data-testid="breadth-mcclellan">
              <h2 className="mb-2 text-sm font-medium">McClellan Oscillator</h2>
              {d.history.mcclellanUnavailable ? <p className="text-xs text-muted">{d.history.mcclellanUnavailable}</p> : <Line days={days} values={days.map((x) => x.mcclellan)} label="EMA19 − EMA39 of ratio-adjusted net advances" zero />}
            </div>
          </div>

          <div className="overflow-x-auto rounded-xl border border-line">
            <table className="w-full min-w-[720px] text-sm" data-testid="sector-breadth">
              <caption className="px-3 py-2 text-left text-sm font-medium">Sector breadth <span className="text-xs font-normal text-muted">· sectors with 3 or more stocks, strongest advance share first</span></caption>
              <thead className="text-xs text-muted">
                <tr className="border-y border-line">
                  {["Sector", "Stocks", "Adv", "Dec", "Unch", "Adv %", "Avg change", "Above EMA 50", "Bullish"].map((h, i) => (
                    <th key={h} scope="col" className={`px-3 py-2 font-normal ${i ? "text-right" : "text-left"}`}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {d.sectors.map((s) => (
                  <tr key={s.sector} className="border-b border-line/60">
                    <th scope="row" className="px-3 py-1.5 text-left font-normal">{s.sector}</th>
                    <td className="px-3 py-1.5 text-right font-mono">{n0(s.members)}</td>
                    <td className="px-3 py-1.5 text-right font-mono text-up">{n0(s.advances)}</td>
                    <td className="px-3 py-1.5 text-right font-mono text-down">{n0(s.declines)}</td>
                    <td className="px-3 py-1.5 text-right font-mono">{n0(s.unchanged)}</td>
                    <td className="px-3 py-1.5 text-right font-mono">{s.advancePct === null ? "—" : `${s.advancePct.toFixed(0)}%`}</td>
                    <td className={`px-3 py-1.5 text-right font-mono ${tone(s.avgChangePct)}`}>{pct(s.avgChangePct)}</td>
                    <td className="px-3 py-1.5 text-right font-mono">{share(s.above.ema50)}</td>
                    <td className="px-3 py-1.5 text-right font-mono">{s.participation.bullishPct === null ? "—" : `${s.participation.bullishPct.toFixed(0)}%`}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="space-y-1 rounded-xl border border-line bg-panel/40 p-3 text-[11px] text-muted" data-testid="breadth-universe-note">
            <p>
              <b className="text-soft">Universe:</b> {d.universe === "MARKET" ? "every NSE equity in the daily bhavcopy" : `the current ${d.universe} constituent list`}, ETFs excluded — {n0(c.members)} stocks.
              {" "}Compared with the previous close: {n0(compared)}. Left out: {n0(c.excludedCorporateAction)} with a split, bonus or rights ex-date on the session (NSE&apos;s previous close is not adjusted), {n0(c.noPreviousClose)} without a previous close.
            </p>
            <p>
              <b className="text-soft">History:</b> {days.length} sessions ({days.length ? `${fdate(days[0].d)} – ${fdate(days[days.length - 1].d)}` : "none"}), each stock against its previous traded close, {d.history.source === "stored" ? "stored by the end-of-day job" : "computed on request (migration 016 stores it; awaiting owner approval)"}.
              {d.universe === "MARKET" ? " The market universe excludes the ETFs on NSE's latest ETF list." : ` Past sessions use today's ${d.universe} list, so stocks that left the index are not counted (survivorship).`}
              {" "}New highs and lows use the movers&apos; 52-week rules.
            </p>
            <p>Sectors classified for {n0(d.sectorCoverage.classified)} of {n0(d.sectorCoverage.members)} stocks; the rest count in the totals only.</p>
          </div>
          <SourceNote meta={{ asOf: d.asOf, previousSession: d.previousSession, availability: d.availability, sectorCoverage: { classified: d.sectorCoverage.classified, universe: d.sectorCoverage.members } }} />
        </>
      ) : null}
    </section>
  );
}
