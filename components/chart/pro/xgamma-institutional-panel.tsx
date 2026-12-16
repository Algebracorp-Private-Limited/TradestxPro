"use client";

import { useEffect, useMemo, useState } from "react";
import { chainFromAnalyze, fmtInr, GREEK_KINDS, kindInfo, SIGN_SCENARIOS, type AnalyzeResponse, type GammaChain, type GreekKind } from "@/lib/xchart-pro/gamma/exposure";
import { checkPositions, MAX_EXPIRIES, positionExposure, profileComparison, scenarioTotal, strikeAggregate, termStructure, type PositionLeg } from "@/lib/xchart-pro/gamma/institutional";

const KEY = "txp.xpro.gammaPositions.v1";
const MOD = "bg-[#8B5CF6]/[0.07]";
type Resp = AnalyzeResponse & { expiries?: string[] };
const pct = (v: number) => `${(v * 100).toFixed(v >= 0.995 || v < 0.1 ? 1 : 0)}%`;
const inr = (v: number | null | undefined) => (v === null || v === undefined || !Number.isFinite(v) ? "—" : fmtInr(v));

function chainOf(d: Resp): GammaChain | null {
  const t = Date.parse(d.provenance?.receivedAt ?? "") || Date.parse(d.provenance?.exchangeTime ?? "");
  return Number.isFinite(t) ? chainFromAnalyze(d, Math.floor(t / 1000)) : null;
}

/** The underlying's chains for up to MAX_EXPIRIES expiries (one analyze request per expiry). */
function useChains(underlying: string | null) {
  const [state, setState] = useState<{ key: string; chains: GammaChain[]; lotSize: number | null; failed: string[]; error: string | null } | null>(null);
  useEffect(() => {
    if (!underlying || state?.key === underlying) return;
    let gone = false;
    const base = `/api/intelligence/option-chain/analyze?u=${encodeURIComponent(underlying)}`;
    const get = (u: string) => fetch(u).then(async (r) => { const j = await r.json().catch(() => ({})); if (!r.ok || j.ok === false) throw new Error(j.error ?? "Unavailable right now."); return j as Resp; });
    (async () => {
      try {
        const first = await get(base);
        const want = [...new Set(first.expiries ?? [first.expiry])].sort().slice(0, MAX_EXPIRIES);
        const rest = await Promise.all(want.filter((e) => e !== first.expiry).map((e) => get(`${base}&expiry=${e}`).then((d) => ({ e, d }), () => ({ e, d: null }))));
        const all = [{ e: first.expiry, d: first as Resp | null }, ...rest];
        const chains = all.flatMap((x) => { const c = x.d ? chainOf(x.d) : null; return c && c.expiry === x.e ? [c] : []; });
        if (!gone) setState({ key: underlying, chains, lotSize: first.lotSize, failed: all.filter((x) => !x.d).map((x) => x.e), error: null });
      } catch (e) {
        if (!gone) setState({ key: underlying, chains: [], lotSize: null, failed: [], error: (e as Error).message });
      }
    })();
    return () => { gone = true; };
  }, [underlying, state?.key]);
  const cur = underlying && state?.key === underlying ? state : null;
  return { chains: cur?.chains ?? [], lotSize: cur?.lotSize ?? null, failed: cur?.failed ?? [], error: cur?.error ?? null, loading: !!underlying && !cur };
}

/** The user's entered positions (this browser only), validated on load. */
function usePositions() {
  const [list, setList] = useState<PositionLeg[]>([]);
  useEffect(() => {
    let raw: unknown = [];
    try { raw = JSON.parse(localStorage.getItem(KEY) ?? "[]"); } catch {}
    const c = checkPositions(raw);
    Promise.resolve().then(() => setList(c.ok ? c.list : []));
  }, []);
  const persist = (next: PositionLeg[]) => { setList(next); try { localStorage.setItem(KEY, JSON.stringify(next)); } catch {} };
  return { list, persist };
}

function Profile({ points }: { points: { spot: number; position: number; market: number | null }[] }) {
  const W = 600, H = 150, pad = 6;
  const x0 = points[0].spot, x1 = points[points.length - 1].spot;
  const line = (vals: number[]) => {
    const m = Math.max(...vals.map(Math.abs)) || 1;
    return vals.map((v, i) => `${(pad + ((points[i].spot - x0) / (x1 - x0)) * (W - 2 * pad)).toFixed(1)},${(H / 2 - (v / m) * (H / 2 - pad)).toFixed(1)}`).join(" ");
  };
  const mk = points.every((p) => p.market !== null) ? line(points.map((p) => p.market!)) : null;
  return (
    <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="h-36 w-full" role="img" aria-label="Spot profile of your positions and of the modelled market, each scaled to its own maximum">
      <line x1={pad} x2={W - pad} y1={H / 2} y2={H / 2} stroke="currentColor" strokeOpacity={0.2} />
      <line x1={W / 2} x2={W / 2} y1={pad} y2={H - pad} stroke="currentColor" strokeOpacity={0.2} strokeDasharray="3 3" />
      {mk && <polyline points={mk} fill="none" stroke="#8B5CF6" strokeWidth={1.5} strokeDasharray="5 3" vectorEffect="non-scaling-stroke" />}
      <polyline points={line(points.map((p) => p.position))} fill="none" stroke="var(--color-accent, #3b82f6)" strokeWidth={2} vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

/** XGamma Institutional (B.64): modelled exposure across expiries, sign sensitivity, strike totals and your positions. */
export function XGammaInstitutionalPanel({ underlying, unavailable, onClose }: { underlying: string | null; unavailable: string | null; onClose(): void }) {
  const [kind, setKind] = useState<GreekKind>("gamma");
  const [scenario, setScenario] = useState("unsigned");
  const [form, setForm] = useState<{ expiry: string; strike: string; right: "CE" | "PE"; lots: string }>({ expiry: "", strike: "", right: "CE", lots: "-1" });
  const [msg, setMsg] = useState<string | null>(null);
  const { chains, lotSize, failed, error, loading } = useChains(unavailable ? null : underlying);
  const pos = usePositions();
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  const sc = SIGN_SCENARIOS.find((s) => s.id === scenario) ?? SIGN_SCENARIOS[0];
  const info = kindInfo(kind);
  const ts = useMemo(() => (chains.length ? termStructure(chains, { rollOffKind: kind }) : null), [chains, kind]);
  const t = ts?.status === "ok" ? ts.value : null;
  const strikes = useMemo(() => {
    const all = strikeAggregate(chains, kind, sc.sign);
    return [...all].sort((a, b) => Math.abs(b.total) - Math.abs(a.total)).slice(0, 12).sort((a, b) => a.strike - b.strike);
  }, [chains, kind, sc]);
  const mine = useMemo(() => pos.list.filter((p) => chains.some((c) => c.expiry === p.expiry)), [pos.list, chains]);
  const rep = useMemo(() => positionExposure(mine, chains), [mine, chains]);
  const prof = useMemo(() => (mine.length && chains.length ? profileComparison(mine, chains, kind, { sign: sc.sign }) : null), [mine, chains, kind, sc]);
  const fx = form.expiry || chains[0]?.expiry || "";
  const fChain = chains.find((c) => c.expiry === fx);
  const fStrikes = fChain ? fChain.rows.filter((r) => (form.right === "CE" ? r.ce : r.pe)).map((r) => r.strike) : [];
  const spot = chains[0]?.spot ?? null;
  const atm = spot && fStrikes.length ? fStrikes.reduce((a, b) => (Math.abs(b - spot) < Math.abs(a - spot) ? b : a)) : null;
  const add = () => {
    const lots = Number(form.lots), strike = Number(form.strike || atm);
    if (!lotSize) return setMsg("The chain has no lot size, so lots cannot be converted to a quantity.");
    if (!Number.isInteger(lots) || lots === 0 || Math.abs(lots) > 10_000) return setMsg("Lots must be a non-zero whole number (negative for a short position).");
    const c = checkPositions([...pos.list, { expiry: fx, strike, right: form.right, qty: lots * lotSize }]);
    if (!c.ok) return setMsg(`Not added: ${c.error}`);
    pos.persist(c.list); setMsg(null);
  };
  const sel = "h-7 rounded-md border border-line bg-panel-2 px-1.5 text-xs";
  const btn = "h-7 rounded-md border border-line px-2.5 hover:border-accent disabled:opacity-40";
  const market = t?.aggregate[kind] ? scenarioTotal(t.aggregate[kind]!, sc.sign) : null;
  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/60 p-2 sm:p-4" onClick={onClose}>
      <div role="dialog" aria-modal="true" aria-label="XGamma Institutional" data-testid="xgamma-inst-panel" onClick={(e) => e.stopPropagation()}
        className="flex max-h-[92vh] w-full max-w-6xl flex-col overflow-hidden rounded-2xl border border-line bg-panel shadow-2xl">
        <div className="flex items-start gap-3 border-b border-line px-4 py-3">
          <div className="min-w-0 flex-1">
            <h2 className="text-base font-semibold"><span style={{ color: "#8B5CF6" }}>XGamma</span> Institutional{t ? <span className="ml-2 text-sm font-normal text-muted">{t.underlying} · {t.rows.length} expir{t.rows.length === 1 ? "y" : "ies"}</span> : null}</h2>
            <p className="text-xs text-muted">Modelled exposure across expiries under every sign assumption, and your own positions beside it.</p>
          </div>
          <button onClick={onClose} aria-label="Close" className="grid h-8 w-8 place-items-center rounded-md text-muted hover:bg-white/[0.06] hover:text-white">✕</button>
        </div>
        <div className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-2 text-xs text-muted">
          <label className="inline-flex items-center gap-1">Greek
            <select aria-label="Greek" className={sel} value={kind} onChange={(e) => setKind(e.target.value as GreekKind)}>{GREEK_KINDS.map((k) => <option key={k.id} value={k.id}>{k.label} ({k.short})</option>)}</select>
          </label>
          <label className="inline-flex items-center gap-1">Sign scenario
            <select aria-label="Sign scenario" className={sel} value={scenario} onChange={(e) => setScenario(e.target.value)}>{SIGN_SCENARIOS.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}</select>
          </label>
          <span className="text-muted">Units: {info.unit}</span>
        </div>
        <div className="min-h-0 flex-1 space-y-3 overflow-auto p-4 text-xs">
          {unavailable ? <p data-testid="xgamma-inst-unavailable" className="text-soft">{unavailable}</p>
            : !underlying ? <p data-testid="xgamma-inst-unavailable" className="text-soft">Open an F&amp;O underlying to see its modelled exposure.</p>
              : error ? <p data-testid="xgamma-inst-unavailable" className="text-down">{error}</p>
                : loading ? <p className="text-muted">Loading the option chain for each expiry…</p>
                  : !t ? <p data-testid="xgamma-inst-unavailable" className="text-soft">{ts && ts.status !== "ok" ? ts.reason : "No usable expiry."}</p>
                    : (<>
                      <section data-testid="xgamma-inst-term" className={`space-y-1 rounded-md border border-[#8B5CF6]/40 p-2 ${MOD}`}>
                        <div className="font-medium">Term structure: modelled {info.label.toLowerCase()} by expiry <span className="font-normal text-muted">· unsigned call and put parts; each Greek keeps its own sign</span></div>
                        <div className="overflow-x-auto">
                          <table className="w-full min-w-[720px] whitespace-nowrap text-xs">
                            <thead><tr className="text-left text-muted"><th className="py-1 pr-2 font-normal">Expiry</th><th className="px-2 text-right font-normal">Days</th><th className="px-2 text-right font-normal">OI with Greeks</th><th className="px-2 text-right font-normal">Calls</th><th className="px-2 text-right font-normal">Puts</th><th className="px-2 text-right font-normal">{sc.id === "unsigned" ? "Unsigned total" : "Scenario total"}</th><th className="px-2 text-right font-normal">Share of |exposure|</th><th className="px-2 text-right font-normal">Cumulative</th></tr></thead>
                            <tbody>
                              {t.rows.map((r, i) => { const c = r.components[kind]; return (
                                <tr key={r.expiry} className="border-t border-line"><td className="py-0.5 pr-2">{r.expiry}</td><td className="px-2 text-right tabular-nums">{r.days.toFixed(1)}</td><td className="px-2 text-right tabular-nums">{pct(r.coverage)}</td><td className="px-2 text-right tabular-nums">{inr(c?.call)}</td><td className="px-2 text-right tabular-nums">{inr(c?.put)}</td><td className="px-2 text-right tabular-nums">{c ? inr(scenarioTotal(c, sc.sign)) : "—"}</td><td className="px-2 text-right tabular-nums">{pct(t.rollOff[i].share)}</td><td className="px-2 text-right tabular-nums">{pct(t.rollOff[i].cumulative)}</td></tr>
                              ); })}
                              <tr className="border-t border-line font-medium"><td className="py-0.5 pr-2">All expiries</td><td /><td /><td className="px-2 text-right tabular-nums">{inr(t.aggregate[kind]?.call)}</td><td className="px-2 text-right tabular-nums">{inr(t.aggregate[kind]?.put)}</td><td className="px-2 text-right tabular-nums">{inr(market)}</td><td /><td /></tr>
                            </tbody>
                          </table>
                        </div>
                        {(t.skipped.length > 0 || failed.length > 0) && <p className="text-muted">Not included: {[...failed.map((e) => `${e} (could not be loaded)`), ...t.skipped.map((s) => `${s.expiry} (${s.reason})`)].join("; ")}.</p>}
                      </section>
                      <section data-testid="xgamma-inst-sensitivity" className="space-y-1">
                        <div className="font-medium">Sign sensitivity: all expiries under each assumption about the side opposite public OI</div>
                        <div className="overflow-x-auto">
                          <table className="w-full min-w-[760px] whitespace-nowrap text-xs">
                            <thead><tr className="text-left text-muted"><th className="py-1 pr-2 font-normal">Greek</th>{SIGN_SCENARIOS.map((s) => <th key={s.id} className="px-2 text-right font-normal">{s.label.replace("Scenario: opposite side ", "Opposite side ")}</th>)}<th className="px-2 text-right font-normal">Sign of total</th></tr></thead>
                            <tbody>{t.sensitivity.map((s) => (
                              <tr key={s.kind} className={`border-t border-line ${s.kind === kind ? "font-medium" : ""}`}><td className="py-0.5 pr-2">{kindInfo(s.kind).short}</td>{s.scenarios.map((x) => <td key={x.id} className="px-2 text-right tabular-nums">{inr(x.total)}</td>)}<td className={`px-2 text-right ${s.signDependent ? "text-gold" : "text-muted"}`}>{s.signDependent ? "depends on the assumption" : "same in every scenario"}</td></tr>
                            ))}</tbody>
                          </table>
                        </div>
                        <p className="text-muted">Every signed figure is s<sub>call</sub>·calls + s<sub>put</sub>·puts for an assumed s = ±1. Where the sign depends on the assumption, the model cannot say which side of zero the market is on.</p>
                      </section>
                      <section data-testid="xgamma-inst-strikes" className="space-y-1">
                        <div className="font-medium">Largest strikes across expiries <span className="font-normal text-muted">· {info.short}, {sc.label.toLowerCase()}</span></div>
                        <div className="overflow-x-auto">
                          <table className="w-full min-w-[640px] whitespace-nowrap text-xs">
                            <thead><tr className="text-left text-muted"><th className="py-1 pr-2 font-normal">Strike</th>{t.rows.map((r) => <th key={r.expiry} className="px-2 text-right font-normal">{r.expiry}</th>)}<th className="px-2 text-right font-normal">Total</th></tr></thead>
                            <tbody>{strikes.map((a) => (
                              <tr key={a.strike} className="border-t border-line"><td className="py-0.5 pr-2 tabular-nums">{a.strike}</td>{t.rows.map((r) => <td key={r.expiry} className="px-2 text-right tabular-nums">{a.byExpiry[r.expiry] ? inr(a.byExpiry[r.expiry]) : "—"}</td>)}<td className="px-2 text-right font-medium tabular-nums">{inr(a.total)}</td></tr>
                            ))}</tbody>
                          </table>
                        </div>
                      </section>
                      <section data-testid="xgamma-inst-positions" className="space-y-1.5 rounded-md border border-line p-2">
                        <div className="font-medium">Your positions beside the modelled market <span className="font-normal text-muted">· entered by you; stored in this browser only; nothing is sent to a broker</span></div>
                        <div className="flex flex-wrap items-center gap-2 text-muted">
                          <select aria-label="Position expiry" className={sel} value={fx} onChange={(e) => setForm({ ...form, expiry: e.target.value, strike: "" })}>{t.rows.map((r) => <option key={r.expiry} value={r.expiry}>{r.expiry}</option>)}</select>
                          <select aria-label="Position strike" className={sel} value={form.strike || String(atm ?? "")} onChange={(e) => setForm({ ...form, strike: e.target.value })}>{fStrikes.map((k) => <option key={k} value={k}>{k}</option>)}</select>
                          <select aria-label="Position right" className={sel} value={form.right} onChange={(e) => setForm({ ...form, right: e.target.value as "CE" | "PE", strike: "" })}><option value="CE">Call</option><option value="PE">Put</option></select>
                          <label className="inline-flex items-center gap-1">Lots<input aria-label="Lots" inputMode="numeric" className={`${sel} w-16`} value={form.lots} onChange={(e) => setForm({ ...form, lots: e.target.value })} /></label>
                          <span>× lot {lotSize ?? "—"} (negative = short)</span>
                          <button className={btn} onClick={add}>Add position</button>
                          <button className={btn} onClick={() => pos.persist([])} disabled={!pos.list.length}>Clear all</button>
                        </div>
                        {!mine.length ? <p className="text-soft">No positions for the loaded expiries. Add one to see its Greeks beside the market.</p> : (<>
                          <div className="overflow-x-auto">
                            <table className="w-full min-w-[860px] whitespace-nowrap text-xs">
                              <thead><tr className="text-left text-muted"><th className="py-1 pr-2 font-normal">Contract</th><th className="px-2 text-right font-normal">Quantity</th><th className="px-2 text-right font-normal">Share of OI</th>{GREEK_KINDS.map((k) => <th key={k.id} className="px-2 text-right font-normal">{k.short}</th>)}<th className="px-2 font-normal">Greeks</th><th /></tr></thead>
                              <tbody>
                                {rep.rows.map((r, i) => (
                                  <tr key={i} className="border-t border-line"><td className="py-0.5 pr-2">{r.expiry} {r.strike} {r.right}</td><td className="px-2 text-right tabular-nums">{r.qty.toLocaleString("en-IN")}</td><td className="px-2 text-right tabular-nums">{r.oiShare === null ? "—" : `${(r.oiShare * 100).toFixed(2)}%`}</td>
                                    {GREEK_KINDS.map((k) => <td key={k.id} className="px-2 text-right tabular-nums">{inr(r.exposure?.[k.id])}</td>)}
                                    <td className="px-2 text-muted">{r.issue ?? (r.greeks?.source === "broker" ? "broker" : "model")}</td>
                                    <td><button aria-label={`Remove ${r.expiry} ${r.strike} ${r.right}`} className="px-1 text-muted hover:text-down" onClick={() => pos.persist(pos.list.filter((p) => p !== mine[i]))}>✕</button></td></tr>
                                ))}
                                <tr className="border-t border-line font-medium"><td className="py-0.5 pr-2">Your total ({rep.priced} priced)</td><td /><td />{GREEK_KINDS.map((k) => <td key={k.id} className="px-2 text-right tabular-nums">{inr(rep.totals[k.id])}</td>)}<td /><td /></tr>
                                <tr className={`border-t border-line text-muted ${MOD}`}><td className="py-0.5 pr-2">Modelled market, {sc.label.toLowerCase()}</td><td /><td />{GREEK_KINDS.map((k) => <td key={k.id} className="px-2 text-right tabular-nums">{t.aggregate[k.id] ? inr(scenarioTotal(t.aggregate[k.id]!, sc.sign)) : "—"}</td>)}<td /><td /></tr>
                              </tbody>
                            </table>
                          </div>
                          {prof?.status === "ok" && (<div>
                            <div className="text-muted">{info.short} across spot ±8% (sticky strike): <span className="text-accent">your positions</span> and <span style={{ color: "#8B5CF6" }}>modelled market</span>, each scaled to its own maximum{prof.value.excluded ? `; ${prof.value.excluded} position${prof.value.excluded === 1 ? "" : "s"} without IV left out` : ""}.</div>
                            <Profile points={prof.value.points} />
                          </div>)}
                          {rep.notes.map((n) => <p key={n} className="text-muted">{n}</p>)}
                        </>)}
                      </section>
                      <ul data-testid="xgamma-inst-notes" className="list-disc space-y-0.5 pl-4 text-muted">{t.notes.map((n) => <li key={n}>{n}</li>)}<li>Research tool only; not investment advice.</li></ul>
                    </>)}
          {msg && <p role="status" className="text-gold">{msg}</p>}
        </div>
      </div>
    </div>
  );
}
