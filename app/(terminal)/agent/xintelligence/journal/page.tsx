import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getSessionUser } from "@/lib/auth";
import { isAdmin } from "@/lib/admin";
import { AGENTS_OFF, agentAccess } from "@/lib/agent/http";
import { ownerUserId } from "@/lib/agent/store";
import { journal } from "@/lib/intelligence/xi/journal-server";
import { MIN_SAMPLE, type Metrics } from "@/lib/intelligence/xi/journal";
import { ProposalReview } from "@/components/agent/proposal-review";

export const dynamic = "force-dynamic";
export async function generateMetadata(): Promise<Metadata> {
  return (await agentAccess(await getSessionUser(), false)) === "on" ? { title: "XIntelligence — Performance and journal", robots: { index: false, follow: false } } : {};
}

const card = "rounded-xl border border-line bg-panel p-3 text-xs";
const v = (x: number | null, u: string | null = "") => (x === null ? "—" : `${x.toLocaleString("en-IN", { maximumFractionDigits: 2 })}${u === "₹" ? "" : (u ?? "")}`);
const money = (x: number | null, u: string | null) => (x === null ? "—" : u === "₹" ? `₹${Math.round(x).toLocaleString("en-IN")}` : `${v(x)}%`);
const tone = (x: number | null) => (x === null ? "" : x > 0 ? "text-up" : x < 0 ? "text-down" : "");
const CAT_TONE: Record<string, string> = { backtest: "border-purple-500/40 bg-purple-500/5", forward: "border-sky-500/40 bg-sky-500/5", paper: "border-teal-500/40 bg-teal-500/5", owner: "border-amber-500/40 bg-amber-500/5", verified: "border-emerald-500/40 bg-emerald-500/5" };

function MetricRow({ label, m }: { label: string; m: Metrics }) {
  return (
    <tr className="border-t border-line">
      <td className="py-0.5 pr-2 font-medium">{label}</td><td className="pr-2">{m.trades}</td><td className="pr-2">{v(m.winRatePct, "%")}</td>
      <td className={`pr-2 ${tone(m.expectancy)}`}>{money(m.expectancy, m.unit)}</td><td className={`pr-2 ${tone(m.total)}`}>{money(m.total, m.unit)}</td>
      <td className="pr-2">{v(m.profitFactor)}</td><td className="pr-2 text-down">{money(m.maxDrawdown, m.unit)}</td><td className="pr-2">{v(m.avgHolding)}</td>
      <td className="pr-2 text-down">{v(m.avgMae, "%")}</td><td className="pr-2 text-up">{v(m.avgMfe, "%")}</td><td className="pr-2">{money(m.costs, m.unit)}</td><td className="pr-2">{money(m.slippage, m.unit)}</td>
      <td className="pr-2">{m.directionalAccuracyPct === null ? "—" : `${m.directionalAccuracyPct}% (${m.directionalSample})`}</td>
      <td className={m.economicallyProfitable ? "text-up" : m.economicallyProfitable === false ? "text-down" : ""}>{m.economicallyProfitable === null ? "—" : m.economicallyProfitable ? "yes" : "no"}{m.trades < MIN_SAMPLE ? <span className="ml-1 text-amber-700">small sample</span> : null}</td>
    </tr>
  );
}
const HEAD = ["", "Trades", "Win rate", "Expectancy", "Realised", "Profit factor", "Max drawdown", "Avg holding (sessions)", "Avg MAE", "Avg MFE", "Costs", "Slippage", "Directional accuracy", "Net profitable"];
const MetricTable = ({ rows }: { rows: { key: string; m: Metrics }[] }) => rows.length ? (
  <div className="overflow-x-auto"><table className="w-full min-w-[1100px]"><thead className="text-muted"><tr>{HEAD.map((h) => <th key={h} className="pr-2 text-left font-medium">{h}</th>)}</tr></thead><tbody>{rows.map((r) => <MetricRow key={r.key} label={r.key} m={r.m} />)}</tbody></table></div>
) : <p className="text-muted">No closed outcomes yet.</p>;

/** XI.22 Agent performance and research journal (owner only). */
export default async function JournalPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await getSessionUser();
  if (!isAdmin(user)) notFound();
  const access = await agentAccess(user);
  if (access === "hidden") notFound();
  if (access !== "on") return <p className="rounded-xl border border-line bg-panel p-5 text-sm text-muted">{AGENTS_OFF}</p>;
  const sp = await searchParams;
  const days = Math.min(730, Math.max(7, Number(Array.isArray(sp.days) ? sp.days[0] : sp.days) || 180));
  const j = await journal((await ownerUserId().catch(() => null))?.id ?? user!.id, days);
  const fn = j.funnel;
  const funnel = [["Instruments screened", fn.screened, "text-sky-700"], ["Scan runs", `${fn.runs} (${fn.failedRuns} failed)`, fn.failedRuns ? "text-amber-700" : "text-sky-700"], ["Qualified opportunities", fn.qualified, "text-purple-700"], ["Watchlist", fn.watchlist, "text-teal-700"], ["Entries triggered", fn.triggered, "text-up"], ["Never triggered", fn.neverTriggered, "text-soft"], ["Invalidated", fn.invalidated, "text-down"], ["Open / closed", `${fn.open} / ${fn.closed}`, "text-indigo-700"]] as const;
  const journalRows = j.categories.flatMap((c) => c.outcomes.map((o) => ({ ...o, label: c.label }))).sort((a, b) => (b.exitD ?? "").localeCompare(a.exitD ?? "")).slice(0, 60);
  return (
    <div className="space-y-4" data-testid="xi-journal">
      <header className="space-y-1">
        <h1 className="text-xl font-semibold">Agent performance and research journal</h1>
        <p className="text-sm text-muted">From {j.from} to {j.to}. Each kind of result is kept apart: backtests, forward tests, paper trading, owner-recorded and broker-verified execution are never added together. Every outcome is compared with the original recommendation and its follow-ups.</p>
        <p className="flex gap-2 text-xs">{[30, 90, 180, 365].map((d) => <Link key={d} href={`?days=${d}`} className={`rounded border px-2 py-0.5 ${d === days ? "border-sky-600 bg-sky-600 text-white" : "border-line text-soft"}`}>{d} days</Link>)}</p>
      </header>
      {!j.archiveReady && <p className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-700">The recommendation archive (migration 017) is not set up on this database: only paper trading can be shown. Review and apply the migration plan on Admin → Database.</p>}
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4" data-testid="journal-funnel">{funnel.map(([k, x, t]) => <p key={k} className={`${card} py-2`}><span className="block text-[10px] uppercase tracking-wide text-muted">{k}</span><span className={`text-lg font-semibold ${t}`}>{x}</span></p>)}</div>

      <section className="grid gap-2 lg:grid-cols-5" data-testid="journal-categories">
        {j.categories.map((c) => (
          <div key={c.id} className={`rounded-xl border p-3 text-xs ${CAT_TONE[c.id]}`}>
            <h2 className="font-semibold">{c.label}</h2><p className="text-[11px] text-muted">{c.note}</p>
            {c.m ? <p className="mt-2"><span className={`text-lg font-semibold ${tone(c.m.total)}`}>{money(c.m.total, c.m.unit)}</span> over {c.m.trades} closed · win rate {v(c.m.winRatePct, "%")}</p> : <p className="mt-2 text-amber-700">{c.unavailable ?? "No closed outcomes."}</p>}
            {c.id === "backtest" && <Link href="/agent/xintelligence/strategy" className="text-sky-600 underline">Open XStrategy</Link>}
          </div>
        ))}
      </section>

      <section className={card}><h2 className="mb-2 text-sm font-semibold">Results by category (never combined)</h2>
        <MetricTable rows={j.categories.filter((c) => c.m).map((c) => ({ key: c.label, m: c.m! }))} />
        <p className="mt-1 text-[11px] text-muted">Forward and owner results are % of price per trade; paper results are rupees. In forward tests {j.forwardCounts.triggered} entries triggered and {j.forwardCounts.neverTriggered} never did; {j.forwardOpen.length} are still open; {j.forwardUnavailable.length} could not be replayed.</p>
      </section>

      <section className={card}><h2 className="mb-1 text-sm font-semibold">Directional accuracy</h2>
        <p>{j.directional.sample ? <>The underlying moved the recommended way in <b>{j.directional.hits}</b> of <b>{j.directional.sample}</b> completed horizons ({Math.round((j.directional.hits / j.directional.sample) * 100)}%). Being right on direction is not the same as making money: see the contract and cost results.</> : "No recommendation has completed its horizon yet."}</p>
        {j.directional.byAsset.length > 0 && <p className="text-soft">{j.directional.byAsset.map((a) => `${a.asset} ${a.hits}/${a.sample}`).join(" · ")}</p>}
      </section>

      <div className="grid gap-3 xl:grid-cols-3">
        {(["strategy", "asset", "regime"] as const).map((k) => <section key={k} className={card}><h2 className="mb-1 text-sm font-semibold capitalize">Forward tests by {k === "asset" ? "asset class" : k === "regime" ? "market regime" : k}</h2>
          <table className="w-full"><thead className="text-muted"><tr><th className="text-left font-medium">{k}</th><th className="text-left font-medium">Trades</th><th className="text-left font-medium">Win</th><th className="text-left font-medium">Expectancy</th><th className="text-left font-medium">PF</th></tr></thead>
            <tbody>{j.breakdowns[k].map((r) => <tr key={r.key} className="border-t border-line"><td className="pr-1">{r.key}</td><td>{r.m.trades}</td><td>{v(r.m.winRatePct, "%")}</td><td className={tone(r.m.expectancy)}>{v(r.m.expectancy, "%")}</td><td>{v(r.m.profitFactor)}</td></tr>)}</tbody></table>
          {!j.breakdowns[k].length && <p className="text-muted">No closed forward tests yet.</p>}</section>)}
      </div>

      <section className={card} data-testid="journal-entries"><h2 className="mb-1 text-sm font-semibold">Research journal: why each idea worked or failed</h2>
        {journalRows.length ? <div className="overflow-x-auto"><table className="w-full min-w-[760px]"><thead className="text-muted"><tr>{["Date", "Category", "ID", "Instrument", "Strategy", "Result", "Exit", "Reason"].map((h) => <th key={h} className="pr-2 text-left font-medium">{h}</th>)}</tr></thead>
          <tbody>{journalRows.map((o, i) => <tr key={i} className="border-t border-line align-top"><td className="pr-2">{o.exitD}</td><td className="pr-2">{o.label}</td><td className="pr-2 font-mono">{o.code ? <Link className="text-sky-600" href={`/agent/archive?date=${o.code.slice(1, 5)}-${o.code.slice(5, 7)}-${o.code.slice(7, 9)}`}>{o.code}</Link> : "—"}</td><td className="pr-2">{o.instrument}</td><td className="pr-2 text-purple-700">{o.strategy}</td><td className={`pr-2 ${tone(o.value)}`}>{money(o.value, o.unit)}</td><td className="pr-2">{o.exit}</td><td>{o.reason}</td></tr>)}</tbody></table></div>
          : <p className="text-muted">No closed outcomes in range.</p>}
        {j.forwardUnavailable.length > 0 && <details className="mt-2"><summary className="cursor-pointer text-amber-700">{j.forwardUnavailable.length} recommendations could not be forward-tested</summary><ul className="mt-1">{j.forwardUnavailable.map((u) => <li key={u.code}><span className="font-mono">{u.code}</span> {u.instrument}: {u.reason}</li>)}</ul></details>}
      </section>

      <section className={card} data-testid="journal-proposals"><h2 className="mb-1 text-sm font-semibold">Adaptive improvement: proposals for evaluation</h2>
        <p className="mb-2 text-muted">The agent flags ineffective strategies, weak regime selection, contract selection, costs and stop placement from forward tests. A group needs at least {MIN_SAMPLE} closed outcomes before anything is proposed. A proposal never changes a live rule: it needs a versioned change, a historical test on other data, independent validation and your approval.</p>
        {j.proposals.length ? <ul className="space-y-2">{j.proposals.map((p) => <li key={p.id} className="rounded border border-line p-2"><p><span className={`mr-1 rounded px-1 ${p.status === "proposed" ? "bg-purple-500/10 text-purple-700" : "bg-amber-500/10 text-amber-700"}`}>{p.status}</span><b>{p.area}</b>: {p.finding}</p><p className="text-soft">{p.proposal} ({p.evidence}; sample {p.sample})</p><p className="text-[10px] text-muted">Before any change: {p.gates.join(" → ")}</p>{p.status === "proposed" && <ProposalReview id={p.id} current={p.review?.status ?? null} />}</li>)}</ul> : <p className="text-muted">Nothing to propose: no weakness has shown up in the forward tests so far.</p>}
      </section>

      <section className={card}><h2 className="mb-1 text-sm font-semibold">Assumptions</h2><ul className="list-disc pl-4 text-muted">{j.assumptions.map((a) => <li key={a}>{a}</li>)}</ul></section>
    </div>
  );
}
