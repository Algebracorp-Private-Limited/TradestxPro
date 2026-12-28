import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getSessionUser } from "@/lib/auth";
import { isAdmin } from "@/lib/admin";
import { AGENTS_OFF, agentAccess } from "@/lib/agent/http";
import { ownerUserId } from "@/lib/agent/store";
import { crossAssetIntelligence, type CrossBrief } from "@/lib/intelligence/xi/cross-asset-server";
import { BASKET_MAX, type Relationship } from "@/lib/intelligence/xi/cross-asset";
import { card, num, Verification } from "@/components/intelligence/asset-brief";

import { InstrumentPicker } from "@/components/agent/instrument-picker";
export const maxDuration = 60;

export async function generateMetadata(): Promise<Metadata> {
  return (await agentAccess(await getSessionUser(), false)) === "on" ? { title: "Cross-asset intelligence", robots: { index: false, follow: false } } : {};
}

const STATUS: Record<string, { label: string; cls: string; box: string }> = {
  computed: { label: "Computed", cls: "text-up", box: "border-sky-500/30 bg-sky-500/5" },
  partial: { label: "Partial", cls: "text-amber-700", box: "border-amber-500/30 bg-amber-500/5" },
  unavailable: { label: "Inputs unavailable", cls: "text-muted", box: "border-line bg-panel" },
};
const TONE: Record<string, string> = { up: "text-up", down: "text-down", warn: "text-amber-700", info: "text-sky-700" };
/** Correlation heat: blue for positive, rose for negative, stronger with |ρ|. */
const heat = (c: number | null) => (c === null ? "bg-panel text-muted" : c >= 0.7 ? "bg-sky-600 text-white" : c >= 0.4 ? "bg-sky-300" : c >= 0.1 ? "bg-sky-100" : c > -0.1 ? "bg-panel" : c > -0.4 ? "bg-rose-100" : "bg-rose-300");

function Rel({ r }: { r: Relationship }) {
  const st = STATUS[r.status];
  return (
    <section className={`rounded-xl border p-3 text-xs ${st.box}`} data-testid={`xi-xa-${r.id}`}>
      <div className="flex flex-wrap items-baseline gap-2"><h2 className="text-sm font-semibold">{r.title}</h2><span className={`font-semibold ${st.cls}`}>{st.label}</span></div>
      <p className="text-muted">{r.question}</p>
      <p className="mt-1 font-medium text-purple-700">{r.conclusion}</p>
      {r.rows.length > 0 && <ul className="mt-1 space-y-0.5">{r.rows.map((x, i) => <li key={i}><span className="text-soft">{x.label}:</span> <span className={x.tone ? TONE[x.tone] : ""}>{x.value}</span></li>)}</ul>}
      {r.correlations.length > 0 && (
        <details className="mt-1"><summary className="cursor-pointer text-[11px] text-muted">Correlations ({r.correlations.length})</summary>
          <table className="mt-1 w-full"><thead className="text-muted"><tr><th className="text-left">Pair</th><th className="text-right">ρ</th><th className="text-right">First half</th><th className="text-right">Second half</th><th className="text-right">n</th><th className="pl-2 text-left">Stability</th></tr></thead>
            <tbody>{r.correlations.map((c, i) => <tr key={i} className="border-t border-line"><td>{c.a} / {c.b} <span className="text-muted">({c.window})</span></td><td className="text-right font-medium text-purple-700">{num(c.result.corr)}</td><td className="text-right">{num(c.result.firstHalf)}</td><td className="text-right">{num(c.result.secondHalf)}</td><td className="text-right">{c.result.n}</td><td className={`pl-2 ${c.result.stable === false ? "text-amber-700" : "text-soft"}`}>{c.result.stable === null ? "—" : c.result.stable ? "stable" : "unstable"}</td></tr>)}</tbody></table>
        </details>
      )}
      {r.unavailable.length > 0 && <ul className="mt-1 list-disc pl-4 text-[11px] text-amber-700">{r.unavailable.map((x, i) => <li key={i}>Needs: {x}</li>)}</ul>}
    </section>
  );
}

/** XI.14 cross-asset intelligence (owner only). Research only. */
export default async function CrossAssetPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await getSessionUser();
  if (!isAdmin(user)) notFound();
  const access = await agentAccess(user);
  if (access === "hidden") notFound();
  if (access !== "on") return <p className="rounded-xl border border-line bg-panel p-5 text-sm text-muted">{AGENTS_OFF}</p>;
  const sp = await searchParams;
  const focus = typeof sp.focus === "string" && /^[A-Z0-9&.-]{1,30}$/i.test(sp.focus.trim()) ? sp.focus.trim().toUpperCase() : "NIFTY";
  const basketRaw = typeof sp.basket === "string" ? sp.basket : "";
  const basket = basketRaw.toUpperCase().split(/[\s,]+/).filter((s) => /^[A-Z0-9&.-]{1,30}$/.test(s)).slice(0, BASKET_MAX);
  let b: CrossBrief | null = null;
  let error: string | null = null;
  if (sp.run === "1" || typeof sp.focus === "string") {
    try {
      const owner = await ownerUserId();
      b = await crossAssetIntelligence(owner?.id ?? user!.id, focus, basket);
    } catch (e) {
      error = (e as Error).message || "Research failed.";
    }
  }
  return (
    <div className="space-y-4" data-testid="xi-cross-asset">
      <header className="space-y-1">
        <div className="flex flex-wrap items-baseline gap-3">
          <h1 className="text-xl font-semibold">Cross-asset intelligence</h1>
          <Link href="/agent/xintelligence" className="text-xs text-sky-600 underline">All agents →</Link>
          <Link href="/agent/xintelligence/crypto" className="text-xs text-sky-600 underline">Crypto intelligence →</Link>
        </div>
        <p className="text-sm text-muted">Relationships across asset classes, computed from the platform&apos;s verified series. The page checks whether cash, futures and options agree, how broad the banking move is, where sector leadership is moving, and what the volatility regime means for option structures. It also compares crypto with equity risk and measures the portfolio&apos;s correlated exposures. Correlations describe their window only and are not predictive rules.</p>
      </header>
      <form method="get" action="/agent/xintelligence/cross-asset" className="flex flex-wrap items-end gap-2 rounded-xl border border-line bg-panel p-3 text-xs" data-testid="xi-xa-form">
        <div className="flex flex-col gap-1">Focus instrument<InstrumentPicker name="focus" mode="fo" multiple={false} defaultValue={[focus]} testId="xa-focus" /></div>
        <div className="flex flex-col gap-1">Basket (none chosen: open positions)<InstrumentPicker name="basket" mode="equity" max={BASKET_MAX} defaultValue={basket} testId="xa-basket" /></div>
        <input type="hidden" name="run" value="1" />
        <button className="rounded bg-purple-600 px-3 py-1.5 font-medium text-white">Analyse</button>
      </form>
      {error && <p className="rounded-xl border border-rose-500/40 bg-rose-500/5 p-3 text-sm text-rose-600">{error}</p>}
      {!b && !error && <p className={card}>Choose a focus instrument and, optionally, a basket, then Analyse.</p>}
      {b && (
        <div className="space-y-3">
          <Verification v={b.verification} testid="xi-xa-verification" />
          <div className="grid gap-3 lg:grid-cols-2">{b.relationships.map((r) => <Rel key={r.id} r={r} />)}</div>
          {b.matrix.symbols.length > 1 && (
            <section className={`${card} overflow-x-auto`} data-testid="xi-xa-matrix">
              <h2 className="mb-1 text-sm font-semibold text-purple-700">Correlation matrix (daily returns, 60 sessions)</h2>
              <table className="text-center"><thead><tr><th />{b.matrix.symbols.map((s) => <th key={s} className="px-1 text-[10px] text-muted">{s}</th>)}</tr></thead>
                <tbody>{b.matrix.symbols.map((s, i) => <tr key={s}><th className="pr-2 text-right text-[10px] text-muted">{s}</th>{b!.matrix.corr[i].map((c, j) => <td key={j} className={`h-7 w-14 border border-white ${heat(c)}`}>{num(c)}</td>)}</tr>)}</tbody></table>
            </section>
          )}
          <p className="text-[10px] text-muted">{b.note} Positioning and OI readings are inferences, not proof of who traded. Generated {b.generatedAt} · sources: {b.provenance.map((p) => `${p.source} (${p.freshness})`).join(", ")}</p>
        </div>
      )}
    </div>
  );
}
