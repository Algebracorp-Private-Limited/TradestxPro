"use client";

// Panels of an XChart Suite workspace (XA.04): analysis results with their method, signal history, comparison and
// the element checklist. Presentation only; every number comes from lib/xchart-suite/workspaces.ts.
import { FINANCIAL_COLORS } from "@/lib/xchart-pro/tokens";
import { WORKSPACE_ELEMENTS, elementsOf, type AlignmentReport, type AnalysisResult, type SignalHistory, type WorkspaceDef } from "@/lib/xchart-suite/workspaces";
import { displaySymbol } from "@/lib/xchart-suite/context";

export const dateOf = (t: number | null | undefined) => (t ? new Date(t * 1000).toISOString().slice(0, 10) : "—");
const label = (k: string) => k.replace(/([a-z])([A-Z0-9])/g, "$1 $2").replace(/^./, (c) => c.toUpperCase());

export function Section({ title, id, children, right }: { title: string; id: string; children: React.ReactNode; right?: React.ReactNode }) {
  return (
    <section aria-labelledby={id} className="rounded-xl border border-line bg-panel p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id={id} className="text-sm font-semibold">{title}</h2>
        {right}
      </div>
      <div className="mt-3">{children}</div>
    </section>
  );
}

export function AnalysisCard({ a, shown, onToggle, accent }: { a: AnalysisResult; shown: boolean; onToggle: () => void; accent: string }) {
  const ok = a.status === "ok";
  return (
    <article data-testid={`ws-analysis-${a.id}`} className="rounded-lg border border-line p-3" style={{ borderLeft: `3px solid ${ok ? accent : FINANCIAL_COLORS.neutral}` }}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h3 className="text-sm font-medium">{a.name}</h3>
          <p className="text-[11px] text-muted">{ok ? (a.state ? `State: ${a.state.toLowerCase()}` : "Calculated") : "Not available on this data"}{a.calculationVersion ? ` · ${a.calculationVersion}` : ""}</p>
        </div>
        {ok && a.drawings.length > 0 && (
          <label className="flex items-center gap-1.5 text-xs text-soft">
            <input type="checkbox" checked={shown} onChange={onToggle} aria-label={`Show ${a.name} on the chart`} />
            On chart
          </label>
        )}
      </div>
      {ok ? (
        <div className="mt-2 space-y-2">
          {a.rows.map((row, i) => (
            <dl key={i} className="grid grid-cols-2 gap-x-3 gap-y-0.5 text-xs sm:grid-cols-3">
              {row.map((v) => (
                <div key={v.key} className="min-w-0">
                  <dt className="truncate text-muted">{label(v.key)}</dt>
                  <dd className="truncate font-mono text-soft">{v.value}</dd>
                </div>
              ))}
            </dl>
          ))}
        </div>
      ) : (
        <ul className="mt-2 list-disc space-y-0.5 pl-4 text-xs text-muted">{a.reasons.map((r) => <li key={r}>{r}</li>)}</ul>
      )}
      {ok && (
        <details className="mt-2 text-xs">
          <summary className="cursor-pointer text-accent">ⓘ How this is calculated</summary>
          <div className="mt-1.5 space-y-1.5 text-soft">
            {a.methodology && <p className="leading-5">{a.methodology}</p>}
            {a.evidence.length > 0 && (
              <dl className="grid grid-cols-2 gap-x-3 gap-y-0.5">
                {a.evidence.map((e) => <div key={e.label} className="min-w-0"><dt className="truncate text-muted">{e.label}</dt><dd className="font-mono">{e.value}</dd></div>)}
              </dl>
            )}
            {a.invalidation && <p><span className="text-muted">Invalidated when: </span>{a.invalidation}</p>}
            <p className="text-muted">Uses: {a.requires.join(", ")} · completed bars only.</p>
            {a.reasons.length > 0 && <p className="text-muted">{a.reasons.join(" ")}</p>}
          </div>
        </details>
      )}
    </article>
  );
}

export function SignalPanel({ h }: { h: SignalHistory }) {
  const color = (d: string) => (d === "bullish" ? FINANCIAL_COLORS.bullish : d === "bearish" ? FINANCIAL_COLORS.bearish : FINANCIAL_COLORS.neutral);
  return (
    <div className="space-y-3">
      <ul className="flex flex-wrap gap-2 text-xs">
        {h.perRule.map((r) => (
          <li key={r.ruleId} className="rounded-md border border-line px-2 py-1">
            <span className="text-soft">{r.rule}</span> <span className="font-mono text-muted">{r.status === "ok" ? `${r.count} signal${r.count === 1 ? "" : "s"}` : r.reason}</span>
          </li>
        ))}
      </ul>
      {h.events.length ? (
        <div className="max-h-72 overflow-auto">
          <table className="w-full text-left text-xs">
            <thead className="sticky top-0 bg-panel text-muted"><tr><th className="py-1 pr-2 font-medium">Bar</th><th className="py-1 pr-2 font-medium">Rule</th><th className="py-1 pr-2 font-medium">Direction</th><th className="py-1 text-right font-medium">Close</th></tr></thead>
            <tbody>
              {h.events.map((e) => (
                <tr key={`${e.ruleId}-${e.time}`} className="border-t border-line" title={e.meaning}>
                  <td className="py-1 pr-2 font-mono">{dateOf(e.time)}</td>
                  <td className="py-1 pr-2">{e.rule}</td>
                  <td className="py-1 pr-2"><span className="inline-flex items-center gap-1"><span aria-hidden className="h-1.5 w-1.5 rounded-full" style={{ background: color(e.direction) }} />{e.direction}</span></td>
                  <td className="py-1 text-right font-mono">{e.referencePrice.toFixed(2)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="text-xs text-muted">No signals on the completed bars of this chart.</p>
      )}
      <p className="text-[11px] text-muted">Each signal is reported at the close of its bar. A signal is an observation about the indicator, not a trade instruction.</p>
    </div>
  );
}

export function AlignmentPanel({ r }: { r: AlignmentReport }) {
  return (
    <div className="space-y-3 text-xs">
      <div className="overflow-x-auto">
        <table className="w-full min-w-[460px] text-left">
          <thead className="text-muted"><tr><th className="py-1 pr-2 font-medium">Instrument</th><th className="py-1 pr-2 font-medium">Bars</th><th className="py-1 pr-2 font-medium">First</th><th className="py-1 pr-2 font-medium">Last</th><th className="py-1 font-medium">Status</th></tr></thead>
          <tbody>
            {r.series.map((s) => (
              <tr key={s.symbol} className="border-t border-line">
                <td className="py-1 pr-2">{displaySymbol(s.symbol)}</td>
                <td className="py-1 pr-2 font-mono">{s.bars}</td>
                <td className="py-1 pr-2 font-mono">{dateOf(s.first)}</td>
                <td className="py-1 pr-2 font-mono">{dateOf(s.last)}</td>
                <td className="py-1" style={{ color: s.stale ? FINANCIAL_COLORS.warning : undefined }}>{s.bars === 0 ? "No data" : s.stale ? `Stale (${s.behindBars} bar${s.behindBars === 1 ? "" : "s"} behind)` : "Current"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="text-soft">Common bars: <span className="font-mono">{r.common}</span>{r.firstCommon ? ` (${dateOf(r.firstCommon)} to ${dateOf(r.lastCommon)})` : ""}.</p>
      {r.ok ? (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[360px] text-left">
            <thead className="text-muted"><tr><th className="py-1 pr-2 font-medium">Return over common bars</th>{r.returns.map((w) => <th key={w.window} className="py-1 pr-2 text-right font-medium">{w.window} bars</th>)}</tr></thead>
            <tbody>
              {r.series.map((s, i) => (
                <tr key={s.symbol} className="border-t border-line">
                  <td className="py-1 pr-2">{displaySymbol(s.symbol)}</td>
                  {r.returns.map((w) => { const v = w.values[i].pct; return <td key={w.window} className="py-1 pr-2 text-right font-mono" style={{ color: v === null ? undefined : v >= 0 ? FINANCIAL_COLORS.bullish : FINANCIAL_COLORS.bearish }}>{v === null ? "—" : `${v > 0 ? "+" : ""}${v.toFixed(2)}%`}</td>; })}
                </tr>
              ))}
            </tbody>
          </table>
          <p className="mt-1 text-[11px] text-muted">Simple price change between the same two dates for every instrument (close ÷ close − 1). Past performance only.</p>
        </div>
      ) : (
        <div role="status" className="rounded-md border border-line p-2 text-soft">
          <p className="font-medium">No cross-instrument numbers yet</p>
          <ul className="mt-1 list-disc pl-4 text-muted">{r.reasons.map((x) => <li key={x}>{x}</li>)}</ul>
          <p className="mt-1 text-muted">Numbers are shown only when every series is current and they share at least 60 bars.</p>
        </div>
      )}
    </div>
  );
}

const STATE_TEXT = { here: "In this workspace", pro: "In XChart PRO", planned: "Arrives with the module", na: "Not applicable" } as const;
const STATE_COLOR = { here: FINANCIAL_COLORS.entry, pro: FINANCIAL_COLORS.advanced, planned: FINANCIAL_COLORS.warning, na: FINANCIAL_COLORS.neutral } as const;

export function ElementsPanel({ def }: { def: WorkspaceDef }) {
  const els = elementsOf(def);
  return (
    <ul className="grid gap-x-4 gap-y-1 text-xs sm:grid-cols-2">
      {WORKSPACE_ELEMENTS.map(([k, name], i) => (
        <li key={k} className="flex items-start gap-2 border-t border-line py-1">
          <span className="w-5 shrink-0 font-mono text-muted">{i + 1}</span>
          <span className="min-w-0 flex-1">
            <span className="text-soft">{name}</span>
            {els[k].note && <span className="block text-[11px] text-muted">{els[k].note}</span>}
          </span>
          <span className="shrink-0 text-[11px] font-medium" style={{ color: STATE_COLOR[els[k].state] }}>{STATE_TEXT[els[k].state]}</span>
        </li>
      ))}
    </ul>
  );
}
