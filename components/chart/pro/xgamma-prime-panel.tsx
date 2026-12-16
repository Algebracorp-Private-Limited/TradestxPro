"use client";

import { useEffect, useMemo, useState } from "react";
import { useJson } from "./use-chart-vision";
import { chainFromAnalyze, SIGN_SCENARIOS, type AnalyzeResponse } from "@/lib/xchart-pro/gamma/exposure";
import { checkSnapshots, LEVEL_LABEL, levelStudy, primeLevels, snapshotOf, upsertSnapshot, type Arm, type DayBar, type LevelSnapshot } from "@/lib/xchart-pro/gamma/prime";

const KEY = "txp.xpro.gammaSnapshots.v1";
const MOD = "bg-[#8B5CF6]/[0.07]";
const SIGNED = SIGN_SCENARIOS.filter((s) => s.id !== "unsigned");
const p2 = (v: number | null | undefined) => (v === null || v === undefined ? "—" : v.toFixed(2));
const pct = (v: number | null | undefined) => (v === null || v === undefined ? "—" : `${Math.round(v * 100)}%`);
const ci = (c: [number, number] | null) => (c ? `${Math.round(c[0] * 100)}–${Math.round(c[1] * 100)}%` : "—");

/** Recorded level snapshots (this browser only); every stored item is validated before use. */
function useSnapshots() {
  const [list, setList] = useState<LevelSnapshot[]>([]);
  useEffect(() => {
    let raw: unknown = [];
    try { raw = JSON.parse(localStorage.getItem(KEY) ?? "[]"); } catch {}
    const c = checkSnapshots(raw);
    Promise.resolve().then(() => setList(c.ok ? c.list : []));
  }, []);
  const persist = (next: LevelSnapshot[]) => { setList(next); try { localStorage.setItem(KEY, JSON.stringify(next)); } catch {} };
  return { list, persist };
}

function ArmCell({ a }: { a: Arm }) {
  return <td className="px-2 py-0.5 text-right tabular-nums">{a.touched}/{a.n} touched · held {pct(a.holdShare)} <span className="text-muted">({ci(a.holdCi)})</span></td>;
}

/** XGamma Prime (B.63): modelled levels with their uncertainty, daily snapshots and the out-of-sample level study. */
export function XGammaPrimePanel({ underlying, unavailable, dailyBars, onClose }: { underlying: string | null; unavailable: string | null; dailyBars: readonly DayBar[] | null; onClose(): void }) {
  const [expiry, setExpiry] = useState<string | null>(null);
  const [scenario, setScenario] = useState(SIGNED[0].id);
  const [horizon, setHorizon] = useState(3);
  const [msg, setMsg] = useState<string | null>(null);
  const snaps = useSnapshots();
  const url = underlying && !unavailable ? `/api/intelligence/option-chain/analyze?u=${encodeURIComponent(underlying)}${expiry ? `&expiry=${expiry}` : ""}` : null;
  const { data, error, loading } = useJson<AnalyzeResponse & { expiries?: string[] }>(url);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  const sc = SIGNED.find((s) => s.id === scenario) ?? SIGNED[0];
  const calc = useMemo(() => {
    if (!data) return null;
    const t = Date.parse(data.provenance?.receivedAt ?? "") || Date.parse(data.provenance?.exchangeTime ?? "");
    if (!Number.isFinite(t)) return null;
    const chain = chainFromAnalyze(data, Math.floor(t / 1000));
    return { chain, prime: primeLevels(chain, { sign: sc.sign }) };
  }, [data, sc]);
  const p = calc?.prime.status === "ok" ? calc.prime.value : null;
  const chainDate = (data?.provenance?.exchangeTime ?? data?.provenance?.receivedAt ?? "").slice(0, 10);
  const mine = useMemo(() => snaps.list.filter((s) => s.underlying === (calc?.chain.underlying ?? underlying) && s.scenario === scenario), [snaps.list, calc, underlying, scenario]);
  const study = useMemo(() => (dailyBars && dailyBars.length ? levelStudy(mine, dailyBars, { horizon }) : null), [mine, dailyBars, horizon]);
  const record = () => {
    if (!p || !calc || !/^\d{4}-\d{2}-\d{2}$/.test(chainDate)) return setMsg("This chain has no exchange date, so it cannot be recorded.");
    snaps.persist(upsertSnapshot(snaps.list, snapshotOf(p, calc.chain, chainDate, scenario)));
    setMsg(`Recorded the ${chainDate} levels for ${calc.chain.underlying} ${calc.chain.expiry} (${sc.label}).`);
  };
  const exportJson = () => {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([JSON.stringify(snaps.list, null, 1)], { type: "application/json" }));
    a.download = "xgamma-level-snapshots.json"; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };
  const importJson = async (f: File | undefined) => {
    if (!f) return;
    if (f.size > 1_000_000) return setMsg("The file is too large.");
    let x: unknown;
    try { x = JSON.parse(await f.text()); } catch { return setMsg("The file is not valid JSON."); }
    const c = checkSnapshots(x);
    if (!c.ok) return setMsg(`Not imported: ${c.error}`);
    snaps.persist(c.list.reduce(upsertSnapshot, snaps.list));
    setMsg(`Imported ${c.list.length} snapshots.`);
  };
  const sel = "h-7 rounded-md border border-line bg-panel-2 px-1.5 text-xs";
  const btn = "h-7 rounded-md border border-line px-2.5 hover:border-accent disabled:opacity-40";
  const lv = p?.levels;
  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/60 p-2 sm:p-4" onClick={onClose}>
      <div role="dialog" aria-modal="true" aria-label="XGamma Prime" data-testid="xgamma-prime-panel" onClick={(e) => e.stopPropagation()}
        className="flex max-h-[92vh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl border border-line bg-panel shadow-2xl">
        <div className="flex items-start gap-3 border-b border-line px-4 py-3">
          <div className="min-w-0 flex-1">
            <h2 className="text-base font-semibold"><span style={{ color: "#8B5CF6" }}>XGamma</span> Prime{calc ? <span className="ml-2 text-sm font-normal text-muted">{calc.chain.underlying} · {calc.chain.expiry} · chain {chainDate || "date unknown"}</span> : null}</h2>
            <p className="text-xs text-muted">Modelled walls, flip and regime with their uncertainty, and a study of how price met recorded levels before any claim is made.</p>
          </div>
          <button onClick={onClose} aria-label="Close" className="grid h-8 w-8 place-items-center rounded-md text-muted hover:bg-white/[0.06] hover:text-white">✕</button>
        </div>
        <div className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-2 text-xs text-muted">
          <label className="inline-flex items-center gap-1">Expiry
            <select aria-label="Expiry" className={sel} value={expiry ?? data?.expiry ?? ""} onChange={(e) => setExpiry(e.target.value)}>
              {(data?.expiries ?? (data?.expiry ? [data.expiry] : [])).map((x) => <option key={x} value={x}>{x}</option>)}
            </select>
          </label>
          <label className="inline-flex items-center gap-1">Sign scenario
            <select aria-label="Sign scenario" className={sel} value={scenario} onChange={(e) => setScenario(e.target.value)}>{SIGNED.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}</select>
          </label>
        </div>
        <div className="min-h-0 flex-1 space-y-3 overflow-auto p-4 text-xs">
          {unavailable ? <p data-testid="xgamma-prime-unavailable" className="text-soft">{unavailable}</p>
            : !underlying ? <p data-testid="xgamma-prime-unavailable" className="text-soft">Open an F&amp;O underlying to see its modelled levels.</p>
              : error ? <p data-testid="xgamma-prime-unavailable" className="text-down">{error}</p>
                : loading && !data ? <p className="text-muted">Loading the option chain…</p>
                  : calc && calc.prime.status !== "ok" ? <p data-testid="xgamma-prime-unavailable" className="text-soft">{calc.prime.reason}</p>
                    : p && lv ? (<>
                      <section data-testid="xgamma-prime-levels" className={`rounded-md border border-[#8B5CF6]/40 p-2 ${MOD}`}>
                        <div className="mb-1 font-medium">Modelled levels <span className="font-normal text-muted">· {p.label}</span></div>
                        <div className="grid gap-x-4 gap-y-0.5 text-soft sm:grid-cols-2">
                          <div>Call wall <b>{lv.walls.call?.strike ?? "—"}</b>{lv.walls.call ? ` (${lv.walls.call.distancePct >= 0 ? "+" : ""}${lv.walls.call.distancePct.toFixed(2)}% from spot, ${Math.round(lv.walls.call.share * 100)}% of call GEX)` : ""}</div>
                          <div>Put wall <b>{lv.walls.put?.strike ?? "—"}</b>{lv.walls.put ? ` (${lv.walls.put.distancePct >= 0 ? "+" : ""}${lv.walls.put.distancePct.toFixed(2)}% from spot, ${Math.round(lv.walls.put.share * 100)}% of put GEX)` : ""}</div>
                          <div>Largest observed OI: call {lv.walls.callOi?.strike ?? "—"} · put {lv.walls.putOi?.strike ?? "—"}</div>
                          <div>Gamma flip ({sc.label.replace("Scenario: ", "")}) <b>{p2(lv.flip.value)}</b>{lv.flip.band ? ` · IV band ${p2(lv.flip.band[0])}–${p2(lv.flip.band[1])}` : ""}{lv.flip.reason ? ` · ${lv.flip.reason}` : ""}</div>
                        </div>
                        <p className="mt-1 text-soft">Regime: <b>{lv.regime.state}</b>. {lv.regime.text}</p>
                      </section>
                      <section data-testid="xgamma-prime-uncertainty" className="space-y-1">
                        <div className="font-medium">Uncertainty: the same levels under other IV and sign assumptions</div>
                        <div className="overflow-x-auto">
                          <table className="w-full min-w-[520px] whitespace-nowrap text-xs">
                            <thead><tr className="text-left text-muted"><th className="py-1 pr-2 font-normal">Level</th>{p.uncertainty.ivScales.map((k) => <th key={k} className="px-2 text-right font-normal">IV × {k}</th>)}</tr></thead>
                            <tbody>
                              {p.uncertainty.flips.map((f) => (
                                <tr key={f.id} className={`border-t border-line ${f.id === scenario ? "font-medium" : ""}`}><td className="py-0.5 pr-2">Flip, {f.label.replace("Scenario: ", "")}</td>{f.values.map((v, i) => <td key={i} className="px-2 text-right tabular-nums">{p2(v)}</td>)}</tr>
                              ))}
                              <tr className="border-t border-line"><td className="py-0.5 pr-2">Call wall</td>{p.uncertainty.walls.map((w) => <td key={w.ivScale} className="px-2 text-right tabular-nums">{w.call ?? "—"}</td>)}</tr>
                              <tr className="border-t border-line"><td className="py-0.5 pr-2">Put wall</td>{p.uncertainty.walls.map((w) => <td key={w.ivScale} className="px-2 text-right tabular-nums">{w.put ?? "—"}</td>)}</tr>
                            </tbody>
                          </table>
                        </div>
                        <p className="text-muted">
                          Flip range across all scenarios and IV scales: {p.uncertainty.flipRange ? `${p2(p.uncertainty.flipRange[0])}–${p2(p.uncertainty.flipRange[1])}` : "no flip in range"}.
                          {" "}Call wall {p.uncertainty.wallsStable.call ? "is the same strike" : "moves"} and put wall {p.uncertainty.wallsStable.put ? "is the same strike" : "moves"} across IV scales. A level that moves is not robust.
                        </p>
                      </section>
                      <section data-testid="xgamma-prime-study" className="space-y-1.5 rounded-md border border-line p-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-medium">Level interaction study</span>
                          <span className="text-muted">{mine.length} recorded snapshot{mine.length === 1 ? "" : "s"} for {calc?.chain.underlying} under this scenario</span>
                          <span className="ml-auto" />
                          <button className={btn} onClick={record}>Record this chain&apos;s levels</button>
                          <button className={btn} onClick={exportJson} disabled={!snaps.list.length}>Export JSON</button>
                          <label className={`${btn} inline-flex cursor-pointer items-center`}>Import JSON<input type="file" accept=".json,application/json" className="sr-only" aria-label="Import snapshots JSON" onChange={(e) => { void importJson(e.target.files?.[0]); e.target.value = ""; }} /></label>
                        </div>
                        <p className="text-muted">Record the levels once per session (after the end-of-day chain). Each snapshot is tested only against the daily bars after its date; control levels use the same distance from spot on another date.</p>
                        {!study ? <p className="text-soft">Switch the chart to the 1D timeframe to run the study on daily bars.</p> : (<>
                          <label className="inline-flex items-center gap-1 text-muted">Sessions after each snapshot
                            <select aria-label="Study horizon" className={sel} value={horizon} onChange={(e) => setHorizon(Number(e.target.value))}>{[1, 2, 3, 5].map((h) => <option key={h} value={h}>{h}</option>)}</select>
                          </label>
                          <p data-testid="xgamma-prime-verdict" className={`rounded-md border p-2 ${study.verdict === "difference out of sample" ? "border-[#8B5CF6]/50" : "border-gold/40 bg-gold/10 text-gold"}`}><b>{study.verdict[0].toUpperCase() + study.verdict.slice(1)}.</b> {study.verdictText}</p>
                          <p className="text-muted">{study.used} snapshots tested, {study.pending} pending (not enough later bars).{study.split ? ` ${study.split}.` : ""}</p>
                          <div className="overflow-x-auto">
                            <table className="w-full min-w-[720px] whitespace-nowrap text-xs">
                              <thead><tr className="text-left text-muted"><th className="py-1 pr-2 font-normal">Level</th><th className="px-2 text-right font-normal">In-sample: level</th><th className="px-2 text-right font-normal">control</th><th className="px-2 text-right font-normal">Out-of-sample: level</th><th className="px-2 text-right font-normal">control</th></tr></thead>
                              <tbody>{study.rows.map((r) => (
                                <tr key={r.level} className="border-t border-line"><td className="py-0.5 pr-2">{LEVEL_LABEL[r.level]}</td><ArmCell a={r.inSample.level} /><ArmCell a={r.inSample.control} /><ArmCell a={r.outOfSample.level} /><ArmCell a={r.outOfSample.control} /></tr>
                              ))}</tbody>
                            </table>
                          </div>
                          <p className="text-soft">Next-session range by modelled regime: {study.regimeRange.filter((g) => g.n).map((g) => `${g.regime} ${g.medianRangePct!.toFixed(2)}% (n ${g.n})`).join(" · ") || "no tested snapshots yet"}. Descriptive only; regime is a model state, not a direction.</p>
                          <p className="text-muted">{study.label}</p>
                        </>)}
                      </section>
                    </>) : null}
          {msg && <p role="status" className="text-gold">{msg}</p>}
        </div>
      </div>
    </div>
  );
}
