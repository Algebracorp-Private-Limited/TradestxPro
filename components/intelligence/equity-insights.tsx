"use client";

import { useEffect, useMemo, useState } from "react";
import { BUY_SETUPS, buyChecklist, explainEvidence, type Effect } from "@/lib/intelligence/equity/evidence-explain";
import type { SetupView } from "./setup-detail";
import { Card } from "./ui";

// Equity AI research, single stock: price chart, "when to buy" checklist and a detailed tile for every
// evidence line. Shown under the setup on the Equity AI page.

type Bar = { t: number; o: number; h: number; l: number; c: number; v: number };
const RANGES = { "3M": 63, "6M": 126, "1Y": 252 } as const;

const ema = (xs: number[], n: number) => {
  const k = 2 / (n + 1);
  const out: (number | null)[] = [];
  let e: number | null = null;
  xs.forEach((x, i) => {
    if (i < n - 1) return out.push(null);
    e = e === null ? xs.slice(0, n).reduce((a, b) => a + b, 0) / n : x * k + e * (1 - k);
    out.push(e);
  });
  return out;
};
const boll = (xs: number[], n = 20) =>
  xs.map((_, i) => {
    if (i < n - 1) return null;
    const w = xs.slice(i + 1 - n, i + 1);
    const m = w.reduce((a, b) => a + b, 0) / n;
    const sd = Math.sqrt(w.reduce((a, b) => a + (b - m) ** 2, 0) / n);
    return { up: m + 2 * sd, lo: m - 2 * sd };
  });

export function EquityInsights({ s }: { s: SetupView }) {
  const evidence = useMemo(() => {
    const seen = new Set<string>();
    return [...(s.regime?.evidence ?? []), ...s.evidence].filter((e) => !seen.has(e.id) && seen.add(e.id));
  }, [s]);
  const tiles = useMemo(() => explainEvidence(evidence), [evidence]);
  const check = useMemo(() => buyChecklist(evidence, s.rewardRisk, { status: s.status, reasonsToAvoid: s.reasonsToAvoid }), [evidence, s.rewardRisk, s.status, s.reasonsToAvoid]);
  return (
    <div className="space-y-4">
      <ResearchChart s={s} />
      <Card title={`When to buy: ${check.met} of ${check.checks.length} buy conditions met`}>
        <p className="mb-3 text-sm">{check.verdict}</p>
        <ul className="grid gap-2 md:grid-cols-2">
          {check.checks.map((c) => (
            <li key={c.id} className={`flex gap-2 rounded-lg border p-2 text-sm ${c.met === true ? "border-up/40" : c.met === false ? "border-down/40" : "border-line"}`}>
              <span aria-hidden className={c.met === true ? "text-up" : c.met === false ? "text-down" : "text-muted"}>{c.met === true ? "✔" : c.met === false ? "✘" : "?"}</span>
              <span><span className="block">{c.label}</span><span className="text-xs text-muted">{c.detail}</span></span>
            </li>
          ))}
        </ul>
        {s.confirmation && <p className="mt-3 text-sm"><b>Entry confirmation for this setup:</b> {s.confirmation}</p>}
        <details className="mt-3 text-sm">
          <summary className="cursor-pointer font-semibold">Which technical setups give a buy signal?</summary>
          <div className="mt-2 grid gap-2 md:grid-cols-2">
            {BUY_SETUPS.map((b) => (
              <div key={b.name} className="rounded-lg border border-line bg-ink/40 p-3">
                <p className="font-semibold">{b.name}</p>
                <p className="mt-1 text-xs"><b className="text-muted">When:</b> {b.when}</p>
                <p className="mt-1 text-xs"><b className="text-muted">Buy trigger:</b> {b.trigger}</p>
                <p className="mt-1 text-xs"><b className="text-muted">Stop:</b> {b.stop}</p>
              </div>
            ))}
          </div>
        </details>
        <p className="mt-2 text-[11px] text-muted">A checklist of common technical conditions, read from end-of-day data. It is education, not a recommendation.</p>
      </Card>
      <Card title="Every indicator explained">
        <div className="grid gap-3 md:grid-cols-2">
          {tiles.map((t) => (
            <article key={t.id} className={`rounded-xl border p-3 ${EFFECT[t.effect].border}`}>
              <div className="flex items-start justify-between gap-2">
                <h4 className="font-semibold">{t.title}</h4>
                <span className={`whitespace-nowrap rounded-md px-2 py-0.5 text-[11px] font-semibold ${EFFECT[t.effect].badge}`}>{EFFECT[t.effect].label}</span>
              </div>
              <p className="mt-1 rounded bg-ink/60 px-2 py-1 font-mono text-xs text-muted">{t.reading}</p>
              {t.what && <p className="mt-2 text-xs"><b>What it is:</b> {t.what}</p>}
              {t.here.length > 0 && (
                <div className="mt-2 text-sm"><b>What it means for {s.symbol}:</b>
                  <ul className="mt-1 list-disc space-y-0.5 pl-5">{t.here.map((h) => <li key={h}>{h}</li>)}</ul>
                </div>
              )}
              {t.terms.length > 0 && (
                <dl className="mt-2 space-y-0.5 text-xs text-muted">{t.terms.map((x) => <div key={x.term}><dt className="inline font-semibold text-soft">{x.term}: </dt><dd className="inline">{x.meaning}</dd></div>)}</dl>
              )}
              {t.use && <p className="mt-2 border-t border-line pt-2 text-xs"><b>How to use it:</b> {t.use}</p>}
            </article>
          ))}
        </div>
      </Card>
    </div>
  );
}

const EFFECT: Record<Effect, { label: string; badge: string; border: string }> = {
  bullish: { label: "▲ Supports buying", badge: "bg-up/15 text-up", border: "border-up/40" },
  bearish: { label: "▼ Against buying", badge: "bg-down/15 text-down", border: "border-down/40" },
  caution: { label: "! Caution", badge: "bg-gold/15 text-gold", border: "border-gold/40" },
  neutral: { label: "• Neutral", badge: "bg-white/10 text-muted", border: "border-line" },
};

// ------------------------------------------------------------------ chart
function ResearchChart({ s }: { s: SetupView }) {
  const [data, setData] = useState<{ sym: string; bars: Bar[] } | null>(null);
  const [err, setErr] = useState<{ sym: string; msg: string } | null>(null);
  const [range, setRange] = useState<keyof typeof RANGES>("6M");
  const [bands, setBands] = useState(true);
  useEffect(() => {
    let live = true;
    fetch(`/api/charts/bars?symbol=${encodeURIComponent(`NSE:${s.symbol}`)}&tf=1D`)
      .then(async (r) => {
        const j = await r.json().catch(() => ({}));
        if (!live) return;
        if (!r.ok) setErr({ sym: s.symbol, msg: j.error ?? "Chart data unavailable." });
        else setData({ sym: s.symbol, bars: j.bars ?? [] });
      })
      .catch(() => live && setErr({ sym: s.symbol, msg: "Network error loading the chart." }));
    return () => { live = false; };
  }, [s.symbol]);
  // Draw the history up to the analysis date, so an archived analysis isn't shown on today's prices.
  const cutoff = s.asOf ? Date.parse(`${s.asOf.slice(0, 10)}T23:59:59Z`) / 1000 : null;
  const bars = data?.sym === s.symbol ? (cutoff ? data.bars.filter((b) => b.t <= cutoff) : data.bars) : null;
  const full = `/charts?symbol=${encodeURIComponent(`NSE:${s.symbol}`)}`;
  return (
    <Card title={`${s.symbol} price chart${s.asOf ? ` (as of ${s.asOf.slice(0, 10)})` : ""}`} right={
      <div className="flex flex-wrap items-center gap-1 text-xs">
        {(Object.keys(RANGES) as (keyof typeof RANGES)[]).map((k) => (
          <button key={k} onClick={() => setRange(k)} className={`rounded-md border px-2 py-0.5 ${range === k ? "border-accent text-accent" : "border-line"}`}>{k}</button>
        ))}
        <label className="ml-1 flex items-center gap-1"><input type="checkbox" checked={bands} onChange={(e) => setBands(e.target.checked)} />Bollinger</label>
        <a href={full} target="_blank" rel="noopener" className="ml-1 rounded-md border border-line px-2 py-0.5 hover:border-accent">Open full chart ↗</a>
      </div>
    }>
      {err?.sym === s.symbol ? <p className="text-sm text-muted">{err.msg} <a className="text-accent underline" href={full} target="_blank" rel="noopener">Open the chart page</a></p>
        : !bars ? <p className="text-sm text-muted">Loading chart…</p>
        : bars.length < 30 ? <p className="text-sm text-muted">Not enough price history to draw a chart.</p>
        : <ChartSvg bars={bars} s={s} n={RANGES[range]} bands={bands} />}
    </Card>
  );
}

function ChartSvg({ bars, s, n, bands }: { bars: Bar[]; s: SetupView; n: number; bands: boolean }) {
  const W = 900, H = 360, VH = 70, PL = 6, PR = 96, PT = 10;
  const closes = bars.map((b) => b.c);
  const e20 = ema(closes, 20), e50 = ema(closes, 50), e200 = ema(closes, 200), bb = boll(closes);
  const from = Math.max(0, bars.length - n);
  const view = bars.slice(from);
  const levels: { v: number; label: string; cls: string; dash?: string }[] = [];
  if (s.stop) levels.push({ v: s.stop, label: `Stop ${fmt(s.stop)}`, cls: "stroke-down fill-down" });
  (s.targets ?? []).slice(0, 2).forEach((t, i) => levels.push({ v: t.price, label: `T${i + 1} ${fmt(t.price)}`, cls: "stroke-up fill-up" }));
  const vals = [...view.flatMap((b) => [b.h, b.l]), ...levels.map((l) => l.v), ...(s.entry ? [s.entry.low, s.entry.high] : [])];
  if (bands) for (let i = from; i < bars.length; i++) if (bb[i]) vals.push(bb[i]!.up, bb[i]!.lo);
  const lo = Math.min(...vals) * 0.99, hi = Math.max(...vals) * 1.01;
  const plotH = H - VH - PT - 18;
  const x = (i: number) => PL + ((i + 0.5) / view.length) * (W - PL - PR);
  const y = (v: number) => PT + (1 - (v - lo) / (hi - lo)) * plotH;
  const cw = Math.max(1, ((W - PL - PR) / view.length) * 0.6);
  const maxV = Math.max(...view.map((b) => b.v), 1);
  const line = (arr: (number | null)[]) => arr.slice(from).reduce<string>((p, v, i) => (v === null ? p : `${p}${p ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`), "");
  const band = (k: "up" | "lo") => bb.slice(from).reduce<string>((p, v, i) => (!v ? p : `${p}${p ? "L" : "M"}${x(i).toFixed(1)},${y(v[k]).toFixed(1)}`), "");
  const months = view.map((b, i) => ({ i, d: new Date(b.t * 1000) })).filter((m, j, a) => j > 0 && m.d.getUTCMonth() !== a[j - 1].d.getUTCMonth());
  const last = view[view.length - 1];
  return (
    <figure>
      <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full" role="img" aria-label={`${s.symbol} daily candlestick chart with 20/50/200-day EMAs${bands ? ", Bollinger bands" : ""} and plan levels`}>
        {months.map((m) => (
          <g key={m.i}><line x1={x(m.i)} x2={x(m.i)} y1={PT} y2={H - 14} className="stroke-line" strokeWidth={0.5} />
            <text x={x(m.i) + 2} y={H - 3} className="fill-muted text-[10px]">{m.d.toLocaleString("en-IN", { month: "short", timeZone: "UTC" })}</text></g>
        ))}
        {s.entry && <rect x={PL} width={W - PL - PR} y={y(s.entry.high)} height={Math.max(2, y(s.entry.low) - y(s.entry.high))} className="fill-accent/15" />}
        {bands && <><path d={band("up")} fill="none" className="stroke-muted" strokeDasharray="3 3" strokeWidth={1} /><path d={band("lo")} fill="none" className="stroke-muted" strokeDasharray="3 3" strokeWidth={1} /></>}
        {view.map((b, i) => {
          const up = b.c >= b.o;
          return (
            <g key={b.t} className={up ? "stroke-up fill-up" : "stroke-down fill-down"}>
              <line x1={x(i)} x2={x(i)} y1={y(b.h)} y2={y(b.l)} strokeWidth={1} />
              <rect x={x(i) - cw / 2} width={cw} y={y(Math.max(b.o, b.c))} height={Math.max(1, Math.abs(y(b.o) - y(b.c)))} />
              <rect x={x(i) - cw / 2} width={cw} y={H - 14 - (b.v / maxV) * VH} height={(b.v / maxV) * VH} opacity={0.35} strokeWidth={0} />
            </g>
          );
        })}
        <path d={line(e20)} fill="none" strokeWidth={1.5} className="stroke-soft" />
        <path d={line(e50)} fill="none" strokeWidth={1.5} className="stroke-gold" />
        <path d={line(e200)} fill="none" strokeWidth={1.5} className="stroke-accent" />
        {levels.map((l) => (
          <g key={l.label} className={l.cls}>
            <line x1={PL} x2={W - PR} y1={y(l.v)} y2={y(l.v)} strokeDasharray="6 3" strokeWidth={1} />
            <text x={W - PR + 4} y={y(l.v) + 3} className="text-[10px] font-mono" stroke="none">{l.label}</text>
          </g>
        ))}
        <text x={W - PR + 4} y={y(last.c) + 3} className="fill-soft text-[10px] font-mono">₹{fmt(last.c)}</text>
      </svg>
      <figcaption className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">
        <span><span className="mr-1 inline-block h-0.5 w-4 bg-soft align-middle" />EMA 20</span>
        <span><span className="mr-1 inline-block h-0.5 w-4 bg-gold align-middle" />EMA 50</span>
        <span><span className="mr-1 inline-block h-0.5 w-4 bg-accent align-middle" />EMA 200</span>
        {bands && <span>– – Bollinger bands (20, 2σ)</span>}
        {s.entry && <span><span className="mr-1 inline-block h-2 w-4 bg-accent/25 align-middle" />Entry zone</span>}
        <span>Bars at the bottom: volume</span>
      </figcaption>
    </figure>
  );
}
const fmt = (v: number) => v.toLocaleString("en-IN", { maximumFractionDigits: 2 });
