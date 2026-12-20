"use client";

// Owner-only chart reference: searchable list of every chart function with its illustration and working status.
import { useMemo, useState } from "react";
import type { Entry, Illustration, Section, Works } from "@/lib/xchart-pro/reference/chart-reference";

const BADGE: Record<Works, string> = {
  yes: "border-up/40 bg-up/10 text-up",
  partial: "border-accent/60 bg-accent/10 text-accent",
  no: "border-down/40 bg-down/10 text-down",
};
const WORD: Record<Works, string> = { yes: "Working: yes", partial: "Partly / conditional", no: "Working: no" };

function scale(values: number[], lo: number, hi: number, h: number, pad = 4) {
  const span = hi - lo || 1;
  return (v: number) => pad + (h - 2 * pad) * (1 - (v - lo) / span);
}
const extent = (xs: number[]) => {
  const f = xs.filter(Number.isFinite);
  return f.length ? [Math.min(...f), Math.max(...f)] : [0, 1];
};
function path(values: number[], x: (i: number) => number, y: (v: number) => number) {
  let d = "", pen = false;
  values.forEach((v, i) => {
    if (!Number.isFinite(v)) { pen = false; return; }
    d += `${pen ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`;
    pen = true;
  });
  return d;
}

function SeriesArt({ a }: { a: Extract<Illustration, { kind: "series" }> }) {
  const W = 280, n = a.price.length, x = (i: number) => (i / Math.max(1, n - 1)) * W;
  const overlay = a.pane === "overlay";
  const [plo, phi] = extent(overlay ? [...a.price, ...a.lines.flatMap((l) => l.values)] : a.price);
  const yp = scale(a.price, plo, phi, overlay ? 110 : 64);
  const [lo, hi] = extent([...a.lines.flatMap((l) => l.values), ...(a.levels ?? [])]);
  const yi = overlay ? yp : scale([], lo, hi, 52);
  return (
    <svg viewBox={`0 0 ${W} ${overlay ? 110 : 120}`} className="h-auto w-full" role="img" aria-label="Synthetic illustration">
      <rect width={W} height={overlay ? 110 : 120} className="fill-black/20" />
      <path d={path(a.price, x, yp)} fill="none" stroke="currentColor" strokeOpacity={overlay ? 0.45 : 0.7} strokeWidth={1.2} />
      <g transform={overlay ? undefined : "translate(0,66)"}>
        {!overlay && <line x1={0} x2={W} y1={0} y2={0} className="stroke-line" />}
        {!overlay && a.levels?.map((l) => <line key={l} x1={0} x2={W} y1={yi(l)} y2={yi(l)} stroke="currentColor" strokeOpacity={0.3} strokeDasharray="3 3" />)}
        {a.lines.map((l) => <path key={l.label} d={path(l.values, x, yi)} fill="none" stroke={l.color} strokeWidth={1.4} />)}
      </g>
    </svg>
  );
}

function CandleArt({ a }: { a: Extract<Illustration, { kind: "candles" }> }) {
  const W = 280, H = 120, n = a.bars.length, step = W / n, bw = Math.max(1.5, step * 0.6);
  const [lo, hi] = extent(a.bars.flatMap((b) => [b[1], b[2]]));
  const y = scale([], lo, hi, H);
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full" role="img" aria-label="Detection on a synthetic series">
      <rect width={W} height={H} className="fill-black/20" />
      <rect x={a.from * step} width={(a.to - a.from + 1) * step} y={0} height={H} className="fill-accent/15" />
      {a.bars.map(([o, h, l, c], i) => {
        const cx = i * step + step / 2, up = c >= o;
        return (
          <g key={i} className={up ? "text-up" : "text-down"}>
            <line x1={cx} x2={cx} y1={y(h)} y2={y(l)} stroke="currentColor" strokeWidth={1} />
            <rect x={cx - bw / 2} width={bw} y={y(Math.max(o, c))} height={Math.max(1, Math.abs(y(o) - y(c)))} fill="currentColor" />
          </g>
        );
      })}
      {a.points.length > 1 && <path d={path(a.points.map((p) => p.price), (i) => a.points[i].bar * step + step / 2, y)} fill="none" stroke="#a78bfa" strokeWidth={1.4} />}
      {a.points.map((p, i) => <circle key={i} cx={p.bar * step + step / 2} cy={y(p.price)} r={2.4} fill="#a78bfa"><title>{p.label}</title></circle>)}
    </svg>
  );
}

function Card({ e }: { e: Entry }) {
  return (
    <article className="flex flex-col gap-2 rounded-xl border border-line bg-panel p-3 text-sm">
      <header className="flex items-start justify-between gap-2">
        <div>
          <h3 className="font-medium">{e.name}</h3>
          <p className="font-mono text-[11px] text-muted">{e.group} · {e.id}</p>
        </div>
        <span className={`shrink-0 rounded-full border px-2 py-0.5 text-[11px] font-medium ${BADGE[e.works]}`}>{WORD[e.works]}</span>
      </header>
      {e.illustration && (
        <figure className="overflow-hidden rounded-lg border border-line text-soft">
          {e.illustration.kind === "series" ? <SeriesArt a={e.illustration} /> : <CandleArt a={e.illustration} />}
          <figcaption className="px-2 py-1 text-[10px] text-muted">Synthetic data, not a real symbol{e.illustration.kind === "candles" ? " · shaded = pattern bars" : ""}</figcaption>
        </figure>
      )}
      <dl className="grid gap-1.5 text-[13px]">
        <div><dt className="text-[11px] uppercase tracking-wide text-muted">Purpose</dt><dd>{e.purpose}</dd></div>
        <div><dt className="text-[11px] uppercase tracking-wide text-muted">What it does</dt><dd>{e.does}</dd></div>
        <div><dt className="text-[11px] uppercase tracking-wide text-muted">What it means</dt><dd>{e.means}</dd></div>
        <div><dt className="text-[11px] uppercase tracking-wide text-muted">Working? Why</dt><dd>{e.why}</dd></div>
        <div><dt className="text-[11px] uppercase tracking-wide text-muted">Evidence</dt><dd className="text-muted">{e.evidence}</dd></div>
      </dl>
    </article>
  );
}

export function ChartReferenceView({ sections, summary, notes }: { sections: Section[]; summary: { total: number; yes: number; partial: number; no: number }; notes: Record<string, string> }) {
  const [tab, setTab] = useState(sections[0]?.id ?? "");
  const [q, setQ] = useState("");
  const [only, setOnly] = useState<Works | "all">("all");
  const sec = sections.find((s) => s.id === tab) ?? sections[0];
  const shown = useMemo(() => {
    const k = q.trim().toLowerCase();
    return sec.entries.filter((e) => (only === "all" || e.works === only) && (!k || `${e.name} ${e.id} ${e.group} ${e.purpose}`.toLowerCase().includes(k)));
  }, [sec, q, only]);
  const count = (s: Section, w: Works) => s.entries.filter((e) => e.works === w).length;
  return (
    <>
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Chart reference and status</h1>
        <p className="mt-1 text-sm text-muted">Admin only. Every indicator, pattern, drawing tool, menu and toolbar item on the chart: what it is for, what it does, what it means, and whether it works, with the evidence. Educational, not investment advice.</p>
      </div>
      <section aria-label="Summary" className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {([["Items", summary.total, "border-line"], ["Working", summary.yes, BADGE.yes], ["Partly / conditional", summary.partial, BADGE.partial], ["Not working", summary.no, BADGE.no]] as const).map(([l, v, c]) => (
          <div key={l} className={`rounded-2xl border p-4 ${c}`}><p className="font-mono text-3xl font-semibold">{v}</p><p className="text-xs">{l}</p></div>
        ))}
      </section>
      <ul className="space-y-1 rounded-xl border border-line bg-panel p-3 text-xs text-muted">
        {Object.entries(notes).map(([k, v]) => <li key={k}>{v}</li>)}
      </ul>
      <div role="tablist" aria-label="Sections" className="flex gap-1 overflow-x-auto">
        {sections.map((s) => (
          <button key={s.id} role="tab" aria-selected={s.id === sec.id} onClick={() => setTab(s.id)} className={`shrink-0 rounded-lg border px-3 py-1.5 text-sm ${s.id === sec.id ? "border-accent bg-accent/10" : "border-line hover:bg-white/5"}`}>
            {s.title} <span className="font-mono text-xs text-muted">{s.entries.length} · {count(s, "yes")}/{count(s, "partial")}/{count(s, "no")}</span>
          </button>
        ))}
      </div>
      <p className="text-sm text-muted">{sec.intro}</p>
      <div className="flex flex-wrap items-center gap-2">
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search by name" aria-label="Search" className="h-9 w-full max-w-xs rounded-lg border border-line bg-black/20 px-3 text-sm" />
        {(["all", "yes", "partial", "no"] as const).map((w) => (
          <button key={w} aria-pressed={only === w} onClick={() => setOnly(w)} className={`h-9 rounded-lg border px-3 text-xs ${only === w ? "border-accent bg-accent/10" : "border-line hover:bg-white/5"}`}>{w === "all" ? "All" : WORD[w]}</button>
        ))}
        <span className="text-xs text-muted">{shown.length} shown</span>
      </div>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {shown.map((e) => <Card key={`${e.group}:${e.id}`} e={e} />)}
      </div>
    </>
  );
}
