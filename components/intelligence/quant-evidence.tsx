"use client";
// Quant-engine evidence for one stock (4.1A.4.5). Each item shows its value with where it came from, or why it is
// unavailable; nothing is shown as neutral when the engine did not answer.
import type { EquityQuantEvidence } from "@/lib/intelligence/equity/quant-evidence";
import { Card, fmt, pct } from "./ui";

const Missing = ({ reason }: { reason: string }) => <span className="text-muted">Unavailable: {reason}</span>;
const Src = ({ p }: { p?: { computedAt: string | null; cached: boolean } }) =>
  p ? <span className="ml-1 text-[10px] text-muted">engine{p.cached ? " · cached" : ""}{p.computedAt ? ` · ${new Date(p.computedAt).toLocaleTimeString("en-IN")}` : ""}</span> : null;

export function QuantEvidence({ q }: { q: EquityQuantEvidence | null | undefined }) {
  if (!q) return null;
  const rows: [string, React.ReactNode][] = [
    ["Chart patterns (last 20 sessions)", q.patterns.available
      ? q.patterns.recent.length ? q.patterns.recent.map((d) => `${d.pattern} (${d.direction}, ${d.status}, ${d.date})`).join("; ") : "None confirmed or forming"
      : <Missing reason={q.patterns.reason} />],
    ["Statistical trend (120 sessions)", q.trend.available
      ? <span>{pct(q.trend.slopePctPerYear)} a year, t = {fmt(q.trend.tStat)}, p = {fmt(q.trend.pValue, 3)}{q.trend.significant ? "" : " (not significant)"}, R² {fmt(q.trend.rSquared, 2)}<Src p={q.trend.provenance} /></span>
      : <Missing reason={q.trend.reason} />],
    ["Volatility", q.volatility.available
      ? <span>20-day {pct(q.volatility.rv20AnnualPct)} ({q.volatility.level ?? "—"}, {q.volatility.direction ?? "—"}; percentile {fmt(q.volatility.rv20Percentile, 0)}), GARCH next {pct(q.volatility.garchNextAnnualPct)} vs long-run {pct(q.volatility.garchLongRunAnnualPct)}<Src p={q.volatility.provenance} /></span>
      : <Missing reason={q.volatility.reason} />],
    ["Statistical regime", q.volatility.available
      ? <span>{q.volatility.markovState ?? "—"} state ({pct(q.volatility.markovProbability, 0, true)}){q.volatility.periodsSinceChangePoint !== null ? `, ${q.volatility.periodsSinceChangePoint} sessions since the last change point` : ", no change point detected"}</span>
      : <Missing reason={q.volatility.reason} />],
    ["1-day risk (95%)", q.risk.available
      ? <span>VaR {pct(q.risk.historicalVarPct, 2)}, ES {pct(q.risk.historicalEsPct, 2)} (historical, {q.risk.observations} days)<Src p={q.risk.provenance} /></span>
      : <Missing reason={q.risk.reason} />],
    ["Relative strength vs NIFTY 50", q.relative.available
      ? `${q.relative.relativePct >= 0 ? "+" : ""}${fmt(q.relative.relativePct)} pts over ${q.relative.sessions} sessions (stock ${pct(q.relative.stockReturnPct)}, index ${pct(q.relative.benchmarkReturnPct)})`
      : <Missing reason={q.relative.reason} />],
  ];
  return (
    <Card title="Quantitative evidence" right={<span className="text-[10px] text-muted">{q.modelVersion}</span>}>
      <dl className="grid gap-x-4 gap-y-1.5 text-xs sm:grid-cols-[14rem_1fr]" data-testid="quant-evidence">
        {rows.map(([k, v]) => (
          <div key={k} className="contents">
            <dt className="text-muted">{k}</dt>
            <dd>{v}</dd>
          </div>
        ))}
      </dl>
      <p className="mt-2 text-[11px] text-muted">Statistical descriptions of past prices from the quant engine (relative strength is computed here). Supporting context only: none of these is a forecast or a probability of profit, and they do not change the setup above.</p>
    </Card>
  );
}
