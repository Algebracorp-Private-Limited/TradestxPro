"use client";

// Module engine output in an XChart Suite workspace (XA.06): headline, metrics, tables, dated history and the
// output envelope (instrument, exchange, timeframe, timestamp, source, version, parameters, method, validation and
// limitations). Presentation only; every value comes from lib/xchart-suite/engines.
import { FINANCIAL_COLORS } from "@/lib/xchart-pro/tokens";
import { VALIDATION_LABEL, type ModuleOutput, type Param } from "@/lib/xchart-suite/engines/envelope";
import type { ModuleEngine } from "@/lib/xchart-suite/engines";

const when = (t: number | null) => (t ? new Date(t * 1000).toISOString().slice(0, 16).replace("T", " ") : "—");
const VALIDATION_COLOR = { validated: FINANCIAL_COLORS.entry, "historical-only": FINANCIAL_COLORS.neutral, insufficient: FINANCIAL_COLORS.warning, unavailable: FINANCIAL_COLORS.warning } as const;

export function ModulePanel({ out, engine, params, onParams, shown, onShown, accent }: {
  out: ModuleOutput; engine: ModuleEngine; params: Record<string, Param>; onParams: (p: Record<string, Param>) => void;
  shown: boolean; onShown: (v: boolean) => void; accent: string;
}) {
  const m = out.meta;
  return (
    <div data-testid="ws-module" className="space-y-3">
      <div className="rounded-lg border border-line p-3" style={{ borderLeft: `3px solid ${out.status === "ok" ? accent : FINANCIAL_COLORS.neutral}` }}>
        <p className="text-sm" data-testid="ws-module-headline">{out.headline}</p>
        <p className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-muted">
          <span className="rounded px-1.5 py-0.5" style={{ border: `1px solid ${VALIDATION_COLOR[m.validation]}`, color: VALIDATION_COLOR[m.validation] }}>{VALIDATION_LABEL[m.validation]}</span>
          <span>{m.engine} {m.version}</span>
          <span>at {when(m.timestamp)}</span>
          {out.drawings.length > 0 && (
            <label className="ml-auto flex items-center gap-1.5 text-xs text-soft">
              <input type="checkbox" checked={shown} onChange={(e) => onShown(e.target.checked)} aria-label={`Show ${m.engine} on the chart`} />
              On chart
            </label>
          )}
        </p>
      </div>

      {out.metrics.length > 0 && (
        <dl className="grid gap-2 text-xs sm:grid-cols-2">
          {out.metrics.map((x) => (
            <div key={x.label} className="min-w-0 rounded-md border border-line p-2">
              <dt className="text-muted">{x.label}</dt>
              <dd className="font-mono text-soft">{x.value}</dd>
              {x.note && <dd className="mt-0.5 text-[11px] text-muted">{x.note}</dd>}
            </div>
          ))}
        </dl>
      )}

      {out.tables.map((t) => (
        <div key={t.title} className="text-xs">
          <h3 className="mb-1 font-medium">{t.title}</h3>
          {t.rows.length ? (
            <div className="overflow-x-auto">
              <table className="w-full text-left">
                <thead className="text-muted"><tr>{t.head.map((h) => <th key={h} className="py-1 pr-3 font-medium">{h}</th>)}</tr></thead>
                <tbody>{t.rows.map((r, i) => <tr key={i} className="border-t border-line align-top">{r.map((c, j) => <td key={j} className={`py-1 pr-3 ${j === 0 ? "whitespace-nowrap" : ""} text-soft`}>{c}</td>)}</tr>)}</tbody>
              </table>
            </div>
          ) : null}
          {t.note && <p className="mt-1 text-[11px] text-muted">{t.note}</p>}
        </div>
      ))}

      {out.observations.length > 0 && (
        <details className="text-xs">
          <summary className="cursor-pointer text-accent">History ({out.observations.length})</summary>
          <ol className="mt-1.5 max-h-56 space-y-0.5 overflow-y-auto">
            {[...out.observations].reverse().map((o, i) => <li key={i} className="text-soft"><span className="font-mono text-muted">{when(o.t).slice(0, 10)}</span> <span className="font-medium">{o.state}</span> — {o.text}</li>)}
          </ol>
          <p className="mt-1 text-[11px] text-muted">Recorded as each bar completed; nothing here is rewritten later.</p>
        </details>
      )}

      {engine.params.length > 0 && (
        <details className="text-xs">
          <summary className="cursor-pointer text-accent">⚙ Parameters</summary>
          <div className="mt-1.5 flex flex-wrap gap-3">
            {engine.params.map((d) => (
              <label key={d.key} className="flex flex-col gap-1 text-muted" title={d.note}>{d.label}
                <input type="number" min={d.min} max={d.max} step={d.step} value={Number(params[d.key] ?? engine.defaults[d.key])}
                  onChange={(e) => onParams({ ...params, [d.key]: Number(e.target.value) })} className="h-7 w-24 rounded-md border border-line bg-ink px-2 text-soft" />
              </label>
            ))}
            <button onClick={() => onParams({ ...engine.defaults })} className="self-end text-accent hover:underline">Defaults</button>
          </div>
        </details>
      )}

      <details className="text-xs">
        <summary className="cursor-pointer text-accent">ⓘ Method, data and limitations</summary>
        <div className="mt-1.5 space-y-1.5 text-soft">
          <p className="leading-5">{m.method}</p>
          <dl className="grid grid-cols-2 gap-x-3 gap-y-0.5 sm:grid-cols-3">
            {([["Instrument", m.instrument], ["Exchange", m.exchange], ["Timeframe", m.timeframe], ["Last completed bar", when(m.timestamp)], ["Source", m.source], ["Version", m.version]] as const).map(([k, v]) => (
              <div key={k} className="min-w-0"><dt className="text-muted">{k}</dt><dd className="truncate font-mono">{v || "—"}</dd></div>
            ))}
          </dl>
          <p className="text-muted">Parameters: {Object.entries(m.parameters).map(([k, v]) => `${k} ${v}`).join(", ")}</p>
          <ul className="list-disc space-y-0.5 pl-4 text-muted">{m.limitations.map((l) => <li key={l}>{l}</li>)}</ul>
          <p className="text-muted">Historical analysis, not advice. Calculated without AI and without any recommendation.</p>
        </div>
      </details>
    </div>
  );
}
