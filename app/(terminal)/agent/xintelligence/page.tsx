import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getSessionUser } from "@/lib/auth";
import { isAdmin } from "@/lib/admin";
import { AGENTS_OFF, agentAccess } from "@/lib/agent/http";
import { ownerUserId } from "@/lib/agent/store";
import { runResearch } from "@/lib/intelligence/xi/orchestrator";
import { AGENTS, agentDef, runLevels, type AgentColour } from "@/lib/intelligence/xi/registry";
import { serverSources } from "@/lib/intelligence/xi/sources";
import { xiReview } from "@/lib/intelligence/xi/ai-review-server";
import { REVIEW_TASKS, type Review } from "@/lib/intelligence/xi/ai-review";
import type { AgentFinding, AssetClass, MasterView, ResearchResult } from "@/lib/intelligence/xi/types";
import { InstrumentPicker } from "@/components/agent/instrument-picker";
import { MultiResults } from "@/components/agent/multi-results";
import { mapLimit, parsePicked, type SummaryRow, ADMIN_MAX_PICK, PAGE_BUDGET_MS } from "@/lib/intelligence/xi/multi";

export const maxDuration = 300;

export async function generateMetadata(): Promise<Metadata> {
  return (await agentAccess(await getSessionUser(), false)) === "on" ? { title: "XIntelligence", robots: { index: false, follow: false } } : {};
}

const ASSETS: AssetClass[] = ["equity", "index", "commodity", "forex", "crypto"];
const BORDER: Record<AgentColour, string> = {
  blue: "border-l-sky-500", teal: "border-l-teal-500", purple: "border-l-purple-500", green: "border-l-emerald-500", amber: "border-l-amber-500",
};
const STATUS: Record<AgentFinding["status"], { label: string; tone: string }> = {
  ok: { label: "Analysed", tone: "bg-sky-500/10 text-sky-600" },
  insufficient_data: { label: "Insufficient data", tone: "bg-amber-500/10 text-amber-600" },
  not_applicable: { label: "Not applicable", tone: "bg-slate-500/10 text-muted" },
  unavailable: { label: "Not available yet", tone: "bg-amber-500/10 text-amber-600" },
  error: { label: "Failed", tone: "bg-rose-500/10 text-rose-600" },
};
const STANCE: Record<string, string> = { bullish: "text-up", bearish: "text-down", neutral: "text-soft" };
const VIEW: Record<MasterView, { label: string; tone: string }> = {
  bullish: { label: "Bullish", tone: "border-emerald-500/40 bg-emerald-500/5 text-up" },
  bearish: { label: "Bearish", tone: "border-rose-500/40 bg-rose-500/5 text-down" },
  neutral: { label: "Neutral", tone: "border-line bg-panel text-soft" },
  mixed: { label: "Mixed", tone: "border-amber-500/40 bg-amber-500/5 text-amber-600" },
  no_decision: { label: "No decision", tone: "border-amber-500/40 bg-amber-500/5 text-amber-600" },
};
const WIRING = { wired: "text-up", partial: "text-amber-600", not_built: "text-muted" } as const;

function Finding({ f }: { f: AgentFinding }) {
  const def = agentDef(f.agent);
  const st = STATUS[f.status];
  return (
    <article className={`rounded-lg border border-line border-l-4 ${BORDER[def.colour]} bg-panel p-3 text-xs`} data-testid={`xi-finding-${f.agent}`}>
      <header className="flex flex-wrap items-center gap-2">
        <h3 className="text-sm font-semibold">{def.name}</h3>
        <span className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${st.tone}`}>{st.label}</span>
        {f.stance && <span className={`text-[11px] font-semibold capitalize ${STANCE[f.stance]}`}>{f.stance}</span>}
        <span className="ml-auto whitespace-nowrap text-[10px] text-muted">{f.durationMs} ms</span>
      </header>
      <p className="mt-1 text-soft">{f.summary}</p>
      {f.evidence.length > 0 && (
        <dl className="mt-2 space-y-1">
          {f.evidence.map((e, i) => (
            <div key={i}>
              <dt className="text-[10px] uppercase tracking-wide text-muted">{e.label}</dt>
              <dd className="break-words">{e.value === null ? "—" : String(e.value)}{e.detail && <span className="text-muted"> · {e.detail}</span>}</dd>
            </div>
          ))}
        </dl>
      )}
      {f.blocking.map((b, i) => <p key={`b${i}`} className="mt-1 text-rose-600">✕ {b}</p>)}
      {f.warnings.map((w, i) => <p key={`w${i}`} className="mt-1 text-amber-600">! {w}</p>)}
      {f.missing.length > 0 && <p className="mt-1 text-muted">Missing: {f.missing.join("; ")}</p>}
    </article>
  );
}

function Result({ r }: { r: ResearchResult }) {
  const v = VIEW[r.master.view];
  const specialists = r.findings.filter((f) => f.agent !== "master" && f.agent !== "verification");
  const ver = r.findings.find((f) => f.agent === "verification");
  const shared = r.shared.filter((s) => s.requests > 1);
  return (
    <div className="space-y-4">
      <section className={`rounded-xl border p-4 ${v.tone}`} data-testid="xi-master">
        <div className="flex flex-wrap items-baseline gap-3">
          <h2 className="text-lg font-semibold">Master view: {v.label}</h2>
          <span className="text-sm text-soft">{r.instrument?.name ?? r.request.symbol} · {r.request.assetClass}</span>
          <span className="ml-auto text-[11px] text-muted">{r.durationMs} ms · {r.version}</span>
        </div>
        <p className="mt-1 text-xs text-soft">
          Agreement: <span className="text-up">{r.master.agreement.bullish} bullish</span> · <span className="text-down">{r.master.agreement.bearish} bearish</span> · {r.master.agreement.neutral} neutral, of {r.master.agreement.directional} directional agents with data.
        </p>
        <p className="mt-1 text-xs text-muted">{r.master.note}</p>
        {r.master.blockers.map((b, i) => <p key={i} className="mt-1 text-xs text-rose-600">✕ {b}</p>)}
        {r.master.riskVetoes.map((b, i) => <p key={i} className="mt-1 text-xs text-rose-600">Risk: {b}</p>)}
      </section>
      {ver && <Finding f={ver} />}
      <section className="grid gap-3 md:grid-cols-2 xl:grid-cols-3" data-testid="xi-findings">
        {specialists.map((f) => <Finding key={f.agent} f={f} />)}
      </section>
      <section className="rounded-xl border border-line bg-panel p-3 text-xs" data-testid="xi-shared">
        <h2 className="text-sm font-semibold text-purple-600">Shared calculations</h2>
        <p className="mt-1 text-muted">Each input below was loaded or computed once and reused by every agent that asked for it.</p>
        <div className="mt-2 flex flex-wrap gap-1.5">
          {shared.map((s) => <span key={s.key} className="rounded bg-sky-500/10 px-1.5 py-0.5 text-sky-700">{s.key}: {s.requests} uses, computed {s.computations}×</span>)}
        </div>
      </section>
    </div>
  );
}

const VERDICT: Record<string, string> = { concur: "text-up", challenge: "text-amber-700", insufficient: "text-muted" };
function ReviewBody({ v }: { v: Review }) {
  const list = (xs: string[]) => (xs.length ? <ul className="list-disc pl-4">{xs.map((x, i) => <li key={i}>{x}</li>)}</ul> : <p className="text-muted">None.</p>);
  return (
    <div className="space-y-1">
      <p className={`font-semibold ${VERDICT[v.verdict]}`}>Verdict: {v.verdict}</p>
      <p><span className="text-soft">{REVIEW_TASKS[0].label}:</span> {v.interpretation}</p>
      <p><span className="text-soft">{REVIEW_TASKS[1].label}:</span> {v.technical}</p>
      <p><span className="text-soft">{REVIEW_TASKS[2].label}:</span> {v.strategy}</p>
      <div><span className="text-soft">{REVIEW_TASKS[3].label}:</span>{list(v.challenge)}</div>
      <div><span className="text-soft">{REVIEW_TASKS[4].label}:</span>{list(v.contradictions)}</div>
      <div><span className="text-soft">{REVIEW_TASKS[5].label}:</span>{list(v.risk)}</div>
      <p><span className="text-soft">{REVIEW_TASKS[6].label}:</span> {v.explanation}</p>
    </div>
  );
}

function ReviewPanel({ rev }: { rev: Awaited<ReturnType<typeof xiReview>> }) {
  const answered = rev.run?.members.filter((m) => m.status === "answered") ?? [];
  return (
    <section className="space-y-2 rounded-xl border border-purple-500/30 bg-purple-500/5 p-3 text-xs" data-testid="xi-review">
      <h2 className="text-sm font-semibold text-purple-700">Independent AI review (XI.15)</h2>
      <p className="text-muted">{rev.plan.reason} The review does not change the Master decision, a blocker or a risk veto. Deterministic engines remain the source of every price, level and risk limit.</p>
      <p className="text-[11px] text-muted" data-testid="xi-review-roster">Providers: {rev.roster.map((p) => `${p.label} ${p.status === "configured" ? `(${p.model})` : `— ${p.reason}`}`).join(" · ")}</p>
      {rev.agreement && <p className="font-medium">Agreement on the verdict: {rev.agreement.agreement} ({rev.agreement.answered} answered, {rev.agreement.abstained} abstained). A count of providers, not a probability.</p>}
      <div className="grid gap-2 lg:grid-cols-2">
        <div className="rounded-lg border border-line bg-panel p-2" data-testid="xi-review-rules"><h3 className="mb-1 font-semibold text-sky-700">Rules-based review</h3><ReviewBody v={rev.rules} /></div>
        {answered.map((m) => <div key={m.provider} className="rounded-lg border border-purple-500/30 bg-panel p-2" data-testid={`xi-review-${m.provider}`}><h3 className="mb-1 font-semibold text-purple-700">{m.provider} · {m.model}{m.cached ? " (cached)" : ""}</h3><ReviewBody v={m.value!} /></div>)}
      </div>
      {rev.limitations.length > 0 && <ul className="list-disc pl-4 text-amber-700">{rev.limitations.map((x, i) => <li key={i}>{x}</li>)}</ul>}
      <p className="text-[10px] text-muted">Cost: {rev.costUsd === null ? "unknown (no price for a model)" : `$${rev.costUsd.toFixed(4)}`}. Every answer passed the schema, numeric-grounding, status, contract and chart-pattern checks; an answer that fails abstains.</p>
    </section>
  );
}

/** XI.04 XIntelligence master orchestrator (owner only). Research only. */
export default async function XIntelligencePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await getSessionUser();
  if (!isAdmin(user)) notFound();
  const access = await agentAccess(user);
  if (access === "hidden") notFound();
  if (access !== "on") return <p className="rounded-xl border border-line bg-panel p-5 text-sm text-muted">{AGENTS_OFF}</p>;
  const sp = await searchParams;
  // The picker sends stocks as symbols and indices as IDX:<key>; a link may still name another asset class.
  const picked = parsePicked(sp.symbol, ADMIN_MAX_PICK);
  const urlAsset = (ASSETS as string[]).includes(String(sp.asset)) ? (sp.asset as AssetClass) : "equity";
  const assetOf = (p: { isIndex: boolean }): AssetClass => (p.isIndex ? "index" : urlAsset === "index" ? "equity" : urlAsset);
  const symbol = picked.length === 1 ? picked[0].symbol : "";
  const asset = picked.length === 1 ? assetOf(picked[0]) : urlAsset;
  const wantReview = sp.review === "1" && picked.length === 1;
  let result: ResearchResult | null = null;
  let review: Awaited<ReturnType<typeof xiReview>> | null = null;
  let error: string | null = null;
  let many: SummaryRow[] | null = null;
  if (picked.length > 1) {
    const owner = await ownerUserId();
    const res = await mapLimit(picked, 2, (p) => runResearch({ symbol: p.symbol, assetClass: assetOf(p) }, serverSources(owner?.id ?? user!.id)), PAGE_BUDGET_MS);
    many = res.map((r, i) => {
      const p = picked[i], name = p.value.replace(/^IDX:/, "");
      const href = `/agent/xintelligence?symbol=${encodeURIComponent(p.value)}`;
      if (!r.ok) return { symbol: name, status: "error", tone: "muted", href, error: r.error } satisfies SummaryRow;
      const m = r.v.master;
      return {
        symbol: name, status: VIEW[m.view].label, tone: m.view.includes("bull") ? "up" : m.view.includes("bear") ? "down" : "warn",
        note: `${m.agreement.bullish} bullish · ${m.agreement.bearish} bearish · ${m.agreement.neutral} neutral of ${m.agreement.directional} agents. ${m.blockers[0] ?? m.note}`, href,
      } satisfies SummaryRow;
    });
  }
  if (symbol) {
    const owner = await ownerUserId();
    try {
      result = await runResearch({ symbol, assetClass: asset }, serverSources(owner?.id ?? user!.id));
      if (wantReview) review = await xiReview(result, owner?.id ?? user!.id);
    } catch (e) {
      error = (e as Error).message || "Research failed.";
    }
  }
  const levels = runLevels();
  return (
    <div className="space-y-4" data-testid="xintelligence">
      <header className="space-y-1">
        <h1 className="text-xl font-semibold">XIntelligence</h1>
        <p className="text-sm text-muted">
          Fifteen research agents over one shared context: each market input and engine result is loaded or computed once and shared, never recomputed per agent. The Master view counts agreeing agents; it is not a probability of profit. Research only: no order is placed.
        </p>
      </header>
      <form method="get" action="/agent/xintelligence" className="flex flex-wrap items-end gap-2 rounded-xl border border-line bg-panel p-3 text-xs" data-testid="xi-form">
        <div className="flex flex-col gap-1">Index or its stocks<InstrumentPicker mode="equity" indexSelectable max={ADMIN_MAX_PICK} defaultValue={picked.map((p) => p.value)} required testId="xi-picker" /></div>
        <label className="flex items-center gap-1"><input type="checkbox" name="review" value="1" defaultChecked={wantReview} data-testid="xi-review-toggle" />Independent AI review</label>
        <button className="rounded bg-purple-600 px-3 py-1.5 font-medium text-white">Run research</button>
        {picked.length > 0 && <Link href="/agent/xintelligence" className="rounded border border-line px-3 py-1.5">Clear</Link>}
      </form>
      {error && <p className="rounded-xl border border-rose-500/40 bg-rose-500/5 p-3 text-sm text-rose-600">{error}</p>}
      {many && <MultiResults rows={many} title="XIntelligence (Master view)" />}
      {result && <Result r={result} />}
      {review && <ReviewPanel rev={review} />}
      <section className="rounded-xl border border-line bg-panel p-3 text-xs" data-testid="xi-registry">
        <h2 className="text-sm font-semibold">Agents</h2>
        <p className="mt-1 text-muted">Run order: {levels.map((l, i) => `${i + 1}. ${l.map((id) => agentDef(id).name).join(", ")}`).join(" → ")}</p>
        <div className="mt-2 overflow-x-auto"><table className="w-full min-w-[640px] border-collapse">
          <thead><tr className="text-left text-muted"><th className="py-1 pr-2">Agent</th><th className="pr-2">Role</th><th className="pr-2">Wraps</th><th className="pr-2">State</th><th>Gaps</th></tr></thead>
          <tbody>
            {AGENTS.map((a) => (
              <tr key={a.id} className="border-t border-line align-top">
                <td className={`border-l-4 py-1 pl-2 pr-2 font-medium ${BORDER[a.colour]}`}>{a.name}</td>
                <td className="pr-2 text-soft">{a.role}</td>
                <td className="pr-2 text-muted">{a.wraps.join(", ") || "—"}</td>
                <td className={`pr-2 ${WIRING[a.wiring]}`}>{a.wiring.replace("_", " ")}</td>
                <td className="text-muted">{a.gaps.map((g) => g.replace(/\.$/, "")).join("; ") || "—"}{a.gaps.length ? ` (${a.deepenedIn})` : ""}</td>
              </tr>
            ))}
          </tbody>
        </table></div>
      </section>
    </div>
  );
}
