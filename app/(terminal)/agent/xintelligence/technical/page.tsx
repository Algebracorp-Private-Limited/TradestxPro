import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getSessionUser } from "@/lib/auth";
import { isAdmin } from "@/lib/admin";
import { AGENTS_OFF, agentAccess } from "@/lib/agent/http";
import { ownerUserId } from "@/lib/agent/store";
import { technicalResearch, type TechnicalBrief } from "@/lib/intelligence/xi/mtf-server";
import { chooseFrames, GROUP_LABEL, HORIZONS, TIMEFRAMES, INDICATOR_CLASSES, MIN_GROUPS, MIN_SUPPORTING, MAX_OPPOSING, PROFILES, type FrameResult, type GroupVote, type Horizon, type Lean } from "@/lib/intelligence/xi/mtf";
import type { AssetClass } from "@/lib/intelligence/xi/types";

import { InstrumentPicker } from "@/components/agent/instrument-picker";
import { MultiResults } from "@/components/agent/multi-results";
import { mapLimit, parsePicked, type SummaryRow, ADMIN_MAX_PICK, PAGE_BUDGET_MS } from "@/lib/intelligence/xi/multi";
export const maxDuration = 300;

export async function generateMetadata(): Promise<Metadata> {
  return (await agentAccess(await getSessionUser(), false)) === "on" ? { title: "Multi-timeframe technical intelligence", robots: { index: false, follow: false } } : {};
}

const ASSETS: AssetClass[] = ["equity", "index"];
const LEAN: Record<Lean, string> = { bullish: "text-up", bearish: "text-down", neutral: "text-soft" };
const leanText = (l: Lean | null) => (l === null ? <span className="text-muted">not evaluated</span> : <span className={LEAN[l]}>{l}</span>);
const ROLE: Record<string, string> = { execution: "text-sky-700", confirmation: "text-teal-700", higher: "text-purple-700" };
const card = "rounded-xl border border-line bg-panel p-3 text-xs";
const when = (t: number, tf: string) => { const iso = new Date(t * 1000).toISOString(); return /[mh]$/.test(tf) ? `${iso.slice(0, 16).replace("T", " ")} UTC` : iso.slice(0, 10); };
const lvl = (x: unknown) => (typeof x === "number" ? x.toLocaleString("en-IN", { maximumFractionDigits: 2 }) : x === null || x === undefined ? "—" : String(x));

function Frames({ frames }: { frames: FrameResult[] }) {
  return (
    <section className={card} data-testid="xi-tech-frames">
      <h2 className="mb-1 text-sm font-semibold text-sky-700">Timeframes</h2>
      <table className="w-full">
        <thead className="text-muted"><tr><th className="text-left">Role</th><th className="text-left">Frame</th><th className="text-left">Source</th><th className="text-right">Completed bars</th><th className="text-right">Last completed bar</th></tr></thead>
        <tbody>
          {frames.map((f) => (
            <tr key={f.tf + f.role} className="border-t border-line">
              <td className={`py-0.5 font-medium ${ROLE[f.role]}`}>{f.role}</td>
              <td>{f.tf}</td>
              <td className="text-soft">{f.analysis ? f.source : <span className="text-amber-700">{f.unavailable}</span>}</td>
              <td className="text-right">{f.analysis?.bars ?? "—"}</td>
              <td className="text-right">{f.analysis ? when(f.analysis.asOf, f.tf) : "—"}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="mt-1 text-[10px] text-muted">Only completed bars are read; a bar still forming is left out, so readings do not repaint.</p>
    </section>
  );
}

function Vote({ v }: { v: GroupVote }) {
  return (
    <li className="border-t border-line py-1.5">
      <div className="flex flex-wrap items-baseline gap-2">
        <span className="font-medium">{v.label}</span>
        {v.tf && <span className="text-muted">{v.tf}</span>}
        {!v.directional && <span className="rounded bg-slate-100 px-1 text-[10px] text-muted">context, no vote</span>}
        <span className="ml-auto">{leanText(v.lean)}</span>
      </div>
      <p className="text-[11px] text-muted">{v.note}</p>
      {v.supporting.length > 0 && <ul className="mt-0.5 list-disc pl-4 text-[11px] text-soft">{v.supporting.map((x, i) => <li key={i}><span className="text-up">+</span> {x}</li>)}</ul>}
      {v.contradicting.length > 0 && <ul className="mt-0.5 list-disc pl-4 text-[11px] text-soft">{v.contradicting.map((x, i) => <li key={i}><span className="text-down">−</span> {x}</li>)}</ul>}
    </li>
  );
}

function Brief({ b }: { b: TechnicalBrief }) {
  const q = b.qualification;
  const tone = q.status === "qualified" ? (q.direction === "bullish" ? "border-emerald-500/40 bg-emerald-500/5" : "border-rose-500/40 bg-rose-500/5") : "border-amber-500/40 bg-amber-500/5";
  const exec = b.frames.find((f) => f.role === "execution");
  return (
    <div className="space-y-3">
      {(b.verification.blocking.length > 0 || b.verification.warnings.length > 0) && (
        <section className="rounded-xl border border-amber-500/40 bg-amber-500/5 p-3 text-xs" data-testid="xi-tech-verification">
          {b.verification.blocking.map((x, i) => <p key={i} className="text-rose-600">✕ {x}</p>)}
          {b.verification.warnings.map((x, i) => <p key={i} className="text-amber-700">! {x}</p>)}
        </section>
      )}
      <section className={`rounded-xl border p-4 ${tone}`} data-testid="xi-tech-qualification">
        <p className="text-[11px] uppercase tracking-wide text-muted">{b.instrument?.name ?? b.instrument?.symbol} · {b.profile.label} profile</p>
        <p className={`text-xl font-semibold ${q.status === "qualified" ? LEAN[q.direction!] : "text-amber-700"}`}>
          {q.status === "qualified" ? `Directional setup qualified: ${q.direction}` : q.status === "insufficient" ? "Insufficient evidence" : "Not qualified"}
        </p>
        <p className="mt-1 text-xs text-soft">{q.summary}</p>
        {q.unmet.length > 0 && <ul className="mt-1 list-disc pl-4 text-xs text-amber-800">{q.unmet.map((u, i) => <li key={i}>{u}</li>)}</ul>}
        <p className="mt-2 text-[10px] text-muted">Rule: at least {MIN_GROUPS} independent directional groups evaluated, at least {MIN_SUPPORTING} agreeing, at most {MAX_OPPOSING} opposing, and the higher timeframes not opposing. Correlated indicators give one vote per group. Research only: no entry, stop or target is shown and no order is placed.</p>
      </section>

      <Frames frames={b.frames} />

      <section className={card} data-testid="xi-tech-groups">
        <h2 className="text-sm font-semibold text-purple-700">Independent evidence groups</h2>
        <ul>{b.votes.map((v) => <Vote key={v.group} v={v} />)}</ul>
      </section>

      {b.frames.filter((f) => f.analysis).map((f) => (
        <section key={f.tf + f.role} className={card} data-testid={`xi-tech-frame-${f.tf}`}>
          <h2 className={`mb-1 text-sm font-semibold ${ROLE[f.role]}`}>{f.tf} · {f.role} · as of {when(f.analysis!.asOf, f.tf)} · {f.source}</h2>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px]">
              <thead className="text-muted"><tr><th className="text-left">Group</th><th className="text-left">Indicator</th><th className="text-left">Value</th><th className="text-left">Reading</th><th className="text-left">Why</th></tr></thead>
              <tbody>
                {f.analysis!.readings.map((r) => (
                  <tr key={r.id} className="border-t border-line align-top">
                    <td className="py-0.5 text-muted">{GROUP_LABEL[r.group]}</td>
                    <td className="font-medium" title={r.classes.join(", ")}>{r.name}<span className="block text-[10px] font-normal text-muted">{r.classes.join(" · ")}</span></td>
                    <td className="text-sky-700">{r.value}</td>
                    <td>{leanText(r.lean)}</td>
                    <td className="text-soft">{r.note}{r.limitation && <span className="block text-[10px] text-amber-700">{r.limitation}</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {f.role === "execution" && f.analysis!.levels.length > 0 && (
            <div className="mt-2" data-testid="xi-tech-levels">
              <h3 className="font-semibold text-teal-700">Structure levels</h3>
              <ul>{f.analysis!.levels.map((l, i) => <li key={i} className="border-t border-line py-0.5"><span className="font-medium">{l.kind}</span> <span className="text-sky-700">{lvl(l.price)}</span> <span className="text-muted">{l.note}</span></li>)}</ul>
            </div>
          )}
        </section>
      ))}

      <section className="grid gap-3 lg:grid-cols-2">
        <section className={card} data-testid="xi-tech-patterns">
          <h2 className="mb-1 text-sm font-semibold text-purple-700">Chart and candlestick patterns ({exec?.tf})</h2>
          {b.patterns.available ? (
            b.patterns.rows.length === 0 ? <p className="text-muted">No pattern detected in the last 20 completed bars.</p> : (
              <table className="w-full">
                <thead className="text-muted"><tr><th className="text-left">Pattern</th><th className="text-left">Status</th><th className="text-left">Detected</th><th className="text-right">Confirms</th><th className="text-right">Invalidates</th></tr></thead>
                <tbody>{b.patterns.rows.map((p, i) => (
                  <tr key={i} className="border-t border-line">
                    <td className="py-0.5"><span className={/bull/i.test(p.direction) ? "text-up" : /bear/i.test(p.direction) ? "text-down" : ""}>{p.pattern}</span></td>
                    <td className={p.status === "confirmed" ? "text-up" : p.status === "failed" ? "text-down" : "text-amber-700"}>{p.status}</td>
                    <td>{p.detected}</td><td className="text-right">{lvl(p.confirmation)}</td><td className="text-right">{lvl(p.invalidation)}</td>
                  </tr>
                ))}</tbody>
              </table>
            )
          ) : <p className="text-amber-700">Not evaluated: {b.patterns.reason}</p>}
          <p className="mt-1 text-[10px] text-muted">Detections come from the validated pattern engines (B.17, B.18); none is invented here. Each is reported at the bar its last swing was confirmed. On XChart they are drawn by XPattern AutoDraw when its overlay is switched on (off by default), with the formation and confirmation candles and an ⓘ explanation.</p>
        </section>
        <section className={card} data-testid="xi-tech-classes">
          <h2 className="mb-1 text-sm font-semibold text-teal-700">Indicator classification</h2>
          <ul>{INDICATOR_CLASSES.map((k) => <li key={k} className="border-t border-line py-0.5"><span className="font-medium">{k}:</span> <span className="text-soft">{b.classes[k].join(", ") || "—"}</span></li>)}</ul>
          {b.fundamentals && <p className={`mt-2 ${b.fundamentals.available ? "text-soft" : "text-amber-700"}`}>Fundamentals: {b.fundamentals.note}</p>}
        </section>
      </section>
      <p className="text-[10px] text-muted">Generated {b.generatedAt} · {b.durationMs} ms · sources: {b.provenance.map((p) => `${p.source} (${p.freshness})`).join(", ") || "—"}</p>
    </div>
  );
}

/** XI.06 multi-timeframe technical intelligence (owner only). Research only. */
export default async function TechnicalIntelligencePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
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
  const horizon = (HORIZONS as string[]).includes(String(sp.horizon)) ? (sp.horizon as Horizon) : "swing";
  const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) || null;
  const choice = { exec: one(sp.exec), confirm: one(sp.confirm), higher: one(sp.higher) };
  const frames = chooseFrames(horizon, choice);
  const profile = "error" in frames ? undefined : frames.profile;
  const frameParams = Object.fromEntries(Object.entries(choice).filter(([, v]) => v)) as Record<string, string>;
  let brief: TechnicalBrief | null = null;
  let error: string | null = null;
  let many: SummaryRow[] | null = null;
  if ("error" in frames) error = frames.error;
  else if (picked.length > 1) {
    const owner = await ownerUserId();
    const res = await mapLimit(picked, 3, (p) => technicalResearch(owner?.id ?? user!.id, { symbol: p.symbol, assetClass: assetOf(p) }, horizon, undefined, profile), PAGE_BUDGET_MS);
    many = res.map((r, i) => {
      const p = picked[i];
      const href = `/agent/xintelligence/technical?${new URLSearchParams({ symbol: p.value, horizon, ...frameParams })}`;
      if (!r.ok) return { symbol: p.value.replace(/^IDX:/, ""), status: "error", tone: "muted", href, error: r.error } satisfies SummaryRow;
      const q = r.v.qualification;
      return {
        symbol: p.value.replace(/^IDX:/, ""), status: `${q.status}${q.direction ? ` · ${q.direction}` : ""}`,
        tone: q.status === "qualified" ? (q.direction === "bearish" ? "down" : "up") : q.status === "insufficient" ? "muted" : "warn",
        side: q.status === "qualified" ? (q.direction === "bearish" ? "SELL" : "BUY") : null,
        note: q.summary, href,
      } satisfies SummaryRow;
    });
  }
  if (symbol && !("error" in frames)) {
    const owner = await ownerUserId();
    try {
      brief = await technicalResearch(owner?.id ?? user!.id, { symbol, assetClass: asset }, horizon, undefined, profile);
    } catch (e) {
      error = (e as Error).message || "Research failed.";
    }
  }
  const sel = "rounded border border-line bg-panel px-2 py-1 text-xs";
  return (
    <div className="space-y-4" data-testid="xi-technical">
      <header className="space-y-1">
        <div className="flex flex-wrap items-baseline gap-3">
          <h1 className="text-xl font-semibold">Multi-timeframe technical intelligence</h1>
          <Link href="/agent/xintelligence" className="text-xs text-sky-600 underline">All agents →</Link>
          <Link href="/agent/xintelligence/market" className="text-xs text-sky-600 underline">Market intelligence →</Link>
        </div>
        <p className="text-sm text-muted">Separate research profiles for each horizon: an execution frame, its confirmation frames and a higher frame. Indicators are grouped into independent evidence families, and a direction qualifies only when at least {MIN_GROUPS} groups were evaluated. A count of groups, not a probability of profit. Research only: no order is placed.</p>
      </header>
      <form method="get" action="/agent/xintelligence/technical" className="flex flex-wrap items-end gap-2 rounded-xl border border-line bg-panel p-3 text-xs" data-testid="xi-tech-form">
        <div className="flex flex-col gap-1">Index or its stocks<InstrumentPicker mode="equity" indexSelectable max={ADMIN_MAX_PICK} defaultValue={picked.map((p) => p.value)} required testId="tech-picker" /></div>
        <label className="flex flex-col gap-1">Horizon<select name="horizon" defaultValue={horizon} className={sel}>{HORIZONS.map((h) => <option key={h} value={h}>{PROFILES[h].label}</option>)}</select></label>
        {([["exec", "Execution timeframe", "execution"], ["confirm", "Confirmation timeframe", "confirmation"], ["higher", "Higher timeframe", "higher"]] as const).map(([name, label, role]) => (
          <label key={name} className="flex flex-col gap-1">{label}
            <select name={name} defaultValue={choice[name] ?? ""} className={sel} aria-label={label} data-testid={`tech-tf-${name}`}>
              <option value="">Horizon default ({PROFILES[horizon].frames.filter((f) => f.role === role).map((f) => f.tf).join(", ") || "none"})</option>
              {name === "confirm" && <option value="none">None</option>}
              {TIMEFRAMES.map((tf) => <option key={tf} value={tf}>{tf}</option>)}
            </select>
          </label>
        ))}
        <button className="rounded bg-purple-600 px-3 py-1.5 font-medium text-white">Research</button>
        {picked.length > 0 && <Link href="/agent/xintelligence/technical" className="rounded border border-line px-3 py-1.5">Clear</Link>}
      </form>
      {error && <p className="rounded-xl border border-rose-500/40 bg-rose-500/5 p-3 text-sm text-rose-600">{error}</p>}
      <p className="text-[11px] text-muted">Tick the index itself for the index, or tick its components for each stock (as many as you like: a large selection runs until the time budget and lists any it did not reach). Commodities, forex and crypto have their own pages.</p>
      {profile && profile !== PROFILES[horizon] && <p className="text-[11px] text-purple-700" data-testid="tech-custom-frames">{profile.note}</p>}
      {many && <MultiResults rows={many} title={`Multi-timeframe research (${PROFILES[horizon].label}${profile && profile !== PROFILES[horizon] ? `, ${profile.frames.map((f) => f.tf).join(" → ")}` : ""})`} />}
      {brief && <Brief b={brief} />}
      <section className={card} data-testid="xi-tech-profiles">
        <h2 className="mb-1 text-sm font-semibold text-sky-700">Research profiles</h2>
        <table className="w-full">
          <thead className="text-muted"><tr><th className="text-left">Horizon</th><th className="text-left">Execution</th><th className="text-left">Confirmation</th><th className="text-left">Higher</th><th className="text-left">Note</th></tr></thead>
          <tbody>{HORIZONS.map((h) => { const p = PROFILES[h]; const by = (r: string) => p.frames.filter((f) => f.role === r).map((f) => f.tf).join(", "); return (
            <tr key={h} className="border-t border-line"><td className="py-0.5 font-medium">{p.label}</td><td>{by("execution")}</td><td>{by("confirmation")}</td><td>{by("higher")}</td><td className="text-muted">{p.note}</td></tr>
          ); })}</tbody>
        </table>
      </section>
    </div>
  );
}
