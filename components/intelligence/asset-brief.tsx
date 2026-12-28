/**
 * Shared presentation of the XI.11–XI.13 asset agents (commodity, forex, crypto): conditional opportunity cards,
 * the futures curve, positioning, research drivers and seasonality. Server component; renders only what the
 * research returned (withheld levels are absent from the payload, not hidden here).
 */
import type { AssetOpportunity, AssetStatus, CurveRow, Driver, PositionRow, Seasonality } from "@/lib/intelligence/xi/asset-core";
import { monthName } from "@/lib/intelligence/xi/asset-core";

export const card = "rounded-xl border border-line bg-panel p-3 text-xs";
export const num = (x: number | null | undefined, d = 2) => (x === null || x === undefined || !Number.isFinite(x) ? "—" : x.toLocaleString("en-IN", { maximumFractionDigits: d }));
const STATUS: Record<AssetStatus, { label: string; cls: string; box: string }> = {
  qualified: { label: "Qualified", cls: "text-up", box: "border-emerald-500/40 bg-emerald-500/5" },
  watch: { label: "Setup found, awaiting confirmation", cls: "text-amber-700", box: "border-amber-500/40 bg-amber-500/5" },
  "not-qualified": { label: "Not qualified", cls: "text-down", box: "border-rose-500/30 bg-rose-500/5" },
  insufficient: { label: "Insufficient data", cls: "text-muted", box: "border-line bg-panel" },
};
export const POS: Record<string, string> = { "long buildup": "text-up", "short covering": "text-emerald-600", "short buildup": "text-down", "long unwinding": "text-rose-500", "no change": "text-muted" };
export const LEAN: Record<string, string> = { bullish: "text-up", bearish: "text-down", neutral: "text-soft" };

export function Unavailable({ reasons, testid }: { reasons: string[]; testid: string }) {
  return (
    <section className="rounded-xl border border-amber-500/40 bg-amber-500/5 p-3 text-xs" data-testid={testid}>
      <h2 className="mb-1 text-sm font-semibold text-amber-700">Data source not configured</h2>
      <ul className="list-disc pl-4 text-soft">{reasons.map((x, i) => <li key={i}>{x}</li>)}</ul>
      <p className="mt-1 text-muted">No prices are estimated. The research below runs as soon as a source is integrated.</p>
    </section>
  );
}

export function Verification({ v, testid }: { v: { blocking: string[]; warnings: string[] }; testid: string }) {
  if (!v.blocking.length && !v.warnings.length) return null;
  return (
    <section className="rounded-xl border border-amber-500/40 bg-amber-500/5 p-3 text-xs" data-testid={testid}>
      {v.blocking.map((x, i) => <p key={i} className="text-rose-600">✕ {x}</p>)}
      {v.warnings.map((x, i) => <p key={i} className="text-amber-700">! {x}</p>)}
    </section>
  );
}

export function Opportunity({ o, prefix }: { o: AssetOpportunity; prefix: string }) {
  const st = STATUS[o.status];
  const cur = o.contract?.currency === "USD" ? "$" : "₹";
  return (
    <section className={`rounded-xl border p-3 text-xs ${st.box}`} data-testid={`${prefix}-opp-${o.horizon}`}>
      <div className="flex flex-wrap items-baseline gap-2">
        <h3 className="text-sm font-semibold">{o.label}</h3>
        <span className={`font-semibold ${st.cls}`}>{st.label}</span>
        {o.side && <span className={o.side === "LONG" ? "text-up" : "text-down"}>{o.side}</span>}
        <span className="ml-auto text-muted">{o.holding}</span>
      </div>
      {o.contract && <p className="mt-1 font-mono text-[11px] text-teal-700">{o.contract.id}{o.contract.expiry ? ` · expiry ${o.contract.expiry}` : " · no expiry"} · lot {num(o.contract.lot, 6)} {o.contract.unit}</p>}
      <p className="mt-1 text-soft">{o.thesis}</p>
      {(o.entryTrigger !== null || o.stop !== null) && (
        <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1 sm:grid-cols-4">
          <div><dt className="text-muted">Entry trigger</dt><dd className="font-medium text-sky-700">{num(o.entryTrigger)}</dd></div>
          <div><dt className="text-muted">Entry zone</dt><dd>{o.entryZone ? `${num(o.entryZone.low)}–${num(o.entryZone.high)}` : "—"}</dd></div>
          <div><dt className="text-muted">Stop-loss</dt><dd className="font-medium text-down">{num(o.stop)}</dd></div>
          <div><dt className="text-muted">Targets</dt><dd className="font-medium text-up">{o.targets.map((t) => num(t.price)).join(" · ") || "—"}</dd></div>
        </dl>
      )}
      {o.trailing && o.entryTrigger !== null && <p className="text-[11px] text-muted">Trailing: {o.trailing}</p>}
      {o.perLot && (
        <p className="mt-1 text-soft" data-testid={`${prefix}-perlot-${o.horizon}`}>Per lot: notional {cur}{num(o.perLot.notional, 0)}{o.perLot.lossAtStop !== null ? ` · loss at stop ${cur}${num(o.perLot.lossAtStop, 0)} · profit at T1 ${cur}${num(o.perLot.profitT1, 0)} · at T2 ${cur}${num(o.perLot.profitT2, 0)} · R:R ${num(o.rewardRisk)}` : ""}{o.sizing ? ` · within the risk limit: ${num(o.sizing.lots, 0)} lot(s), planned risk ${cur}${num(o.sizing.plannedRisk, 0)}` : ""}</p>
      )}
      <p className={`mt-1 ${o.margin.verified ? "text-teal-700" : "text-amber-700"}`}>Margin: {o.margin.verified ? `${cur}${num(o.margin.perLot, 0)} per lot. ` : ""}{o.margin.note}</p>
      <div className="mt-1 grid gap-2 sm:grid-cols-2">
        {o.supporting.length > 0 && <ul className="list-disc pl-4 text-[11px] text-soft">{o.supporting.map((x, i) => <li key={i}><span className="text-up">+</span> {x}</li>)}</ul>}
        {o.contradicting.length > 0 && <ul className="list-disc pl-4 text-[11px] text-soft">{o.contradicting.map((x, i) => <li key={i}><span className="text-down">−</span> {x}</li>)}</ul>}
      </div>
      {o.unmet.length > 0 && <ul className="mt-1 list-disc pl-4 text-[11px] text-amber-700">{o.unmet.map((x, i) => <li key={i}>{x}</li>)}</ul>}
      {(o.reversal.length > 0 || o.risk.length > 0) && <details className="mt-1"><summary className="cursor-pointer text-[11px] text-muted">Reversal conditions and risk</summary>
        <ul className="list-disc pl-4 text-[11px] text-soft">{o.reversal.map((x, i) => <li key={i}>{x}</li>)}</ul>
        <ul className="mt-1 list-disc pl-4 text-[11px] text-rose-600">{o.risk.map((x, i) => <li key={i}>{x}</li>)}</ul>
      </details>}
    </section>
  );
}

export function CurveTable({ rows, shape, note, testid }: { rows: CurveRow[]; shape: string; note: string; testid: string }) {
  return (
    <section className={`${card} overflow-x-auto`} data-testid={testid}>
      <h2 className="mb-1 text-sm font-semibold text-teal-700">Futures curve <span className="font-normal text-soft">· {shape}</span></h2>
      {rows.length > 0 && <table className="w-full min-w-[520px]">
        <thead className="text-muted"><tr><th className="text-left">Contract</th><th className="text-right">Days</th><th className="text-right">Price</th><th className="text-right">Basis</th><th className="text-right">Basis %</th><th className="text-right">Carry (ann.)</th><th className="text-right">Spread to previous</th></tr></thead>
        <tbody>{rows.map((r) => <tr key={r.id} className="border-t border-line"><td className="py-0.5 font-mono text-[11px]">{r.id}</td><td className="text-right">{r.days}</td><td className="text-right">{num(r.price)}</td><td className="text-right">{num(r.basis)}</td><td className="text-right">{num(r.basisPct)}%</td><td className="text-right text-purple-700">{num(r.carryPct)}%</td><td className="text-right">{num(r.spreadPrev)}</td></tr>)}</tbody>
      </table>}
      <p className="mt-1 text-soft">{note}</p>
    </section>
  );
}

export function PositioningTable({ rows, rolloverPct, note, testid }: { rows: PositionRow[]; rolloverPct: number | null; note: string; testid: string }) {
  return (
    <section className={`${card} overflow-x-auto`} data-testid={testid}>
      <h2 className="mb-1 text-sm font-semibold text-teal-700">Open interest and positioning{rolloverPct !== null ? <span className="font-normal text-soft"> · {rolloverPct}% of OI beyond the nearest expiry</span> : null}</h2>
      <table className="w-full min-w-[520px]">
        <thead className="text-muted"><tr><th className="text-left">Contract</th><th className="text-right">Price</th><th className="text-right">Change</th><th className="text-right">OI</th><th className="text-right">OI change</th><th className="pl-2 text-left">Positioning</th></tr></thead>
        <tbody>{rows.map((r) => <tr key={r.id} className="border-t border-line"><td className="py-0.5 font-mono text-[11px]">{r.id}</td><td className="text-right">{num(r.price)}</td><td className={`text-right ${(r.changePct ?? 0) >= 0 ? "text-up" : "text-down"}`}>{num(r.changePct)}%</td><td className="text-right">{num(r.oi, 0)}</td><td className={`text-right ${(r.oiChange ?? 0) >= 0 ? "text-teal-700" : "text-amber-700"}`}>{num(r.oiChange, 0)}</td><td className={`pl-2 ${POS[r.positioning?.label ?? ""] ?? "text-muted"}`}>{r.positioning?.label ?? "—"}</td></tr>)}</tbody>
      </table>
      <p className="mt-1 text-[10px] text-muted">{note}</p>
    </section>
  );
}

export function Drivers({ drivers, testid, title = "Research drivers" }: { drivers: Driver[]; testid: string; title?: string }) {
  return (
    <section className={card} data-testid={testid}>
      <h2 className="mb-1 text-sm font-semibold text-purple-700">{title}</h2>
      <ul className="space-y-0.5">{drivers.map((d) => (
        <li key={d.id}><span className="font-medium">{d.label}:</span>{" "}
          {d.status === "available" ? <><span className="text-sky-700">{d.value}</span> <span className={d.lean ? LEAN[d.lean] : "text-muted"}>{d.lean ?? ""}</span> <span className="text-[10px] text-muted">({d.source}) {d.note}</span></> : <span className="text-amber-700">{d.note}</span>}
        </li>
      ))}</ul>
    </section>
  );
}

export function SeasonalityPanel({ s, testid }: { s: Seasonality; testid: string }) {
  return (
    <section className={card} data-testid={testid}>
      <h2 className="mb-1 text-sm font-semibold text-sky-700">Seasonality</h2>
      {s.available ? (
        <div className="grid grid-cols-4 gap-1 sm:grid-cols-6 lg:grid-cols-12">{s.months.map((m) => (
          <div key={m.month} className={`rounded border p-1 text-center ${m.meanPct >= 0 ? "border-emerald-500/30 bg-emerald-500/5" : "border-rose-500/30 bg-rose-500/5"} ${s.current?.month === m.month ? "ring-1 ring-sky-500" : ""}`}>
            <p className="text-[10px] text-muted">{monthName(m.month)}</p><p className={m.meanPct >= 0 ? "text-up" : "text-down"}>{num(m.meanPct)}%</p><p className="text-[10px] text-muted">up {Math.round(m.upShare * 100)}% · n {m.n}</p>
          </div>
        ))}</div>
      ) : null}
      <p className="mt-1 text-soft">{s.note}</p>
    </section>
  );
}
