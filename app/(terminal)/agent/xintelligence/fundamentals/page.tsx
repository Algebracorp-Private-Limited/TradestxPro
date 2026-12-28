import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getSessionUser } from "@/lib/auth";
import { isAdmin } from "@/lib/admin";
import { AGENTS_OFF, agentAccess } from "@/lib/agent/http";
import { ownerUserId } from "@/lib/agent/store";
import { fundamentalResearch, type FundamentalBrief } from "@/lib/intelligence/xi/valuation-server";
import { MIN_METHODS, type Indicator, type Method, type Scenario } from "@/lib/intelligence/xi/valuation";
import { InstrumentPicker } from "@/components/agent/instrument-picker";
import { MultiResults } from "@/components/agent/multi-results";
import { mapLimit, parsePicked, type SummaryRow, ADMIN_MAX_PICK, PAGE_BUDGET_MS } from "@/lib/intelligence/xi/multi";

export const maxDuration = 300;

function summary(sym: string, r: FundamentalBrief | { error: string } | null, error?: string): SummaryRow {
  const href = `/agent/xintelligence/fundamentals?symbol=${encodeURIComponent(sym)}`;
  if (error || !r || "error" in r) return { symbol: sym, status: "error", tone: "muted", href, error: error ?? (r && "error" in r ? r.error : "No result.") };
  const a = r.analysis;
  const n = (x: number | null | undefined) => (x === null || x === undefined ? null : x.toLocaleString("en-IN", { maximumFractionDigits: 2 }));
  const mos = a.marginOfSafety;
  const ok = a.status === "ANALYSED";
  return {
    symbol: sym, status: ok ? (mos !== null ? `margin of safety ${n(mos * 100)}%` : "analysed") : "insufficient data",
    tone: !ok ? "muted" : mos !== null && mos > 0 ? "up" : mos !== null && mos < 0 ? "down" : "warn",
    entry: a.entryRange ? `${n(a.entryRange.low)}–${n(a.entryRange.high)}` : null,
    targets: a.dcf ? `bear ${n(a.dcf.scenarios.bear) ?? "—"} / base ${n(a.dcf.scenarios.base) ?? "—"} / bull ${n(a.dcf.scenarios.bull) ?? "—"}` : null,
    note: ok ? (a.reasonsToAvoid[0] ?? `Price ${n(a.price) ?? "—"}; ${a.horizon}`) : a.missing.slice(0, 2).join("; ") || "Statements not imported.", href,
  };
}

export async function generateMetadata(): Promise<Metadata> {
  return (await agentAccess(await getSessionUser(), false)) === "on" ? { title: "Fundamental and valuation intelligence", robots: { index: false, follow: false } } : {};
}

const card = "rounded-xl border border-line bg-panel p-3 text-xs";
const num = (x: number | null | undefined, d = 2) => (x === null || x === undefined || !Number.isFinite(x) ? "—" : x.toLocaleString("en-IN", { maximumFractionDigits: d }));
const pct = (x: number | null | undefined, d = 1) => (x === null || x === undefined || !Number.isFinite(x) ? "—" : `${(x * 100).toFixed(d)}%`);
const signCls = (x: number | null | undefined) => (x === null || x === undefined ? "text-muted" : x > 0 ? "text-up" : x < 0 ? "text-down" : "text-soft");
const STATUS: Record<Indicator["status"], string> = { ok: "text-up", caution: "text-amber-700", unknown: "text-muted" };
const THESIS: Record<string, string> = { supportive: "text-up", unsupportive: "text-down", mixed: "text-amber-700", insufficient: "text-amber-700" };
const TIMING: Record<string, string> = { favourable: "text-up", unfavourable: "text-down", neutral: "text-soft", "not available": "text-muted" };

/** Bear–bull range with the base value and the price marked. */
function ScenarioBar({ s, price }: { s: Scenario; price: number }) {
  const xs = [s.bear, s.base, s.bull, price].filter((x): x is number => x !== null);
  const lo = Math.min(...xs) * 0.95, hi = Math.max(...xs) * 1.05;
  const at = (x: number) => `${((x - lo) / (hi - lo)) * 100}%`;
  return (
    <div className="relative mt-6 mb-5 h-3 rounded bg-slate-100" aria-hidden>
      {s.bear !== null && s.bull !== null && <div className="absolute inset-y-0 rounded bg-gradient-to-r from-rose-300 via-amber-200 to-emerald-300" style={{ left: at(s.bear), width: `calc(${at(s.bull)} - ${at(s.bear)})` }} />}
      {(["bear", "base", "bull"] as const).map((k) => s[k] !== null && (
        <div key={k} className="absolute top-full mt-0.5 -translate-x-1/2 text-[10px] text-soft" style={{ left: at(s[k]!) }}>{k} ₹{num(s[k], 0)}</div>
      ))}
      <div className="absolute -top-5 -translate-x-1/2 text-[10px] font-semibold text-sky-700" style={{ left: at(price) }}>price ₹{num(price, 0)}</div>
      <div className="absolute -inset-y-1 w-0.5 bg-sky-700" style={{ left: at(price) }} />
    </div>
  );
}

function MethodRow({ m }: { m: Method }) {
  return (
    <tr className="border-t border-line align-top">
      <td className="py-1 pr-2"><span className="font-medium">{m.name}</span><div className={`text-[10px] ${m.family === "intrinsic" ? "text-purple-700" : "text-teal-700"}`}>{m.family}</div></td>
      <td className="text-right text-down">{m.values ? num(m.values.bear) : "—"}</td>
      <td className="text-right font-medium">{m.values ? num(m.values.base) : "—"}</td>
      <td className="text-right text-up">{m.values ? num(m.values.bull) : "—"}</td>
      <td className="pl-2">
        <p className={m.applicable ? "text-soft" : "text-amber-700"}>{m.reason}</p>
        {m.assumptions.length > 0 && <ul className="list-disc pl-4 text-[10px] text-muted">{m.assumptions.map((a, i) => <li key={i}>{a}</li>)}</ul>}
      </td>
    </tr>
  );
}

function Indicators({ title, rows, testid, colour }: { title: string; rows: Indicator[]; testid: string; colour: string }) {
  return (
    <section className={card} data-testid={testid}>
      <h2 className={`mb-1 text-sm font-semibold ${colour}`}>{title}</h2>
      <table className="w-full"><tbody>{rows.map((r) => (
        <tr key={r.name} className="border-t border-line align-top"><td className="py-0.5 pr-2 font-medium">{r.name}</td><td className={`pr-2 ${STATUS[r.status]}`}>{r.value}</td><td className="text-muted">{r.note}</td></tr>
      ))}</tbody></table>
    </section>
  );
}

function Brief({ b }: { b: FundamentalBrief }) {
  const a = b.analysis, v = b.valuation, c = b.combined;
  const S = b.statements;
  const row = (label: string, get: (r: (typeof S)[number]) => number | null, fmt: (x: number | null) => string = (x) => num(x), cls?: (x: number | null) => string) => (
    <tr className="border-t border-line"><td className="py-0.5 pr-2 text-soft">{label}</td>{S.map((r) => { const x = get(r); return <td key={r.period} className={`text-right ${cls ? cls(x) : ""}`}>{fmt(x)}</td>; })}</tr>
  );
  return (
    <div className="space-y-3">
      {(b.verification.blocking.length > 0 || b.verification.warnings.length > 0) && (
        <section className="rounded-xl border border-amber-500/40 bg-amber-500/5 p-3 text-xs" data-testid="xi-fund-verification">
          {b.verification.blocking.map((x, i) => <p key={i} className="text-rose-600">✕ {x}</p>)}
          {b.verification.warnings.map((x, i) => <p key={i} className="text-amber-700">! {x}</p>)}
        </section>
      )}
      <section className={`rounded-xl border p-4 ${c.thesis === "supportive" ? "border-emerald-500/40 bg-emerald-500/5" : c.thesis === "unsupportive" ? "border-rose-500/40 bg-rose-500/5" : "border-amber-500/40 bg-amber-500/5"}`} data-testid="xi-fund-thesis">
        <p className="text-[11px] uppercase tracking-wide text-muted">{b.name} · NSE:{b.symbol}{b.industry ? ` · ${b.industry}` : ""} · close ₹{num(b.price)} on {b.priceDate ?? "—"}</p>
        <p className={`text-xl font-semibold ${THESIS[c.thesis]}`}>Thesis: {c.thesis}</p>
        <p className="text-sm">{c.summary}</p>
        <div className="mt-2 grid gap-2 text-xs sm:grid-cols-2">
          <p><span className="font-medium">Fundamentals:</span> <span className="text-soft">{c.thesisReason}</span></p>
          <p><span className="font-medium">Technical timing (investment profile):</span> <span className={TIMING[c.timing]}>{c.timing}</span> <span className="text-soft">— {c.timingReason}</span>{" "}
            <Link href={`/agent/xintelligence/technical?symbol=${encodeURIComponent(b.symbol)}&asset=equity&horizon=investment`} className="text-sky-600 underline">details</Link></p>
        </div>
        <p className="mt-2 text-[10px] text-muted">{c.rule} Research only: no order is placed.</p>
      </section>
      {a.missing.length > 0 && (
        <section className={card} data-testid="xi-fund-missing">
          <h2 className="mb-1 text-sm font-semibold text-amber-700">Not available</h2>
          <ul className="list-disc pl-4 text-amber-700">{a.missing.map((m, i) => <li key={i}>{m}</li>)}</ul>
        </section>
      )}
      {v && b.price !== null && (
        <section className={card} data-testid="xi-fund-valuation">
          <h2 className="mb-1 text-sm font-semibold text-purple-700">Valuation scenarios</h2>
          {v.scenarios ? (
            <>
              <p className={v.verdict.label === "below base value" ? "text-up" : v.verdict.label === "above base value" ? "text-down" : "text-soft"}>{v.verdict.note}</p>
              <ScenarioBar s={v.scenarios} price={b.price} />
              <p className="text-[10px] text-muted">Intrinsic family ({v.families.intrinsic.methods} method{v.families.intrinsic.methods === 1 ? "" : "s"}): ₹{num(v.families.intrinsic.base)} base · relative family ({v.families.relative.methods}): ₹{num(v.families.relative.base)} base.</p>
            </>
          ) : <p className="text-amber-700">{v.insufficientReason} (minimum {MIN_METHODS})</p>}
          <table className="mt-2 w-full">
            <thead className="text-muted"><tr><th className="text-left">Method (₹ per share)</th><th className="text-right">Bear</th><th className="text-right">Base</th><th className="text-right">Bull</th><th className="pl-2 text-left">Basis and assumptions</th></tr></thead>
            <tbody>{v.methods.map((m) => <MethodRow key={m.id} m={m} />)}</tbody>
          </table>
          <ul className="mt-2 list-disc pl-4 text-[10px] text-muted">{v.assumptions.map((x, i) => <li key={i}>{x}</li>)}</ul>
          {b.entryRangeShown && a.entryRange && <p className="mt-1 text-[11px]">Accumulation range (research): ₹{num(a.entryRange.low)}–₹{num(a.entryRange.high)} · horizon {a.horizon}</p>}
        </section>
      )}
      {S.length > 0 && (
        <section className={`${card} overflow-x-auto`} data-testid="xi-fund-statements">
          <h2 className="mb-1 text-sm font-semibold text-sky-700">Financial statements (₹ crore; per share ₹)</h2>
          <table className="w-full min-w-[520px]">
            <thead className="text-muted"><tr><th className="text-left">Item</th>{S.map((r) => <th key={r.period} className="text-right">{r.period}<div className="font-normal text-[10px]">published {r.reportedAt}</div></th>)}</tr></thead>
            <tbody>
              <tr><td colSpan={S.length + 1} className="pt-1 font-semibold text-sky-700">Income statement</td></tr>
              {row("Revenue", (r) => r.income.revenue)}{row("EBITDA", (r) => r.income.ebitda)}{row("Operating profit (EBIT)", (r) => r.income.ebit)}{row("Net profit", (r) => r.income.netProfit)}{row("EPS", (r) => r.income.eps)}{row("Dividend per share", (r) => r.income.dps)}
              <tr><td colSpan={S.length + 1} className="pt-1 font-semibold text-sky-700">Balance sheet</td></tr>
              {row("Equity", (r) => r.balance.equity)}{row("Total debt", (r) => r.balance.totalDebt)}{row("Cash", (r) => r.balance.cash)}{row("Net debt", (r) => r.balance.netDebt)}{row("Working capital", (r) => r.balance.workingCapital)}{row("Book value per share", (r) => r.balance.bookValuePerShare)}
              <tr><td colSpan={S.length + 1} className="pt-1 font-semibold text-sky-700">Cash flow</td></tr>
              {row("Operating cash flow", (r) => r.cashFlow.operating)}{row("Capex", (r) => r.cashFlow.capex)}{row("Free cash flow", (r) => r.cashFlow.free, (x) => num(x), signCls)}
              <tr><td colSpan={S.length + 1} className="pt-1 font-semibold text-purple-700">Ratios</td></tr>
              {row("Revenue growth", (r) => r.ratios.revenueGrowth, (x) => pct(x), signCls)}{row("EPS growth", (r) => r.ratios.epsGrowth, (x) => pct(x), signCls)}
              {row("EBITDA margin", (r) => r.ratios.ebitdaMargin, (x) => pct(x))}{row("Net margin", (r) => r.ratios.netMargin, (x) => pct(x))}
              {row("ROE", (r) => r.ratios.roe, (x) => pct(x))}{row("ROCE", (r) => r.ratios.roce, (x) => pct(x))}
              {row("Debt / equity", (r) => r.ratios.debtToEquity)}{row("Interest coverage (×)", (r) => r.ratios.interestCoverage)}
            </tbody>
          </table>
          {a.multiples && <p className="mt-2 text-soft">Now: market cap ₹{num(a.multiples.marketCap, 0)} cr · EV ₹{num(a.multiples.ev, 0)} cr · P/E {num(a.multiples.pe, 1)} · P/B {num(a.multiples.pb, 1)} · EV/EBITDA {num(a.multiples.evEbitda, 1)} · PEG {num(a.multiples.peg)} · FCF yield {pct(a.multiples.fcfYield)} · dividend yield {pct(a.multiples.dividendYield)}</p>}
          {a.quality && a.quality.flags.length > 0 && <ul className="mt-1 list-disc pl-4 text-amber-700">{a.quality.flags.map((f, i) => <li key={i}>{f}</li>)}</ul>}
        </section>
      )}
      <section className="grid gap-3 lg:grid-cols-2">
        <section className={`${card} overflow-x-auto`} data-testid="xi-fund-peers">
          <h2 className="mb-1 text-sm font-semibold text-teal-700">Peer comparison</h2>
          {b.peers.length > 1 ? (
            <table className="w-full">
              <thead className="text-muted"><tr><th className="text-left">Company</th><th className="text-right">P/E</th><th className="text-right">P/B</th><th className="text-right">EV/EBITDA</th><th className="text-right">ROE</th><th className="text-right">Rev. growth</th><th className="text-right">D/E</th></tr></thead>
              <tbody>{b.peers.map((p) => (
                <tr key={p.symbol} className={`border-t border-line ${p.isSubject ? "bg-sky-500/5 font-medium" : ""}`}><td className="py-0.5">{p.symbol}<span className="text-[10px] text-muted"> {p.period}</span></td><td className="text-right">{num(p.pe, 1)}</td><td className="text-right">{num(p.pb, 1)}</td><td className="text-right">{num(p.evEbitda, 1)}</td><td className="text-right">{pct(p.roe)}</td><td className={`text-right ${signCls(p.revenueGrowth)}`}>{pct(p.revenueGrowth)}</td><td className="text-right">{num(p.debtToEquity)}</td></tr>
              ))}</tbody>
            </table>
          ) : <p className="text-amber-700">No usable imported peers in the same industry.</p>}
          {b.excludedPeers.length > 0 && <p className="mt-1 text-amber-700" data-testid="xi-fund-excluded-peers">Left out of the comparison: {b.excludedPeers.map((x) => `${x.symbol} (${x.reason})`).join(", ")}.</p>}
          {b.industry_ && <p className="mt-2"><span className="font-medium">Industry growth ({b.industry_.industry}):</span> <span className={signCls(b.industry_.revenueGrowth)}>{pct(b.industry_.revenueGrowth)}</span> revenue, median 3-year CAGR {pct(b.industry_.medianRevenueCagr3y)}. <span className="text-muted">{b.industry_.note}</span></p>}
        </section>
        <div className="space-y-3">
          {b.ownership && <Indicators title={`Ownership${b.ownership.asOf ? ` (as of ${b.ownership.asOf})` : ""}`} rows={b.ownership.indicators} testid="xi-fund-ownership" colour="text-teal-700" />}
          {b.governance.length > 0 && <Indicators title="Governance indicators" rows={b.governance} testid="xi-fund-governance" colour="text-amber-700" />}
        </div>
      </section>
      <section className={card} data-testid="xi-fund-announcements">
        <h2 className="mb-1 text-sm font-semibold text-sky-700">Corporate announcements</h2>
        {b.announcements.items.length ? (
          <ul>{b.announcements.items.map((x, i) => <li key={i} className="border-t border-line py-0.5"><span className="text-muted">{x.date}</span> <span className="rounded bg-slate-100 px-1 text-[10px]">{x.category}</span> {x.title} <span className="text-[10px] text-muted">({x.source})</span></li>)}</ul>
        ) : null}
        <p className={b.announcements.available ? "text-[10px] text-muted" : "text-amber-700"}>{b.announcements.note}</p>
      </section>
      <section className={card} data-testid="xi-fund-limitations">
        <h2 className="mb-1 text-sm font-semibold text-amber-700">Assumptions and limitations</h2>
        <ul className="list-disc pl-4 text-soft">{b.limitations.map((x, i) => <li key={i}>{x}</li>)}</ul>
        {a.invalidation.length > 0 && <p className="mt-1"><span className="font-medium">Thesis invalidation (fundamental):</span> <span className="text-soft">{a.invalidation.join("; ")}.</span></p>}
      </section>
      <p className="text-[10px] text-muted">
        {b.dataset ? `Statements: ${b.dataset.provider} (${b.dataset.source}), revision ${b.dataset.revision}, imported ${b.dataset.importedAt.slice(0, 10)}${b.dataset.license ? `, licence ${b.dataset.license}` : ""}. ` : "No fundamentals dataset covers this company. "}
        Generated {b.generatedAt} · {b.durationMs} ms · sources: {b.provenance.map((p) => `${p.source} (${p.freshness})`).join(", ")}
      </p>
    </div>
  );
}

/** XI.07 fundamental and valuation intelligence (owner only). Research only. */
export default async function FundamentalIntelligencePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await getSessionUser();
  if (!isAdmin(user)) notFound();
  const access = await agentAccess(user);
  if (access === "hidden") notFound();
  if (access !== "on") return <p className="rounded-xl border border-line bg-panel p-5 text-sm text-muted">{AGENTS_OFF}</p>;
  const sp = await searchParams;
  const picked = parsePicked(sp.symbol, ADMIN_MAX_PICK).filter((p) => !p.isIndex);
  const symbol = picked.length === 1 ? picked[0].symbol : "";
  let brief: FundamentalBrief | null = null;
  let error: string | null = null;
  let many: SummaryRow[] | null = null;
  if (picked.length > 1) {
    const owner = await ownerUserId();
    const res = await mapLimit(picked, 3, (p) => fundamentalResearch(owner?.id ?? user!.id, p.symbol), PAGE_BUDGET_MS);
    many = res.map((r, i) => (r.ok ? summary(picked[i].symbol, r.v) : summary(picked[i].symbol, null, r.error)));
  }
  if (symbol) {
    const owner = await ownerUserId();
    try {
      const r = await fundamentalResearch(owner?.id ?? user!.id, symbol);
      if ("error" in r) error = r.error;
      else brief = r;
    } catch (e) {
      error = (e as Error).message || "Research failed.";
    }
  }
  return (
    <div className="space-y-4" data-testid="xi-fundamentals">
      <header className="space-y-1">
        <div className="flex flex-wrap items-baseline gap-3">
          <h1 className="text-xl font-semibold">Fundamental and valuation intelligence</h1>
          <Link href="/agent/xintelligence" className="text-xs text-sky-600 underline">All agents →</Link>
          <Link href="/agent/xintelligence/technical" className="text-xs text-sky-600 underline">Multi-timeframe →</Link>
          <Link href="/ai-intelligence/investment" className="text-xs text-sky-600 underline">Investment AI →</Link>
        </div>
        <p className="text-sm text-muted">Statements, quality, valuation by several methods with bear, base and bull scenarios, peers, ownership and governance, from imported statements only. Fundamentals decide the thesis; technical analysis only sets timing. Research only: no order is placed.</p>
      </header>
      <form method="get" action="/agent/xintelligence/fundamentals" className="flex flex-wrap items-end gap-2 rounded-xl border border-line bg-panel p-3 text-xs" data-testid="xi-fund-form">
        <div className="flex flex-col gap-1">NSE stocks (choose an index, then its components)<InstrumentPicker mode="equity" max={ADMIN_MAX_PICK} defaultValue={picked.map((p) => p.value)} required testId="fund-picker" /></div>
        <button className="rounded bg-purple-600 px-3 py-1.5 font-medium text-white">Research</button>
        {picked.length > 0 && <Link href="/agent/xintelligence/fundamentals" className="rounded border border-line px-3 py-1.5">Clear</Link>}
      </form>
      {error && <p className="rounded-xl border border-rose-500/40 bg-rose-500/5 p-3 text-sm text-rose-600">{error}</p>}
      {many && <MultiResults rows={many} title="Fundamental research" />}
      {brief && <Brief b={brief} />}
    </div>
  );
}
