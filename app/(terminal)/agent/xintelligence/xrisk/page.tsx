import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getSessionUser } from "@/lib/auth";
import { isAdmin } from "@/lib/admin";
import { AGENTS_OFF, agentAccess } from "@/lib/agent/http";
import { ownerUserId } from "@/lib/agent/store";
import { RiskBudgetForm } from "@/components/agent/risk-budget-form";
import { loadRiskConfig, scoredFutures, type ScoredOpportunity, type XRiskView } from "@/lib/intelligence/xi/xrisk-server";
import { SCORE_BANDS, SCORE_NOTE, SCORING_MODELS, COMPONENT_LABEL, type Band } from "@/lib/intelligence/xi/opportunity-score";

import { InstrumentPicker } from "@/components/agent/instrument-picker";
export const maxDuration = 60;

export async function generateMetadata(): Promise<Metadata> {
  return (await agentAccess(await getSessionUser(), false)) === "on" ? { title: "Scoring and XRisk", robots: { index: false, follow: false } } : {};
}

const card = "rounded-xl border border-line bg-panel p-3 text-xs";
const inr = (v: number | null | undefined) => (v === null || v === undefined ? "—" : `₹${Math.round(v).toLocaleString("en-IN")}`);
const BAND: Record<Band, string> = { exceptional: "bg-emerald-600 text-white", qualified: "bg-emerald-500/15 text-up", awaiting: "bg-amber-500/15 text-amber-700", developing: "bg-sky-500/10 text-sky-700", weak: "bg-slate-500/10 text-soft", blocked: "bg-rose-500/10 text-rose-600" };
const ST: Record<string, string> = { pass: "text-up", warn: "text-amber-700", fail: "text-down", unavailable: "text-muted" };
const VERDICT: Record<string, string> = { approved: "text-up", reduce: "text-amber-700", blocked: "text-down" };

function Opportunity({ s }: { s: ScoredOpportunity }) {
  const o = s.opportunity, sc = s.score, r = s.risk;
  return (
    <section className={`${card} space-y-2`} data-testid={`xr-${o.horizon}`}>
      <div className="flex flex-wrap items-baseline gap-2">
        <h3 className="text-sm font-semibold">{o.label}</h3>
        <span className={o.side === "LONG" ? "text-up" : o.side === "SHORT" ? "text-down" : "text-muted"}>{o.side ?? "no direction"}</span>
        <span className="text-muted">agent status: {o.status}</span>
        {sc && <span className={`rounded px-2 py-0.5 font-semibold ${BAND[sc.band]}`} data-testid={`xr-${o.horizon}-band`}>{sc.total !== null ? `${sc.total} · ` : ""}{sc.label}</span>}
      </div>
      {s.note && <p className="text-amber-700">{s.note}</p>}
      {sc && (
        <div>
          <p className="text-[11px] text-muted">Model {sc.modelVersion} · points {sc.components.reduce((a, c) => a + c.points, 0).toFixed(1)} of 100{sc.missingWeight ? ` · ${sc.missingWeight} points without data` : ""}{sc.riskCapped ? " · capped by XRisk" : ""}</p>
          <table className="mt-1 w-full"><tbody>{sc.components.map((c) => (
            <tr key={c.id} className="border-t border-line"><td className="py-0.5 pr-2">{c.label}</td>
              <td className="w-32"><div className="h-1.5 rounded bg-line"><div className={`h-1.5 rounded ${c.value === null ? "" : "bg-purple-500"}`} style={{ width: `${(c.value ?? 0) * 100}%` }} /></div></td>
              <td className="px-2 text-right font-medium">{c.points}/{c.weight}</td><td className={c.value === null ? "text-amber-700" : "text-soft"}>{c.reason}</td></tr>
          ))}</tbody></table>
          {sc.blockedReasons.length > 0 && <ul className="ml-4 mt-1 list-disc text-rose-600">{sc.blockedReasons.map((x, i) => <li key={i}>{x}</li>)}</ul>}
        </div>
      )}
      {r && (
        <div data-testid={`xr-${o.horizon}-risk`}>
          <p className="font-semibold">XRisk: <span className={VERDICT[r.verdict]}>{r.verdict}</span> · {r.units} units{r.sizing.lots !== null ? ` (${r.sizing.lots} lots)` : ""} · capital {inr(r.capitalRequired)}</p>
          <div className="mt-1 grid gap-2 sm:grid-cols-4">
            <p className="rounded border border-line p-2"><span className="block text-muted">Loss at the stop</span><span className="text-down">{inr(r.lossAtStop)}</span> <span className="text-muted">(with slippage {inr(r.lossAtStopWithSlippage)})</span></p>
            <p className="rounded border border-line p-2"><span className="block text-muted">Loss on the worst historical gap</span><span className="text-down">{inr(r.gapLoss)}</span></p>
            <p className="rounded border border-line p-2"><span className="block text-muted">Maximum theoretical loss</span><span className="text-down">{r.maxTheoreticalLoss === "unbounded" ? "unbounded" : inr(r.maxTheoreticalLoss)}</span></p>
            <p className="rounded border border-line p-2"><span className="block text-muted">Minimum size ({r.minimumSize.units} units)</span>notional {inr(r.minimumSize.notional)} · at stop <span className="text-down">{inr(r.minimumSize.lossAtStop)}</span></p>
          </div>
          <table className="mt-2 w-full"><thead className="text-muted"><tr><th className="text-left">Level</th><th className="text-left">Check</th><th className="text-left">Status</th><th className="text-left">Value</th><th className="text-left">Limit</th><th className="text-left">Detail</th></tr></thead>
            <tbody>{r.checks.map((c) => <tr key={c.id} className="border-t border-line align-top"><td className="pr-2 text-soft">{c.level}</td><td className="pr-2">{c.label}</td><td className={`pr-2 font-medium ${ST[c.status]}`}>{c.status}</td><td className="pr-2">{c.value}</td><td className="pr-2 text-soft">{c.limit}</td><td className="text-muted">{c.detail}</td></tr>)}</tbody></table>
        </div>
      )}
    </section>
  );
}

/** XI.17 scoring and XRisk (owner only). Research only: nothing is traded. */
export default async function XRiskPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await getSessionUser();
  if (!isAdmin(user)) notFound();
  const access = await agentAccess(user);
  if (access === "hidden") notFound();
  if (access !== "on") return <p className="rounded-xl border border-line bg-panel p-5 text-sm text-muted">{AGENTS_OFF}</p>;
  const sp = await searchParams;
  const symbol = typeof sp.symbol === "string" && /^[A-Za-z0-9&-]{1,20}$/.test(sp.symbol.trim()) ? sp.symbol.trim().toUpperCase() : "NIFTY";
  const uid = (await ownerUserId())?.id ?? user!.id;
  const budget = await loadRiskConfig(uid);
  let v: XRiskView | null = null, error: string | null = null;
  try {
    const x = await scoredFutures(uid, symbol);
    if ("error" in x) error = x.error; else v = x;
  } catch (e) { error = (e as Error).message || "Research failed."; }
  return (
    <div className="space-y-4" data-testid="xi-xrisk">
      <header className="space-y-1">
        <div className="flex flex-wrap items-baseline gap-3"><h1 className="text-xl font-semibold">Scoring and XRisk</h1><Link href="/agent/xintelligence" className="text-xs text-sky-600 underline">All agents →</Link></div>
        <p className="text-sm text-muted">Each futures opportunity gets a versioned research score and a risk check. XRisk sizes the trade from your risk budget and the contract&apos;s lot. It then checks position, strategy and portfolio limits against your stored positions and realised P&amp;L. A high score never bypasses risk. Nothing is traded.</p>
      </header>
      <form method="get" action="/agent/xintelligence/xrisk" className={`${card} flex flex-wrap items-end gap-2`}>
        <div className="flex flex-col gap-1">F&amp;O underlying<InstrumentPicker mode="fo" multiple={false} defaultValue={[symbol]} testId="xrisk-picker" /></div>
        <button className="rounded bg-purple-600 px-3 py-1.5 font-medium text-white">Score and check</button>
      </form>
      <RiskBudgetForm config={budget.config} saved={budget.saved} />
      {error && <p className="rounded-xl border border-rose-500/40 bg-rose-500/5 p-3 text-sm text-rose-600">{error}</p>}
      {v && (
        <>
          <p className={`${card} border-sky-500/30 bg-sky-500/5`} data-testid="xr-portfolio">{v.brief.name} ({v.brief.underlying}) · spot {v.brief.spot ?? "—"} on {v.brief.spotTime ?? "—"} · futures engine {v.brief.engineStatus ?? "—"} · portfolio: {v.portfolio.holdings.length} open position{v.portfolio.holdings.length === 1 ? "" : "s"}, realised today {inr(v.portfolio.realisedToday)}, this week {inr(v.portfolio.realisedWeek)} ({v.portfolio.sources.join(", ")})</p>
          <div className="space-y-3">{v.scored.map((s) => <Opportunity key={s.opportunity.horizon} s={s} />)}</div>
        </>
      )}
      <section className={card} data-testid="xr-models">
        <h2 className="mb-1 text-sm font-semibold">Scoring models (initial weights, not calibrated)</h2>
        <div className="overflow-x-auto"><table className="w-full"><thead className="text-muted"><tr><th className="text-left">Model</th>{Object.keys(COMPONENT_LABEL).map((k) => <th key={k} className="px-1 text-right">{COMPONENT_LABEL[k as keyof typeof COMPONENT_LABEL].split(" ")[0]}</th>)}</tr></thead>
          <tbody>{Object.values(SCORING_MODELS).map((m) => <tr key={m.id} className="border-t border-line"><td className="pr-2">{m.label} <span className="text-muted">@{m.version}</span></td>{Object.keys(COMPONENT_LABEL).map((k) => <td key={k} className="px-1 text-right">{m.weights[k as keyof typeof m.weights] ?? ""}</td>)}</tr>)}</tbody></table></div>
        <p className="mt-2">{SCORE_BANDS.map((b) => <span key={b.id} className={`mr-2 rounded px-1.5 py-0.5 ${BAND[b.id]}`}>{b.min}+ {b.label}</span>)}<span className={`rounded px-1.5 py-0.5 ${BAND.blocked}`}>Research blocked: missing, stale or invalid data</span></p>
        <p className="mt-2 text-[11px] text-muted">{SCORE_NOTE}</p>
      </section>
    </div>
  );
}
