"use client";

import { useEffect, useMemo, useState } from "react";

type Universe = { indices: { symbol: string; name: string }[]; sectors: { sector: string; stocks: { symbol: string; name: string }[] }[] };
type Contracts = { underlying: string; expiries: string[]; expiry: string; lot: number | null; close: number | null; closeDate: string | null; strikes: { strike: number; ce: string | null; pe: string | null }[] };

/**
 * Pick one listed option contract from dropdowns (underlying, expiry, strike, CE/PE) and open its full analysis:
 * verdict, entry, stop-loss, targets, Greeks in rupees and P&L (the existing contract page). Strikes come from the
 * contract master; the last end-of-day close only marks the strikes nearest the money.
 */
export function ContractChooser({ initial = "" }: { initial?: string }) {
  const [u, setU] = useState<Universe | null>(null);
  const [under, setUnder] = useState(initial);
  const [expiry, setExpiry] = useState("");
  const [c, setC] = useState<Contracts | null>(null);
  const [strike, setStrike] = useState("");
  const [right, setRight] = useState<"CE" | "PE">("CE");
  const [side, setSide] = useState<"BUY" | "SELL">("BUY");
  const [style, setStyle] = useState<"positional" | "intraday">("positional");
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    fetch("/api/agent/universe").then(async (r) => { const d = await r.json(); if (!r.ok) throw new Error(d.error ?? "Could not load the F&O list."); setU(d); }).catch((e) => setErr(e.message));
  }, []);
  useEffect(() => {
    if (!under) return;
    let live = true;
    fetch(`/api/agent/option-contracts?u=${encodeURIComponent(under)}${expiry ? `&expiry=${expiry}` : ""}`).then(async (r) => {
      const d = await r.json();
      if (!r.ok) throw new Error(d.error ?? "Could not load the contracts.");
      if (!live) return;
      setErr(null);
      setC(d);
      // Default strike: the one nearest the last close.
      const near = d.close ? d.strikes.reduce((b: { strike: number } | null, s: { strike: number }) => (!b || Math.abs(s.strike - d.close) < Math.abs(b.strike - d.close) ? s : b), null) : null;
      setStrike((cur) => (d.strikes.some((s: { strike: number }) => String(s.strike) === cur) ? cur : near ? String(near.strike) : String(d.strikes[Math.floor(d.strikes.length / 2)]?.strike ?? "")));
    }).catch((e) => live && setErr(e.message));
    return () => { live = false; };
  }, [under, expiry]);

  const atm = useMemo(() => {
    if (!c?.close) return new Set<number>();
    const sorted = [...c.strikes].sort((a, b) => Math.abs(a.strike - c.close!) - Math.abs(b.strike - c.close!));
    return new Set(sorted.slice(0, 3).map((s) => s.strike));
  }, [c]);
  const row = c?.strikes.find((s) => String(s.strike) === strike);
  const listed = row ? (right === "CE" ? row.ce : row.pe) !== null : false;
  const href = c && strike && listed ? `/agent/contract?${new URLSearchParams({ symbol: c.underlying, style, expiry: c.expiry, strike, right, side })}` : null;
  const sel = "rounded border border-line bg-panel px-2 py-1 text-xs";

  return (
    <section className="rounded-xl border border-line bg-panel p-3 text-xs" data-testid="contract-chooser">
      <p className="font-semibold">Analyse one contract</p>
      <p className="mt-0.5 text-muted">Choose the underlying, expiry, strike and type; the analysis gives the verdict, entry, stop-loss, targets, Greeks in rupees and P&amp;L.</p>
      <div className="mt-2 flex flex-wrap items-end gap-2">
        <label className="flex flex-col gap-1">Underlying
          <select value={under} onChange={(e) => { setUnder(e.target.value); setExpiry(""); setC(null); }} className={`${sel} w-56`} data-testid="cc-underlying">
            <option value="">{u ? "Choose…" : "Loading…"}</option>
            {u && <optgroup label="Index options">{u.indices.map((i) => <option key={i.symbol} value={i.symbol}>{i.symbol} · {i.name}</option>)}</optgroup>}
            {u?.sectors.map((s) => <optgroup key={s.sector} label={s.sector}>{s.stocks.map((x) => <option key={x.symbol} value={x.symbol}>{x.symbol} · {x.name}</option>)}</optgroup>)}
          </select>
        </label>
        <label className="flex flex-col gap-1">Expiry
          <select value={c?.expiry ?? ""} onChange={(e) => setExpiry(e.target.value)} disabled={!c} className={sel} data-testid="cc-expiry">
            {!c && <option value="">—</option>}
            {c?.expiries.map((e) => <option key={e} value={e}>{e}</option>)}
          </select>
        </label>
        <label className="flex flex-col gap-1">Strike{c?.close ? <span className="font-normal text-muted">(last close {c.close.toLocaleString("en-IN")}{c.closeDate ? `, ${c.closeDate}` : ""})</span> : null}
          <select value={strike} onChange={(e) => setStrike(e.target.value)} disabled={!c} className={`${sel} w-36`} data-testid="cc-strike">
            {!c && <option value="">—</option>}
            {c?.strikes.map((s) => <option key={s.strike} value={String(s.strike)}>{s.strike.toLocaleString("en-IN")}{atm.has(s.strike) ? " • near the money" : ""}</option>)}
          </select>
        </label>
        <label className="flex flex-col gap-1">Type
          <select value={right} onChange={(e) => setRight(e.target.value as "CE" | "PE")} className={sel} data-testid="cc-right"><option value="CE">CE (call)</option><option value="PE">PE (put)</option></select>
        </label>
        <label className="flex flex-col gap-1">Side
          <select value={side} onChange={(e) => setSide(e.target.value as "BUY" | "SELL")} className={sel}><option value="BUY">Buy</option><option value="SELL">Sell</option></select>
        </label>
        <label className="flex flex-col gap-1">Style
          <select value={style} onChange={(e) => setStyle(e.target.value as "positional" | "intraday")} className={sel}><option value="positional">Positional</option><option value="intraday">Intraday</option></select>
        </label>
        {href ? <a href={href} className="rounded bg-purple-600 px-3 py-1.5 font-medium text-white" data-testid="cc-open">Analyse contract</a>
          : <span className="rounded bg-purple-600/40 px-3 py-1.5 font-medium text-white" aria-disabled>Analyse contract</span>}
      </div>
      {c && row && !listed && <p className="mt-1 text-amber-700">No {right} is listed at {strike} for {c.expiry}.</p>}
      {c && <p className="mt-1 text-muted">Lot {c.lot ?? "—"} · {c.strikes.length} strikes listed for {c.expiry}.</p>}
      {err && <p role="alert" className="mt-1 text-rose-600">{err}</p>}
    </section>
  );
}
