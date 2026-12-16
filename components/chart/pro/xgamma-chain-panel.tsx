"use client";

import { useEffect, useMemo, useState } from "react";
import { useJson } from "./use-chart-vision";
import { chainFromAnalyze, fmtInr, GREEK_KINDS, kindInfo, SIGN_SCENARIOS, type AnalyzeResponse, type GreekKind } from "@/lib/xchart-pro/gamma/exposure";
import { xgammaChain, type ChainLegIn, type ChainSide } from "@/lib/xchart-pro/gamma/chain";

/** XGamma purple marks modelled cells; observed cells stay neutral. Sign colours are never green/red (sign is not direction). */
const MOD = "bg-[#8B5CF6]/[0.07]";
type Resp = AnalyzeResponse & { expiries?: string[]; analytics: AnalyzeResponse["analytics"] & { rows: { strike: number; ce: ChainLegIn | null; pe: ChainLegIn | null }[] } };

const n0 = (v: number | null | undefined) => (v === null || v === undefined ? "—" : Math.round(v).toLocaleString("en-IN"));
const signed0 = (v: number | null | undefined) => (v === null || v === undefined ? "—" : `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(Math.round(v)).toLocaleString("en-IN")}`);
const px = (v: number | null | undefined) => (v === null || v === undefined ? "—" : v.toFixed(2));
const ivp = (v: number | null | undefined) => (v === null || v === undefined ? "—" : `${(v * 100).toFixed(1)}`);
const g = (v: number | null | undefined, d = 3) => (v === null || v === undefined || !Number.isFinite(v) ? "—" : v.toFixed(d));
const sci = (v: number | null | undefined) => (v === null || v === undefined || !Number.isFinite(v) ? "—" : v === 0 ? "0" : Math.abs(v) < 0.001 ? v.toExponential(2) : v.toFixed(4));

/** XGamma Chain (B.62): the option chain with observed, derived and modelled columns visually separated. */
export function XGammaChainPanel({ underlying, unavailable, onClose }: { underlying: string | null; unavailable: string | null; onClose(): void }) {
  const [expiry, setExpiry] = useState<string | null>(null);
  const [scenario, setScenario] = useState("unsigned");
  const [kind, setKind] = useState<GreekKind>("gamma");
  const [more, setMore] = useState(false);
  const [range, setRange] = useState<"10" | "20" | "all">("10");
  const url = underlying && !unavailable ? `/api/intelligence/option-chain/analyze?u=${encodeURIComponent(underlying)}${expiry ? `&expiry=${expiry}` : ""}` : null;
  const { data, error, loading } = useJson<Resp>(url);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  const sc = SIGN_SCENARIOS.find((s) => s.id === scenario) ?? SIGN_SCENARIOS[0];
  const res = useMemo(() => {
    if (!data) return null;
    // Valuation time = when the server received the chain (as in the chart's exposure overlay), so both agree.
    const t = Date.parse(data.provenance?.receivedAt ?? "") || Date.parse(data.provenance?.exchangeTime ?? "");
    if (!Number.isFinite(t)) return null;
    return xgammaChain({ gamma: chainFromAnalyze(data, Math.floor(t / 1000)), legs: data.analytics.rows }, { sign: sc.sign });
  }, [data, sc]);
  const v = res?.status === "ok" ? res.value : null;
  const rows = useMemo(() => {
    if (!v) return [];
    if (range === "all") return v.rows;
    const i = v.rows.findIndex((r) => r.atm), w = Number(range);
    return v.rows.slice(Math.max(0, i - w), i + w + 1);
  }, [v, range]);
  const maxEx = Math.max(1, ...rows.map((r) => Math.abs(r.exposure[kind] ?? 0)));
  const info = kindInfo(kind);
  const sel = "h-7 rounded-md border border-line bg-panel-2 px-1.5 text-xs";
  const th = "whitespace-nowrap px-1.5 py-1 text-right font-normal";
  const td = "whitespace-nowrap px-1.5 py-0.5 text-right tabular-nums";
  const obsCols = (s: ChainSide | null, flip: boolean) => {
    const cells = [
      <td key="oi" className={td}>{n0(s?.observed.oi)}</td>,
      <td key="oic" className={td}>{signed0(s?.observed.oiChange)}</td>,
      <td key="vol" className={td}>{n0(s?.observed.volume)}</td>,
      <td key="px" className={td}>{px(s?.observed.price)}</td>,
    ];
    return flip ? cells.reverse() : cells;
  };
  const modCols = (s: ChainSide | null, flip: boolean) => {
    const m = s?.modelled;
    const cells = [
      <td key="iv" className={`${td} ${MOD}`} title={s?.derived.ivSource === "provider" ? "IV from the provider" : "IV implied from the option price"}>{ivp(s?.derived.iv)}{s?.derived.ivSource === "provider" ? "ᵖ" : ""}</td>,
      <td key="d" className={`${td} ${MOD}`} title={m?.source === "broker" ? "Broker Greek" : "Modelled Greek"}>{g(m?.delta)}{m?.source === "broker" ? "ᵇ" : ""}</td>,
      <td key="g" className={`${td} ${MOD}`}>{sci(m?.gamma)}</td>,
      ...(more ? [
        <td key="v" className={`${td} ${MOD}`}>{g(m?.vega, 2)}</td>,
        <td key="va" className={`${td} ${MOD}`}>{sci(m?.vanna)}</td>,
        <td key="ch" className={`${td} ${MOD}`}>{sci(m?.charm)}</td>,
      ] : []),
    ];
    return flip ? cells.reverse() : cells;
  };
  const modHeads = (flip: boolean) => {
    const h = ["IV %", "Δ", "Γ", ...(more ? ["Vega", "Vanna", "Charm"] : [])].map((x) => <th key={x} className={`${th} ${MOD}`}>{x}</th>);
    return flip ? h.reverse() : h;
  };
  const obsHeads = (flip: boolean) => {
    const h = ["OI", "OI chg", "Volume", "Price"].map((x) => <th key={x} className={th}>{x}</th>);
    return flip ? h.reverse() : h;
  };
  const nMod = more ? 6 : 3;
  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/60 p-2 sm:p-4" onClick={onClose}>
      <div role="dialog" aria-modal="true" aria-label="XGamma Chain" data-testid="xgamma-chain-panel" onClick={(e) => e.stopPropagation()}
        className="flex max-h-[92vh] w-full max-w-7xl flex-col overflow-hidden rounded-2xl border border-line bg-panel shadow-2xl">
        <div className="flex items-start gap-3 border-b border-line px-4 py-3">
          <div className="min-w-0 flex-1">
            <h2 className="text-base font-semibold"><span style={{ color: "#8B5CF6" }}>XGamma</span> Chain{v ? <span className="ml-2 text-sm font-normal text-muted">{v.underlying} · {v.expiry} · spot {v.spot.toFixed(2)}</span> : null}</h2>
            <p className="text-xs text-muted">Observed chain figures beside modelled Greeks and exposure. Shaded columns are modelled; open interest does not show who is long or short.</p>
          </div>
          <button onClick={onClose} aria-label="Close" className="grid h-8 w-8 place-items-center rounded-md text-muted hover:bg-white/[0.06] hover:text-white">✕</button>
        </div>
        <div className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-2 text-xs text-muted">
          <label className="inline-flex items-center gap-1">Expiry
            <select aria-label="Expiry" className={sel} value={expiry ?? data?.expiry ?? ""} onChange={(e) => setExpiry(e.target.value)}>
              {(data?.expiries ?? (data?.expiry ? [data.expiry] : [])).map((x) => <option key={x} value={x}>{x}</option>)}
            </select>
          </label>
          <label className="inline-flex items-center gap-1">Sign
            <select aria-label="Sign scenario" className={sel} value={scenario} onChange={(e) => setScenario(e.target.value)}>{SIGN_SCENARIOS.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}</select>
          </label>
          <label className="inline-flex items-center gap-1">Exposure
            <select aria-label="Exposure column" className={sel} value={kind} onChange={(e) => setKind(e.target.value as GreekKind)}>{GREEK_KINDS.map((k) => <option key={k.id} value={k.id}>{k.short} · {k.label}</option>)}</select>
          </label>
          <label className="inline-flex items-center gap-1">Strikes
            <select aria-label="Strikes shown" className={sel} value={range} onChange={(e) => setRange(e.target.value as "10" | "20" | "all")}><option value="10">ATM ± 10</option><option value="20">ATM ± 20</option><option value="all">All</option></select>
          </label>
          <label className="inline-flex items-center gap-1"><input type="checkbox" checked={more} onChange={(e) => setMore(e.target.checked)} /> Vega, vanna, charm</label>
        </div>
        <div className="min-h-0 flex-1 space-y-3 overflow-auto p-4 text-xs">
          {unavailable ? <p data-testid="xgamma-chain-unavailable" className="text-soft">{unavailable}</p>
            : !underlying ? <p data-testid="xgamma-chain-unavailable" className="text-soft">Open an F&amp;O underlying to see its option chain.</p>
              : error ? <p data-testid="xgamma-chain-unavailable" className="text-down">{error}</p>
                : loading && !data ? <p className="text-muted">Loading the option chain…</p>
                  : res && res.status !== "ok" ? <p data-testid="xgamma-chain-unavailable" className="text-soft">{res.reason}</p>
                    : v ? (<>
                      <div className="grid gap-2 lg:grid-cols-2">
                        <div data-testid="xgamma-chain-observed-totals" className="rounded-md border border-line p-2">
                          <div className="mb-1 font-medium">Observed <span className="font-normal text-muted">· {data?.provenance?.source ?? data?.source}{data?.provenance?.exchangeTime ? ` · as of ${data.provenance.exchangeTime}` : ""}</span></div>
                          <div className="text-soft">Call OI {n0(v.totals.observed.callOi)} ({signed0(v.totals.observed.callOiChange)}) · Put OI {n0(v.totals.observed.putOi)} ({signed0(v.totals.observed.putOiChange)})</div>
                          <div className="text-soft">Put-call ratio: OI {g(v.totals.observed.pcrOi, 2)} · volume {g(v.totals.observed.pcrVolume, 2)} · highest call OI {v.totals.observed.topCallOi ?? "—"} · highest put OI {v.totals.observed.topPutOi ?? "—"} · max pain {v.totals.observed.maxPain ?? "—"}</div>
                          <div className="text-muted">Max pain and the ratios describe open interest; they are not forecasts.</div>
                        </div>
                        <div data-testid="xgamma-chain-modelled-totals" className={`rounded-md border border-[#8B5CF6]/40 p-2 ${MOD}`}>
                          <div className="mb-1 font-medium">Modelled <span className="font-normal text-muted">· {v.label}</span></div>
                          <div className="flex flex-wrap gap-x-3 text-soft">{GREEK_KINDS.map((k) => (
                            <span key={k.id}>{k.short} {v.totals.exposure[k.id] === null ? "—" : `${fmtInr(v.totals.exposure[k.id]!)}${k.per ? ` ${k.per}` : ""}`}{v.totals.coverage[k.id] !== null && v.totals.coverage[k.id]! < 0.999 ? <span className="text-muted"> ({(v.totals.coverage[k.id]! * 100).toFixed(v.totals.coverage[k.id]! >= 0.995 ? 1 : 0)}% of OI)</span> : null}</span>
                          ))}</div>
                          <div className="text-muted">Greeks: {v.greekSources.broker} broker, {v.greekSources.model} modelled (BSM on each contract&apos;s IV){v.greekSources.none ? `, ${v.greekSources.none} without IV` : ""}. A sign other than unsigned is an assumption; the sign of exposure is not a direction.</div>
                        </div>
                      </div>
                      <div className="overflow-x-auto rounded-md border border-line">
                        <table data-testid="xgamma-chain-table" className="w-full min-w-[900px] border-collapse text-[11px]">
                          <thead className="sticky top-0 z-10 bg-panel">
                            <tr className="text-muted">
                              <th data-group="observed" colSpan={4} className="border-b border-line px-1.5 py-1 text-center font-medium">Calls · observed</th>
                              <th data-group="modelled" colSpan={nMod} className={`border-b border-l border-[#8B5CF6]/40 px-1.5 py-1 text-center font-medium text-[#8B5CF6] ${MOD}`}>Calls · derived &amp; modelled</th>
                              <th className="border-x border-b border-line px-2 py-1 text-center font-medium">Strike</th>
                              <th data-group="modelled" colSpan={nMod} className={`border-b border-r border-[#8B5CF6]/40 px-1.5 py-1 text-center font-medium text-[#8B5CF6] ${MOD}`}>Puts · derived &amp; modelled</th>
                              <th data-group="observed" colSpan={4} className="border-b border-line px-1.5 py-1 text-center font-medium">Puts · observed</th>
                              <th data-group="modelled" className={`border-b border-l border-[#8B5CF6]/40 px-1.5 py-1 text-center font-medium text-[#8B5CF6] ${MOD}`}>{info.short} {info.per}</th>
                            </tr>
                            <tr className="text-muted">{obsHeads(false)}{modHeads(false)}<th className="border-x border-line px-2 py-1 text-center font-normal">K</th>{modHeads(true)}{obsHeads(true)}<th className={`${th} ${MOD} min-w-[140px]`}>per strike</th></tr>
                          </thead>
                          <tbody>{rows.map((r) => {
                            const e = r.exposure[kind];
                            return (
                              <tr key={r.strike} data-atm={r.atm || undefined} className={`border-t border-line ${r.atm ? "font-semibold" : ""}`}>
                                {obsCols(r.call, false)}{modCols(r.call, false)}
                                <td className={`border-x border-line px-2 py-0.5 text-center tabular-nums ${r.atm ? "bg-accent/15" : ""}`}>{r.strike}{r.atm ? <span className="ml-1 text-[9px] font-normal text-muted">ATM</span> : null}</td>
                                {modCols(r.put, true)}{obsCols(r.put, true)}
                                <td className={`${td} ${MOD}`}>
                                  <div className="flex items-center justify-end gap-1.5">
                                    <span>{e === null ? "—" : fmtInr(e)}</span>
                                    <span className="inline-block h-2 w-16 rounded-sm bg-white/[0.05]"><span className="block h-2 rounded-sm" style={{ width: `${Math.round(((e === null ? 0 : Math.abs(e)) / maxEx) * 100)}%`, background: e !== null && e < 0 ? "#94a3b8" : "#8B5CF6" }} /></span>
                                  </div>
                                </td>
                              </tr>
                            );
                          })}</tbody>
                        </table>
                      </div>
                      <p className="text-muted">IV in % (ᵖ from the provider, otherwise implied from the option price). Δ per unit of the underlying; Γ per unit per unit; vega and vanna per 1 vol point; charm per calendar day (ᵇ marks broker Greeks). {info.label}: {info.unit}, from the same engine as the chart overlay. Greeks are checked against QuantLib.</p>
                      <ul data-testid="xgamma-chain-notes" className="list-disc space-y-0.5 pl-5 text-soft">{v.notes.map((x) => <li key={x}>{x}</li>)}</ul>
                    </>) : null}
        </div>
      </div>
    </div>
  );
}
