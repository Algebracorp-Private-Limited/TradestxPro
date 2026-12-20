"use client";

// MKT-06 Market Heatmap: sector or stock tiles, coloured and sized by the chosen metrics, with drill-down.
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { intensity, type ColourScale } from "@/lib/market/heat-scale";
import { squarify } from "@/lib/market/treemap";
import { MARKET_ACCENT, SourceNote, crore, n0, pct } from "./equity-bits";

type Metric = { id: string; label: string; unit: string; explain: string; scale: ColourScale; aggregate: "mean" | "sum"; unavailable: string | null };
type SizeM = { id: string; label: string; explain: string; unavailable: string | null };
type Group = { id: string; label: string; unavailable: string | null };
type Stock = { symbol: string; name: string; sector: string | null; value: number | null; size: number | null; changePct: number | null; fno: boolean };
type Sector = { sector: string; value: number | null; size: number; members: number; valued: number };
type Data = {
  indices: string[]; colours: Metric[]; sizes: SizeM[]; groups: Group[];
  asOf: string | null; previousSession: string | null; availability: { stats: boolean; futures: boolean };
  colour: Metric; size: SizeM; group: string; sector: string | null; unavailable: string | null;
  benchmark: { name: string; ret20: number | null } | null; sectors: Sector[]; stocks: Stock[];
  coverage: { members: number; sized: number; valued: number; unclassified: number; shown: number };
};
type Tile = { key: string; label: string; sub: string; value: number | null; size: number; aria: string; sector?: string; symbol?: string };

function fmt(v: number | null, m: Metric): string {
  if (v === null || !Number.isFinite(v)) return "n/a";
  if (m.id === "turnover") return crore(v);
  if (m.id === "rel_vol") return `${v.toFixed(2)}×`;
  if (m.id === "rel_strength") return `${v > 0 ? "+" : ""}${v.toFixed(2)} pp`;
  return pct(v);
}

/** Tile background for a signed intensity (diverging, ratio) or an unsigned one (sequential). */
function shade(t: number | null, sequential: boolean): string {
  if (t === null) return "repeating-linear-gradient(45deg, rgba(127,127,127,.18) 0 6px, rgba(127,127,127,.08) 6px 12px)";
  if (sequential) return `color-mix(in srgb, ${MARKET_ACCENT} ${Math.round(15 + t * 75)}%, transparent)`;
  const c = t >= 0 ? "var(--color-up)" : "var(--color-down)";
  return `color-mix(in srgb, ${c} ${Math.round(12 + Math.abs(t) * 78)}%, transparent)`;
}

function useWidth<T extends HTMLElement>() {
  const ref = useRef<T | null>(null);
  const [w, setW] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setW(el.clientWidth));
    ro.observe(el);
    setW(el.clientWidth);
    return () => ro.disconnect();
  }, []);
  return [ref, w] as const;
}

export function MarketHeatmap() {
  const [index, setIndex] = useState("");
  const [fno, setFno] = useState("");
  const [colour, setColour] = useState("change_pct");
  const [size, setSize] = useState("");
  const [group, setGroup] = useState("sector");
  const [sector, setSector] = useState<string | null>(null);
  const [d, setD] = useState<Data | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const seq = useRef(0);
  const [box, width] = useWidth<HTMLDivElement>();

  const load = useCallback(async () => {
    const my = ++seq.current;
    setBusy(true);
    try {
      const res = await fetch("/api/markets/heatmap", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ filters: { index: index || undefined, fno: fno || undefined }, colour, size: size || undefined, group, sector: sector ?? undefined }),
      });
      const j = await res.json();
      if (my !== seq.current) return;
      if (!res.ok) throw new Error(j.error);
      setD(j);
      setErr(null);
    } catch (e) {
      if (my === seq.current) setErr((e as Error).message || "Could not load the heatmap.");
    } finally {
      if (my === seq.current) setBusy(false);
    }
  }, [index, fno, colour, size, group, sector]);

  useEffect(() => {
    Promise.resolve().then(load);
  }, [load]);

  const m = d?.colour;
  const tiles: Tile[] = !d || !m ? [] : d.group === "sector"
    ? d.sectors.map((s) => ({
        key: s.sector, label: s.sector, sub: `${fmt(s.value, m)} · ${s.members} stocks`, value: s.value, size: s.size, sector: s.sector,
        aria: `${s.sector}: ${m.label} ${fmt(s.value, m)}, ${s.members} stocks. Open its stocks.`,
      }))
    : d.stocks.map((s) => ({
        key: s.symbol, label: s.symbol, sub: fmt(s.value, m), value: s.value, size: s.size ?? 0, symbol: s.symbol,
        aria: `${s.symbol}, ${s.name}: ${m.label} ${fmt(s.value, m)}. Open the chart.`,
      }));
  const seqMax = m?.scale.kind === "sequential" ? Math.max(0, ...tiles.map((t) => t.value ?? 0)) : 0;
  const height = width ? Math.max(360, Math.min(640, Math.round(width * (width < 640 ? 1.25 : 0.56)))) : 0;
  const laid = width ? squarify(tiles.map((t) => ({ size: t.size, item: t })), width, height) : [];
  const sel = "rounded-lg border border-line bg-panel px-2 py-1.5 text-sm";

  return (
    <section className="space-y-3" aria-label="Market heatmap" aria-busy={busy}>
      <div className="flex flex-wrap items-end gap-2">
        <label className="grid gap-0.5 text-[11px] text-muted">Universe
          <select aria-label="Universe" value={index} onChange={(e) => { setIndex(e.target.value); setSector(null); }} className={sel}>
            <option value="">All NSE equities</option>
            {(d?.indices ?? []).map((k) => <option key={k} value={k}>{k}</option>)}
          </select>
        </label>
        <label className="grid gap-0.5 text-[11px] text-muted">Tiles
          <select aria-label="Tiles" value={sector ? "stock" : group} onChange={(e) => { setGroup(e.target.value); setSector(null); }} className={sel}>
            {(d?.groups ?? [{ id: "sector", label: "Sectors", unavailable: null }]).map((g) => <option key={g.id} value={g.id} disabled={Boolean(g.unavailable)} title={g.unavailable ?? undefined}>{g.label}{g.unavailable ? " (not available)" : ""}</option>)}
          </select>
        </label>
        <label className="grid gap-0.5 text-[11px] text-muted">Colour
          <select aria-label="Colour" value={colour} onChange={(e) => setColour(e.target.value)} className={sel}>
            {(d?.colours ?? []).map((c) => <option key={c.id} value={c.id} disabled={Boolean(c.unavailable)} title={c.unavailable ?? undefined}>{c.label}{c.unavailable ? " (not available)" : ""}</option>)}
          </select>
        </label>
        <label className="grid gap-0.5 text-[11px] text-muted">Size
          <select aria-label="Size" value={size || d?.size.id || ""} onChange={(e) => setSize(e.target.value)} className={sel}>
            {(d?.sizes ?? []).map((s) => <option key={s.id} value={s.id} disabled={Boolean(s.unavailable)} title={s.unavailable ?? undefined}>{s.label}{s.unavailable ? " (not available)" : ""}</option>)}
          </select>
        </label>
        <label className="grid gap-0.5 text-[11px] text-muted">Segment
          <select aria-label="Segment" value={fno} onChange={(e) => setFno(e.target.value)} className={sel}>
            <option value="">All stocks</option><option value="fno">F&amp;O stocks</option><option value="non_fno">Non-F&amp;O stocks</option>
          </select>
        </label>
        {busy ? <span className="pb-2 text-xs text-muted">Loading…</span> : null}
      </div>

      <nav aria-label="Heatmap level" className="flex flex-wrap items-center gap-1 text-sm">
        <button type="button" onClick={() => setSector(null)} className={sector ? "text-soft underline-offset-2 hover:underline" : "font-medium"}>{index || "Market"}</button>
        {sector ? <><span className="text-muted">›</span><span className="font-medium" data-testid="heatmap-sector">{sector}</span></> : null}
      </nav>

      {err ? <p role="alert" className="rounded-lg border border-down/40 bg-down/10 px-3 py-2 text-sm text-down">{err}</p> : null}
      {d?.unavailable ? <p className="rounded-lg border border-line bg-panel/60 px-3 py-2 text-sm text-muted" data-testid="heatmap-unavailable">{d.unavailable}</p> : null}

      <div ref={box} className="relative w-full overflow-hidden rounded-xl border border-line" style={{ height: height || 360 }} data-testid="heatmap">
        {laid.map(({ x, y, w, h, item: t }) => {
          const big = w > 64 && h > 34;
          const style = { left: x, top: y, width: w, height: h, background: shade(intensity(t.value, m!.scale, seqMax), m!.scale.kind === "sequential") };
          const body = big ? (
            <span className="pointer-events-none block p-1.5 leading-tight">
              <span className="block truncate text-xs font-medium">{t.label}</span>
              <span className="block truncate font-mono text-[11px] opacity-80">{t.sub}</span>
            </span>
          ) : null;
          const cls = "absolute border border-black/25 text-left outline-offset-[-2px] hover:brightness-110 focus-visible:outline-2";
          return t.symbol ? (
            <Link key={t.key} href={`/charts?symbol=NSE:${encodeURIComponent(t.symbol)}`} aria-label={t.aria} title={t.aria} className={cls} style={style}>{body}</Link>
          ) : (
            <button key={t.key} type="button" aria-label={t.aria} title={t.aria} className={cls} style={style} onClick={() => setSector(t.sector!)}>{body}</button>
          );
        })}
        {d && !d.unavailable && !laid.length && !busy ? <p className="p-4 text-sm text-muted">No stocks to show for this selection.</p> : null}
      </div>

      {m ? (
        <div className="flex flex-wrap items-center gap-3 text-[11px] text-muted" data-testid="heatmap-legend">
          {m.scale.kind === "sequential" ? (
            <span className="flex items-center gap-1">low <span className="inline-block h-2 w-24 rounded" style={{ background: `linear-gradient(90deg, ${shade(0, true)}, ${shade(1, true)})` }} /> high (log scale)</span>
          ) : (
            <span className="flex items-center gap-1">
              {m.scale.kind === "ratio" ? `≤${(1 / m.scale.range).toFixed(2)}×` : `≤ −${m.scale.range}${m.unit === "pp" ? " pp" : m.unit}`}
              <span className="inline-block h-2 w-28 rounded" style={{ background: `linear-gradient(90deg, ${shade(-1, false)}, ${shade(0, false)}, ${shade(1, false)})` }} />
              {m.scale.kind === "ratio" ? `≥${m.scale.range}×` : `≥ +${m.scale.range}${m.unit === "pp" ? " pp" : m.unit}`}
            </span>
          )}
          <span className="flex items-center gap-1"><span className="inline-block h-2 w-4 rounded" style={{ background: shade(null, false) }} /> no value</span>
        </div>
      ) : null}

      {d && m ? (
        <div className="space-y-1 rounded-xl border border-line bg-panel/40 p-3 text-xs text-muted" data-testid="heatmap-explain">
          <p><b className="text-soft">Colour — {m.label}.</b> {m.explain}{d.benchmark ? ` Benchmark: ${d.benchmark.name}, 20-session return ${d.benchmark.ret20 === null ? "not available" : pct(d.benchmark.ret20)}.` : ""}</p>
          <p><b className="text-soft">Size — {d.size.label}.</b> {d.size.explain}</p>
          {d.group === "sector" ? (
            <p><b className="text-soft">Sector tiles.</b> Area is the sum of members&apos; sizes; colour is {m.aggregate === "sum" ? "the members' total" : d.size.id === "equal" ? "the simple mean of members' values" : `the mean of members' values weighted by ${d.size.label.toLowerCase()}`}. Select a sector to see its stocks.</p>
          ) : (
            <p><b className="text-soft">Stock tiles.</b> Select a stock to open its chart.{d.coverage.shown < d.coverage.sized ? ` Showing the ${n0(d.coverage.shown)} largest of ${n0(d.coverage.sized)} by ${d.size.id === "equal" ? "market cap" : d.size.label.toLowerCase()}.` : ""}</p>
          )}
          <p data-testid="heatmap-coverage">
            Coverage: {n0(d.coverage.members)} stocks in scope (ETFs excluded), {n0(d.coverage.sized)} with a size, {n0(d.coverage.valued)} with a colour value.
            {d.group === "sector" ? ` ${n0(d.coverage.unclassified)} without an NSE sector are not in the sector tiles.` : ""}
          </p>
        </div>
      ) : null}

      {d && m && tiles.length ? (
        <details className="rounded-xl border border-line">
          <summary className="cursor-pointer px-3 py-2 text-sm">Show as a table</summary>
          <div className="max-h-96 overflow-auto">
            <table className="w-full text-sm">
              <thead className="text-xs text-muted"><tr className="border-b border-line"><th scope="col" className="px-3 py-1.5 text-left font-normal">{d.group === "sector" ? "Sector" : "Stock"}</th><th scope="col" className="px-3 py-1.5 text-right font-normal">{m.label}</th><th scope="col" className="px-3 py-1.5 text-right font-normal">{d.size.label}</th></tr></thead>
              <tbody>
                {[...tiles].sort((a, b) => b.size - a.size).map((t) => (
                  <tr key={t.key} className="border-b border-line/60">
                    <th scope="row" className="px-3 py-1 text-left font-normal">{t.label}</th>
                    <td className="px-3 py-1 text-right font-mono">{fmt(t.value, m)}</td>
                    <td className="px-3 py-1 text-right font-mono">{d.size.id === "equal" ? n0(t.size) : crore(t.size)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      ) : null}

      {d ? <SourceNote meta={{ asOf: d.asOf, previousSession: d.previousSession, availability: d.availability, sectorCoverage: { classified: d.coverage.members - d.coverage.unclassified, universe: d.coverage.members } }} /> : null}
    </section>
  );
}
