"use client";

import { useMemo, useState } from "react";
import type { DepthSnapshot, QuoteEvent } from "@/lib/xchart-pro/contracts/market-data";
import { analyzeOrderBook, TOUCH_LABEL, type TouchKind } from "@/lib/xchart-pro/liquidity/orderbook";
import { DEFAULT_HORIZONS, liquidityEventStudy } from "@/lib/xchart-pro/liquidity/liquidity-backtest";
import { BookConsensusView } from "./micro-consensus";

/**
 * Order-book analysis (B.41) of recorded depth snapshots: how the best bid and ask changed between snapshots compared
 * with trading seen in the same interval, large levels withdrawn before price reached them, and touch refill
 * episodes consistent with hidden or replenished size. Read-only; computed in this browser.
 */
const istClock = (t: number) => new Date((t + 19_800) * 1000).toISOString().slice(11, 19);
const fmtQ = (v: number) => Math.round(v).toLocaleString("en-IN");
const KINDS: TouchKind[] = ["added", "improved", "reduced-with-trading", "reduced-without-trading", "reduced", "cleared-with-trading", "cleared-without-trading", "cleared"];

export function OrderBookView({ snaps, quotes, label }: { snaps: DepthSnapshot[]; quotes: QuoteEvent[]; label: string }) {
  const [largeK, setLargeK] = useState(3);
  const a = useMemo(() => (snaps.length ? analyzeOrderBook(snaps, quotes, { largeK }) : null), [snaps, quotes, largeK]);
  if (!a) return <p className="rounded-lg border border-dashed border-line p-3 text-xs text-muted">{label}. No depth snapshots yet.</p>;

  const imb = a.series.map((s) => s.imbalance).filter((v): v is number => v !== null);
  const meanImb = imb.length ? imb.reduce((x, y) => x + y, 0) / imb.length : null;
  const spreads = a.series.map((s) => s.spread).filter((v): v is number => v !== null).sort((x, y) => x - y);
  const medSpread = spreads.length ? spreads[spreads.length >> 1] : null;
  const total = KINDS.reduce((s, k) => s + a.touchCounts[k], 0) || 1;
  const sel = "h-7 rounded-md border border-line bg-panel-2 px-1.5 text-xs";

  // Imbalance sparkline (SVG, theme colours via currentColor).
  const W = 600, H = 60;
  const pts = a.series.length > 1 ? a.series.map((s, i) => `${((i / (a.series.length - 1)) * W).toFixed(1)},${s.imbalance === null ? H / 2 : (H / 2 - (s.imbalance * H) / 2).toFixed(1)}`).join(" ") : "";

  return (
    <div className="space-y-3 text-xs">
      <p data-testid="orderbook-summary" className="text-soft">
        {label} · {a.snapshots.toLocaleString("en-IN")} snapshots · {a.tradeBasis === "quote-snapshots" ? `trading from ${a.quotesUsed.toLocaleString("en-IN")} quote snapshots` : "no trading data in this source"}
        {a.gaps ? ` · ${a.gaps} gaps over ${a.options.maxGapS} s (nothing is compared across a gap)` : ""}
        {a.rejected.length ? ` · ${a.rejected.length} snapshots rejected` : ""}
      </p>

      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <Stat label="Median spread" value={medSpread === null ? "—" : medSpread.toFixed(2)} />
        <Stat label="Mean imbalance" value={meanImb === null ? "—" : `${meanImb >= 0 ? "+" : ""}${(meanImb * 100).toFixed(0)}%`} tone={meanImb === null ? undefined : meanImb > 0 ? "up" : meanImb < 0 ? "down" : undefined} />
        <Stat label="Large levels withdrawn" value={String(a.withdrawn.length)} />
        <Stat label="Refill episodes" value={a.tradeBasis === "none" ? "needs trades" : String(a.refills.length)} />
      </div>

      {pts && (
        <figure className="rounded-lg border border-line p-2">
          <figcaption className="mb-1 text-[11px] text-muted">Imbalance of displayed size over time (top: bids heavier, bottom: asks heavier)</figcaption>
          <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="h-14 w-full" role="img" aria-label={`Imbalance over ${a.snapshots} snapshots`}>
            <line x1="0" x2={W} y1={H / 2} y2={H / 2} className="text-line" stroke="currentColor" strokeWidth="1" vectorEffect="non-scaling-stroke" />
            <polyline points={pts} fill="none" className="text-accent" stroke="currentColor" strokeWidth="1.25" vectorEffect="non-scaling-stroke" />
          </svg>
        </figure>
      )}

      <section aria-labelledby="ob-touch">
        <h3 id="ob-touch" className="mb-1 font-semibold">What happened at the best bid and ask between snapshots</h3>
        <div className="overflow-hidden rounded-lg border border-line">
          <table className="w-full text-xs" aria-label="Touch changes">
            <thead className="bg-panel-2 text-[11px] text-muted"><tr><th className="px-2 py-1 text-left font-medium">Change</th><th className="px-2 py-1 text-right font-medium">Bid</th><th className="px-2 py-1 text-right font-medium">Ask</th><th className="px-2 py-1 text-right font-medium">Share</th></tr></thead>
            <tbody>
              {KINDS.filter((k) => a.touchCounts[k] > 0).map((k) => {
                const b = a.touch.filter((e) => e.kind === k && e.side === "bid").length;
                return (
                  <tr key={k} className="border-t border-line">
                    <td className="px-2 py-1">{TOUCH_LABEL[k]}</td>
                    <td className="px-2 py-1 text-right font-mono">{b}</td>
                    <td className="px-2 py-1 text-right font-mono">{a.touchCounts[k] - b}</td>
                    <td className="px-2 py-1 text-right font-mono text-muted">{((100 * a.touchCounts[k]) / total).toFixed(0)}%</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      <section aria-labelledby="ob-withdrawn">
        <div className="mb-1 flex flex-wrap items-center gap-2">
          <h3 id="ob-withdrawn" className="font-semibold">Large levels withdrawn before price reached them</h3>
          <label className="ml-auto inline-flex items-center gap-1 text-muted">Large means
            <select aria-label="Large level threshold" className={sel} value={largeK} onChange={(e) => setLargeK(Number(e.target.value))}>
              {[2, 3, 5, 10].map((v) => <option key={v} value={v}>{v}× median size</option>)}
            </select>
          </label>
        </div>
        {a.withdrawn.length ? (
          <List rows={a.withdrawn.slice(-12).reverse().map((w) => `${istClock(w.removedAt)} · ${w.side === "bid" ? "bid" : "ask"} ${w.price.toFixed(2)} · peak ${fmtQ(w.peakQty)} (${(w.peakQty / w.medianAtStart).toFixed(1)}× median) → ${w.remaining ? fmtQ(w.remaining) : "gone"} · shown ${Math.round(w.lifetimeS)} s · ${w.distance.toFixed(2)} from the best`)} label="Withdrawn levels" />
        ) : <p className="text-muted">None in this data.</p>}
      </section>

      <section aria-labelledby="ob-refill">
        <h3 id="ob-refill" className="mb-1 font-semibold">Refill episodes at the best price</h3>
        {a.tradeBasis === "none" ? (
          <p className="text-muted">Needs traded volume from the same source: a recording with quote snapshots. Depth alone cannot show whether size that came back was traded through.</p>
        ) : a.refills.length ? (
          <List rows={a.refills.slice(-12).reverse().map((e) => `${istClock(e.knownAt)} · ${e.side} ${e.price.toFixed(2)} · came back ${e.refills}× · ${fmtQ(e.tradedAtPrice)} traded vs ${fmtQ(e.maxDisplayed)} most shown (${e.ratio.toFixed(1)}×)${e.ongoing ? " · still at the best" : ""}`)} label="Refill episodes" />
        ) : <p className="text-muted">None met the rule (size came back at least {a.options.minRefills}× and at least {a.options.refillRatio}× the most ever shown traded there).</p>}
      </section>

      <EventOutcomes snaps={snaps} quotes={quotes} largeK={largeK} />

      <BookConsensusView snaps={snaps} quotes={quotes} />

      <p className="text-[11px] leading-relaxed text-muted">
        Snapshots show the net change in displayed size; fills, cancellations, changes and new orders in between cannot be told apart, and there are no order ids, so queue position and true iceberg orders cannot be identified.
        &quot;Trade seen&quot; means a last traded price at that level appeared in a quote snapshot during the interval. A refill episode is consistent with hidden or replenished size and equally with new orders joining; it is reported when its rule was first met.
        A withdrawn level&apos;s intent is not observable — this is not evidence of spoofing. Sizes are resting orders, not traded volume.
      </p>
    </div>
  );
}

const bps = (v: number | null) => (v === null ? "—" : `${v > 0 ? "+" : ""}${v.toFixed(2)}`);

/** B.48: what the mid did after each kind of event in this recording, against every snapshot. */
function EventOutcomes({ snaps, quotes, largeK }: { snaps: DepthSnapshot[]; quotes: QuoteEvent[]; largeK: number }) {
  const [h, setH] = useState(DEFAULT_HORIZONS[1]);
  const st = useMemo(() => liquidityEventStudy(snaps, quotes, { largeK, horizonsS: DEFAULT_HORIZONS }), [snaps, quotes, largeK]);
  const sel = "h-7 rounded-md border border-line bg-panel-2 px-1.5 text-xs";
  const rows = st.groups.map((g) => ({ g, x: g.horizons.find((y) => y.horizonS === h)! })).filter((r) => r.x);
  return (
    <section aria-labelledby="ob-outcomes" data-testid="liquidity-outcomes">
      <div className="mb-1 flex flex-wrap items-center gap-2">
        <h3 id="ob-outcomes" className="font-semibold">What the mid did after each event</h3>
        <label className="ml-auto inline-flex items-center gap-1 text-muted">After
          <select aria-label="Event horizon" className={sel} value={h} onChange={(e) => setH(Number(e.target.value))}>{DEFAULT_HORIZONS.map((v) => <option key={v} value={v}>{v} s</option>)}</select>
        </label>
      </div>
      <p className="mb-1 text-[11px] text-muted">Median spread {st.medianSpreadBps === null ? "—" : `${st.medianSpreadBps.toFixed(2)} bps`} · {st.segments} unbroken segment{st.segments === 1 ? "" : "s"} · changes in basis points of the mid. &quot;Crossed&quot; buys at the ask and sells at the later bid (long), or the reverse (short).</p>
      <div className="overflow-x-auto rounded-lg border border-line">
        <table className="w-full min-w-[640px] text-xs tabular-nums" aria-label="Liquidity event outcomes">
          <thead className="bg-panel-2 text-[11px] text-muted"><tr>
            <th className="px-2 py-1 text-left font-medium">Event</th><th className="px-2 py-1 text-right font-medium">n</th><th className="px-2 py-1 text-right font-medium">Mean</th>
            <th className="px-2 py-1 text-right font-medium">vs all</th><th className="px-2 py-1 text-right font-medium">Up (95% interval)</th><th className="px-2 py-1 text-right font-medium">Crossed long</th><th className="px-2 py-1 text-right font-medium">Crossed short</th>
          </tr></thead>
          <tbody>
            {rows.map(({ g, x }) => (
              <tr key={g.id} className={`border-t border-line ${x.few ? "text-muted" : ""} ${g.family === "baseline" ? "font-medium" : ""}`}>
                <td className="px-2 py-1">{g.label}{x.few ? " · few" : ""}</td>
                <td className="px-2 py-1 text-right font-mono">{x.n}</td>
                <td className="px-2 py-1 text-right font-mono">{bps(x.meanBps)}</td>
                <td className="px-2 py-1 text-right font-mono">{g.family === "baseline" ? "—" : bps(x.excessBps)}</td>
                <td className="px-2 py-1 text-right font-mono">{x.upPct === null ? "—" : `${x.upPct.toFixed(0)}%${x.upCi ? ` (${x.upCi[0].toFixed(0)}–${x.upCi[1].toFixed(0)})` : ""}`}</td>
                <td className="px-2 py-1 text-right font-mono">{bps(x.longCrossedBps)}</td>
                <td className="px-2 py-1 text-right font-mono">{bps(x.shortCrossedBps)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <details className="mt-1 text-[11px] text-muted"><summary className="cursor-pointer text-soft">How this is measured</summary><ul className="mt-1 list-disc space-y-0.5 pl-5">{st.notes.map((n) => <li key={n}>{n}</li>)}</ul></details>
    </section>
  );
}

function List({ rows, label }: { rows: string[]; label: string }) {
  return <ul aria-label={label} className="divide-y divide-line overflow-hidden rounded-lg border border-line font-mono text-[11px]">{rows.map((r, i) => <li key={i} className="px-2 py-1">{r}</li>)}</ul>;
}

function Stat({ label, value, tone }: { label: string; value: string; tone?: "up" | "down" }) {
  return (
    <div className="rounded-lg border border-line bg-panel-2 px-2.5 py-1.5">
      <div className="text-[10px] uppercase tracking-wide text-muted">{label}</div>
      <div className={`font-mono text-sm ${tone === "up" ? "text-up" : tone === "down" ? "text-down" : ""}`}>{value}</div>
    </div>
  );
}
