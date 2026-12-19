"use client";

import { useEffect, useState } from "react";
import { MODULE_COLORS } from "@/lib/xchart-pro/tokens";
import type { Movement, PriceRange } from "@/lib/xchart-pro/explain";
import { useJson } from "./use-chart-vision";

type ExplainData = {
  ok: boolean; symbol: string; name?: string; kind?: "equity" | "index"; insufficient?: string[];
  movement?: Movement; ranges?: PriceRange[]; rangeNote?: string;
  trend?: { reading: string; confidence: string; flags: string[]; evidence: { id: string; label: string; detail: string }[] } | null;
  setup?: { status: string; setup: string; direction: "long" | "short" | null; reasonsToAvoid: string[]; missing: string[] };
  plan?: { entry: { low: number; high: number }; stop: number | null; targets: { price: number; label: string }[]; confirmation: string | null; invalidation: string | null; rewardRisk: number | null } | null;
  notices?: string[];
  text?: { summary: string; points: string[] }; source?: string; model?: string | null; fallbackReason?: string | null; aiAllowed?: boolean;
  provenance?: { exchangeTime?: string | null; source?: string } | null;
};

// Daily-bar horizons only: the setup engine never builds intraday setups from daily bars.
const HORIZONS = [["swing", "Swing"], ["positional", "Positional"], ["short-term-investment", "Short-term investment"]] as const;
const OPEN_KEY = "txp.chart.explain.open";
const btn = "rounded-md border border-line px-2 py-0.5 text-[11px] hover:bg-white/5 disabled:opacity-50";

/** NSE stocks and indices only: the explanation reads the stored end-of-day bars. */
export function explainable(symbol: string): boolean {
  return /^(NSE:[A-Z0-9&.-]{1,30}|NSEIDX:[A-Z0-9 &.-]{2,40})$/.test(symbol);
}

const sign = (v: number | null) => (v === null ? "–" : `${v > 0 ? "▲ +" : v < 0 ? "▼ " : ""}${v}%`);
const tone = (v: number | null) => (v === null ? "text-muted" : v > 0 ? "text-up" : v < 0 ? "text-down" : "text-soft");

/**
 * Explain (below the chart): movement, trend, setup with entry and exit levels, and historical-volatility ranges for an
 * NSE stock or index, from deterministic engines. "Explain with AI" asks the AI to word the same facts (one request per
 * click). Replaces the generic AI analysis card that sat under the chart page.
 */
export function ExplainPanel({ symbol, replayBeforeEnd = false }: { symbol: string; replayBeforeEnd?: boolean }) {
  const [open, setOpen] = useState(true);
  const [horizon, setHorizon] = useState<string>("swing");
  const [aiKey, setAiKey] = useState<string | null>(null);
  useEffect(() => {
    Promise.resolve().then(() => { try { setOpen(localStorage.getItem(OPEN_KEY) !== "0"); } catch {} });
  }, []);
  const toggle = () => setOpen((o) => { try { localStorage.setItem(OPEN_KEY, o ? "0" : "1"); } catch {} return !o; });
  // During replay before the last bar the latest readings would reveal the future: nothing is fetched or shown.
  const ok = explainable(symbol) && !replayBeforeEnd;
  const key = `${symbol}|${horizon}`;
  const ai = aiKey === key;
  const url = open && ok ? `/api/charts/explain?symbol=${encodeURIComponent(symbol)}&horizon=${horizon}${ai ? "&ai=1" : ""}` : null;
  const { data, error, loading } = useJson<ExplainData>(url);
  const m = data?.movement;
  return (
    <section role="region" aria-label="Explain this chart" className="border-b border-line bg-panel px-3 py-2 text-[12px]">
      <div className="flex flex-wrap items-center gap-2">
        <button onClick={toggle} aria-expanded={open} className="font-medium" style={{ color: MODULE_COLORS["XChart AI"] }}>{open ? "▾" : "▸"} Explain{data?.name ? ` · ${data.name}` : ""}</button>
        {open && ok && (
          <>
            <label className="sr-only" htmlFor="explain-horizon">Horizon</label>
            <select id="explain-horizon" value={horizon} onChange={(e) => setHorizon(e.target.value)} className="h-7 rounded-md border border-line bg-ink px-1.5 text-[11px]">
              {HORIZONS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
            <button onClick={() => setAiKey(key)} disabled={ai || data?.aiAllowed === false} className={btn} title="The AI words the computed facts below; it adds no numbers">{ai ? (loading ? "Asking the AI…" : "AI explanation") : "Explain with AI"}</button>
          </>
        )}
        {ok && data?.provenance?.exchangeTime && <span className="text-[10px] text-muted">End-of-day data as of {data.provenance.exchangeTime}</span>}
      </div>
      {open && replayBeforeEnd && <p className="mt-1 text-muted">Hidden during replay: the explanation uses the latest data. Move replay to the last bar to see it.</p>}
      {open && !ok && !replayBeforeEnd && <p className="mt-1 text-muted">The explanation covers NSE stocks and indices on end-of-day data.</p>}
      {open && ok && (
        <div className="mt-1.5 space-y-2">
          {loading && !data && <p className="text-muted">Building the explanation…</p>}
          {error && <p className="text-gold">Unavailable: {error}</p>}
          {data?.insufficient && <p className="text-gold">Insufficient data: {data.insufficient.join(", ")}.</p>}
          {data?.text && (
            <div className="space-y-1">
              <p className="text-soft">{data.text.summary}</p>
              <ul className="list-disc space-y-0.5 pl-5 text-muted">{data.text.points.map((p, i) => <li key={i}>{p}</li>)}</ul>
              <p className="text-[10px] text-muted">{data.source === "ai" || data.source === "cache" ? `Worded by AI (${data.model ?? "model"}) from the computed facts.` : data.source === "fallback" ? `Deterministic text (AI unavailable: ${data.fallbackReason ?? "no answer"}).` : "Deterministic text from the computed facts."}</p>
            </div>
          )}
          {m && (
            <div className="grid gap-2 md:grid-cols-2 xl:grid-cols-4">
              <div className="rounded-lg border border-line p-2">
                <p className="mb-1 text-[10px] uppercase tracking-wide text-muted">Movement</p>
                <p className="font-mono">Close {m.close} · {m.date}</p>
                <p className="flex flex-wrap gap-x-3 font-mono text-[11px]">{m.changes.map((c) => <span key={c.label} className={tone(c.pct)}>{c.label} {sign(c.pct)}</span>)}</p>
                {m.range52w && <p className="text-[11px] text-muted">52-week range {m.range52w.low} – {m.range52w.high} · at {m.range52w.positionPct}%</p>}
              </div>
              <div className="rounded-lg border border-line p-2">
                <p className="mb-1 text-[10px] uppercase tracking-wide text-muted">Trend</p>
                {data?.trend ? (
                  <>
                    <p>{data.trend.reading} <span className="text-muted">({data.trend.confidence} confidence)</span></p>
                    <ul className="text-[11px] text-muted">{data.trend.evidence.slice(0, 3).map((e) => <li key={e.id} title={e.detail}>{e.label}</li>)}</ul>
                  </>
                ) : <p className="text-muted">Not enough history for a trend reading.</p>}
              </div>
              <div className="rounded-lg border border-line p-2">
                <p className="mb-1 text-[10px] uppercase tracking-wide text-muted">Setup · entry and exit</p>
                {data?.setup && <p>{data.setup.status}{data.setup.setup ? <span className="text-muted"> · {data.setup.setup}</span> : null}</p>}
                {data?.plan ? (
                  <div className="font-mono text-[11px]">
                    <p>Entry {data.plan.entry.low} – {data.plan.entry.high}</p>
                    {data.plan.stop !== null && <p className="text-down">Stop (exit) {data.plan.stop}</p>}
                    {data.plan.targets.map((t) => <p key={t.label} className="text-up">{t.label} {t.price}</p>)}
                    {data.plan.rewardRisk !== null && <p className="text-muted">Reward/risk {data.plan.rewardRisk}</p>}
                  </div>
                ) : data?.setup?.reasonsToAvoid.length ? <p className="text-[11px] text-muted">{data.setup.reasonsToAvoid[0]}</p> : null}
                {data?.notices?.map((n) => <p key={n} className="text-[11px] text-gold">{n}</p>)}
                {data?.setup?.direction === "short" && <p className="text-[11px] text-muted">A short setup is an analytical reading, not advice to short.</p>}
              </div>
              <div className="rounded-lg border border-line p-2">
                <p className="mb-1 text-[10px] uppercase tracking-wide text-muted">Price range (historical volatility)</p>
                {data?.ranges?.length ? (
                  <table className="w-full font-mono text-[11px]">
                    <thead><tr className="text-muted"><th className="text-left font-normal">Horizon</th><th className="text-left font-normal">Range</th><th className="text-right font-normal">Held</th></tr></thead>
                    <tbody>
                      {data.ranges.map((r) => (
                        <tr key={`${r.horizonDays}-${r.level}`}>
                          <td>{r.horizonDays}d · {Math.round(r.level * 100)}%</td>
                          <td>{r.low} – {r.high}</td>
                          <td className="text-right" title={r.coverage ? `${r.coverage.inside} of ${r.coverage.windows} past windows` : "Too little history to check"}>{r.coverage ? `${r.coverage.pct}%` : "–"}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                ) : <p className="text-muted">Needs at least 60 daily returns.</p>}
                {data?.rangeNote && <p className="mt-1 text-[10px] text-muted">{data.rangeNote}</p>}
              </div>
            </div>
          )}
          <p className="text-[10px] text-muted">Rule-based readings of past prices for research and education; not investment advice. Ranges and setups are not probabilities of profit.</p>
        </div>
      )}
    </section>
  );
}
