"use client";

// MKT-03 sector / index detail: price, performance against the benchmark, relative strength, technicals,
// latest valuation, members with gainers and losers, breadth and futures build-up.
import Link from "next/link";
import { useEffect, useState } from "react";
import { SeriesLine, SymbolCell, crore, f2, fdate, n0, pct, tone, type Row } from "./equity-bits";

type PeriodId = "1d" | "1w" | "1m" | "3m" | "6m" | "1y" | "ytd";
type Perf = Record<PeriodId, number | null>;
type Counts = { members: number; advances: number; declines: number; unchanged: number; adRatio: number | null; newHighs: number; newLows: number;
  above: Record<"ema20" | "ema50" | "ema200", { above: number; eligible: number; pct: number | null }> };
type Sector = { sector: string; members: number; advances: number; declines: number; avgChangePct: number | null };
type Fo = { id: string; label: string; total: number; rows: Row[] };
type Members = {
  asOf: string | null; previousSession: string | null; availability: { stats: boolean; futures: boolean };
  total: number; rows: Row[]; gainers: Row[]; losers: Row[]; breadth: { counts: Counts; sectors: Sector[] };
  fo: Fo[] | null; foUnavailable: string | null; withFutures: number;
};
type Tech = { bars: number; close: number; ema20: number | null; ema50: number | null; ema200: number | null; rsi14: number | null;
  trend: "up" | "down" | "mixed" | null; high52: number | null; low52: number | null; fromHigh52Pct: number | null; fromLow52Pct: number | null };
type Detail = {
  key: string; name: string; category: string; lastDate: string | null; stale: boolean; asOf: string | null; close: number | null; changePct: number | null;
  valuation: { pe: number | null; pb: number | null; divYield: number | null; asOf: string | null };
  periods: { id: PeriodId; label: string; sessions: number | null }[]; perf: Perf; benchmark: { key: string; perf: Perf }; relative: Perf;
  rsLine: { dates: string[]; values: number[] }; history: { dates: string[]; closes: number[] }; technicals: Tech | null;
  underlying: string | null; chartSymbol: string; members: Members | null; membersUnavailable: string | null;
  contributionUnavailable: string; newsUnavailable: string;
};

const card = "rounded-xl border border-line bg-panel/40 p-3";
const TREND: Record<string, string> = { up: "Uptrend (close > EMA20 > EMA50 > EMA200)", down: "Downtrend (close < EMA20 < EMA50 < EMA200)", mixed: "Mixed (EMAs not stacked)" };

function MiniTable({ rows, label }: { rows: Row[]; label: string }) {
  if (!rows.length) return <p className="text-xs text-muted">None.</p>;
  return (
    <table className="w-full text-sm" aria-label={label}>
      <tbody>
        {rows.map((r) => (
          <tr key={r.symbol} className="border-t border-line first:border-t-0">
            <td className="py-1 pr-2"><SymbolCell r={r} /></td>
            <td className="py-1 text-right font-mono">{f2(r.close)}</td>
            <td className={`py-1 pl-2 text-right font-mono ${tone(r.changePct)}`}>{pct(r.changePct)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function IndexDetail({ indexKey }: { indexKey: string }) {
  const [d, setD] = useState<Detail | null>(null);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    fetch("/api/markets/index-detail", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ key: indexKey }) })
      .then(async (r) => { const j = await r.json(); if (!r.ok) throw new Error(j.error); return j as Detail; })
      .then((j) => { if (live) { setD(j); setErr(null); } })
      .catch((e) => { if (live) setErr((e as Error).message || "Could not load the index."); });
    return () => { live = false; };
  }, [indexKey]);

  if (err) return <p role="alert" className="rounded-lg border border-down/40 bg-down/10 px-3 py-2 text-sm text-down">{err}</p>;
  if (!d) return <p className="text-sm text-muted" aria-busy="true">Loading {indexKey}…</p>;
  const t = d.technicals, m = d.members;
  const chart = `/charts?symbol=${encodeURIComponent(d.chartSymbol)}`;

  return (
    <div className="space-y-4" data-testid="index-detail">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-xs text-muted">{d.category}{d.underlying ? " · F&O underlying" : ""}</p>
          <h1 className="text-2xl font-semibold tracking-tight">{d.name}</h1>
          <p className="mt-1 flex flex-wrap items-baseline gap-3">
            <span className="font-mono text-2xl">{f2(d.close)}</span>
            <span className={`font-mono ${tone(d.changePct)}`}>{pct(d.changePct)}</span>
            <span className="text-xs text-muted" data-testid="index-freshness">End of day · NSE close {fdate(d.lastDate)}{d.stale ? ` · stale (latest session ${fdate(d.asOf)})` : ""}</span>
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link href={chart} className="rounded-lg border border-accent/40 bg-accent/10 px-3 py-2 text-sm text-accent hover:bg-accent/20">Open in XChart →</Link>
          {d.underlying ? <Link href={`/derivatives/${encodeURIComponent(d.underlying)}`} className="rounded-lg border border-line px-3 py-2 text-sm hover:bg-white/5">Futures &amp; options →</Link> : null}
        </div>
      </header>

      <section className={card} aria-label="Performance">
        <h2 className="mb-2 text-sm font-semibold">Performance against {d.benchmark.key}</h2>
        <div className="overflow-auto">
          <table className="w-full min-w-[560px] text-sm" data-testid="index-performance">
            <thead className="text-left text-[11px] uppercase tracking-wide text-muted">
              <tr><th className="py-1 pr-2" />{d.periods.map((p) => <th key={p.id} className="py-1 text-right">{p.label}</th>)}</tr>
            </thead>
            <tbody>
              <tr className="border-t border-line"><th scope="row" className="py-1 pr-2 text-left font-normal">{d.name}</th>{d.periods.map((p) => <td key={p.id} className={`py-1 text-right font-mono ${tone(d.perf[p.id])}`}>{pct(d.perf[p.id])}</td>)}</tr>
              <tr className="border-t border-line"><th scope="row" className="py-1 pr-2 text-left font-normal text-muted">{d.benchmark.key}</th>{d.periods.map((p) => <td key={p.id} className="py-1 text-right font-mono text-muted">{pct(d.benchmark.perf[p.id])}</td>)}</tr>
              <tr className="border-t border-line"><th scope="row" className="py-1 pr-2 text-left font-normal">Relative (pp)</th>{d.periods.map((p) => { const v = d.relative[p.id]; return <td key={p.id} className={`py-1 text-right font-mono ${tone(v)}`}>{v === null ? "—" : `${v > 0 ? "+" : ""}${v.toFixed(2)}`}</td>; })}</tr>
            </tbody>
          </table>
        </div>
        <p className="mt-2 text-[11px] text-muted">Returns are close-to-close on NSE session dates; relative is the index return minus the benchmark return in percentage points. Past performance only.</p>
      </section>

      <div className="grid gap-4 lg:grid-cols-2">
        <section className={card} aria-label="Price">
          <h2 className="mb-2 text-sm font-semibold">Close, last {d.history.dates.length} sessions</h2>
          <SeriesLine dates={d.history.dates} values={d.history.closes} label="Close" digits={2} />
        </section>
        <section className={card} aria-label="Relative strength">
          <h2 className="mb-2 text-sm font-semibold">Relative strength against {d.benchmark.key}</h2>
          <SeriesLine dates={d.rsLine.dates} values={d.rsLine.values} label="Index ÷ benchmark, rebased to 100" />
          <p className="mt-1 text-[11px] text-muted">Rising means the index is outperforming the benchmark; sessions where either did not print are skipped.</p>
        </section>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <section className={card} aria-label="Technicals" data-testid="index-technicals">
          <h2 className="mb-2 text-sm font-semibold">Technicals</h2>
          {t ? (
            <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-sm">
              <dt className="text-muted">Trend</dt><dd>{t.trend ? TREND[t.trend] : "Not enough history"}</dd>
              <dt className="text-muted">EMA 20 / 50 / 200</dt><dd className="font-mono">{f2(t.ema20)} / {f2(t.ema50)} / {f2(t.ema200)}</dd>
              <dt className="text-muted">RSI 14</dt><dd className="font-mono">{t.rsi14 === null ? "—" : t.rsi14.toFixed(1)}</dd>
              <dt className="text-muted">52-week high / low</dt><dd className="font-mono">{t.high52 === null ? "Needs 252 sessions" : `${f2(t.high52)} / ${f2(t.low52)}`}</dd>
              <dt className="text-muted">From 52-week high / low</dt><dd className="font-mono">{pct(t.fromHigh52Pct)} / {pct(t.fromLow52Pct)}</dd>
            </dl>
          ) : <p className="text-sm text-muted">No price history stored for this index.</p>}
          <p className="mt-2 text-[11px] text-muted">From {t?.bars ?? 0} stored daily closes (NSE index file). Descriptive only, not a forecast.</p>
        </section>
        <section className={card} aria-label="Valuation" data-testid="index-valuation">
          <h2 className="mb-2 text-sm font-semibold">Valuation</h2>
          <dl className="grid grid-cols-3 gap-2 text-sm">
            <div><dt className="text-[11px] text-muted">P/E</dt><dd className="font-mono">{f2(d.valuation.pe)}</dd></div>
            <div><dt className="text-[11px] text-muted">P/B</dt><dd className="font-mono">{f2(d.valuation.pb)}</dd></div>
            <div><dt className="text-[11px] text-muted">Dividend yield</dt><dd className="font-mono">{d.valuation.divYield === null ? "—" : `${f2(d.valuation.divYield)}%`}</dd></div>
          </dl>
          <p className="mt-2 text-[11px] text-muted">NSE&apos;s published values for {fdate(d.valuation.asOf)}. Only the latest values are stored, so no valuation history is shown.</p>
        </section>
      </div>

      {m ? (
        <>
          <div className="grid gap-4 lg:grid-cols-3">
            <section className={card} aria-label="Sector breadth" data-testid="index-breadth">
              <h2 className="mb-2 text-sm font-semibold">Breadth · {fdate(m.asOf)}</h2>
              <p className="text-sm"><span className="text-up">{m.breadth.counts.advances} up</span> · <span className="text-down">{m.breadth.counts.declines} down</span> · {m.breadth.counts.unchanged} unchanged</p>
              <div className="mt-2 flex h-2 overflow-hidden rounded bg-white/5" aria-hidden>
                <div className="bg-up" style={{ width: `${(m.breadth.counts.advances / Math.max(1, m.breadth.counts.members)) * 100}%` }} />
                <div className="bg-down" style={{ width: `${(m.breadth.counts.declines / Math.max(1, m.breadth.counts.members)) * 100}%` }} />
              </div>
              <dl className="mt-2 grid grid-cols-2 gap-1 text-xs">
                {(["ema20", "ema50", "ema200"] as const).map((k) => (
                  <div key={k} className="contents"><dt className="text-muted">Above {k.toUpperCase().replace("EMA", "EMA ")}</dt><dd className="font-mono">{m.breadth.counts.above[k].pct === null ? "—" : `${m.breadth.counts.above[k].pct!.toFixed(0)}% of ${m.breadth.counts.above[k].eligible}`}</dd></div>
                ))}
                <dt className="text-muted">New 52-week highs / lows</dt><dd className="font-mono">{m.breadth.counts.newHighs} / {m.breadth.counts.newLows}</dd>
              </dl>
              <Link href={`/markets/breadth?index=${encodeURIComponent(d.key)}`} className="mt-2 inline-block text-xs text-soft hover:underline">Full breadth →</Link>
            </section>
            <section className={card} aria-label="Top gainers"><h2 className="mb-2 text-sm font-semibold">Top gainers</h2><MiniTable rows={m.gainers} label="Top gainers" /></section>
            <section className={card} aria-label="Top losers"><h2 className="mb-2 text-sm font-semibold">Top losers</h2><MiniTable rows={m.losers} label="Top losers" /></section>
          </div>

          <section className={card} aria-label="F&O activity" data-testid="index-fo">
            <h2 className="mb-2 text-sm font-semibold">F&amp;O activity · {m.withFutures} of {m.total} members have stock futures</h2>
            {m.fo ? (
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                {m.fo.map((c) => (
                  <div key={c.id}>
                    <h3 className="text-xs text-muted">{c.label} · {c.total}</h3>
                    <ul className="mt-1 space-y-0.5 text-sm">
                      {c.rows.length ? c.rows.map((r) => (
                        <li key={r.symbol} className="flex justify-between gap-2 font-mono text-xs">
                          <Link href={`/charts?symbol=NSE:${encodeURIComponent(r.symbol)}`} className="hover:underline">{r.symbol}</Link>
                          <span className="text-muted">OI {pct(r.futures?.oiChangePct)} · px {pct(r.futures?.changePct)}</span>
                        </li>
                      )) : <li className="text-xs text-muted">None.</li>}
                    </ul>
                  </div>
                ))}
              </div>
            ) : <p className="text-sm text-muted">{m.foUnavailable}</p>}
            <p className="mt-2 text-[11px] text-muted">Near-month stock futures: price change against open-interest change (NSE F&amp;O bhavcopy). A build-up label describes positions opened or closed; it does not identify who traded.</p>
          </section>

          <section className={card} aria-label="Constituents" data-testid="index-members">
            <h2 className="mb-2 text-sm font-semibold">Constituents · {m.total}</h2>
            <div className="max-h-[28rem] overflow-auto">
              <table className="w-full min-w-[640px] text-sm">
                <thead className="sticky top-0 bg-panel text-left text-[11px] uppercase tracking-wide text-muted">
                  <tr><th className="px-2 py-1.5">Symbol</th><th className="px-2 py-1.5">Sector</th><th className="px-2 py-1.5 text-right">Close</th><th className="px-2 py-1.5 text-right">Change</th><th className="px-2 py-1.5 text-right">Turnover</th><th className="px-2 py-1.5 text-right">Market cap</th></tr>
                </thead>
                <tbody>
                  {m.rows.map((r) => (
                    <tr key={r.symbol} className="border-t border-line">
                      <td className="px-2 py-1"><SymbolCell r={r} /></td>
                      <td className="px-2 py-1 text-xs text-muted">{r.sector ?? "—"}</td>
                      <td className="px-2 py-1 text-right font-mono">{f2(r.close)}</td>
                      <td className={`px-2 py-1 text-right font-mono ${tone(r.changePct)}`}>{pct(r.changePct)}</td>
                      <td className="px-2 py-1 text-right font-mono">{crore(r.turnover)}</td>
                      <td className="px-2 py-1 text-right font-mono">{crore(r.mcap)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="mt-2 text-[11px] text-muted">Members from NSE&apos;s published constituent list; prices from the NSE equity bhavcopy for {fdate(m.asOf)} against each stock&apos;s previous traded close. {n0(m.total)} members, sorted by market cap.</p>
          </section>
        </>
      ) : <p className={`${card} text-sm text-muted`} data-testid="index-members-unavailable">{d.membersUnavailable}</p>}

      <section className={`${card} space-y-1 text-xs text-muted`} aria-label="Not available" data-testid="index-unavailable">
        <p><b className="text-soft">Contribution analysis:</b> {d.contributionUnavailable}</p>
        <p><b className="text-soft">Sector news:</b> {d.newsUnavailable}</p>
      </section>
    </div>
  );
}
