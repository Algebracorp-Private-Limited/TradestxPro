"use client";

import { useEffect, useState } from "react";
import { BROAD_INDICES, SECTORAL_INDICES, indexLabel } from "@/lib/index-groups";
import { contractSymbol, indexOfSymbol, indexSymbol, indexUnderlying, stockSymbol } from "@/lib/xchart-suite/scan";

export type Member = { symbol: string; name: string; industry: string | null };
type Chain = { exchange: "NFO" | "BFO"; optionExpiries: string[]; selectedExpiry: string | null; chain: { strike: number; ce: { token: string } | null; pe: { token: string } | null }[] };

const field = "h-7 max-w-[220px] rounded-md border border-line bg-ink px-1.5 text-soft";
const memberCache = new Map<string, Promise<Member[]>>();
export function loadMembers(index: string): Promise<Member[]> {
  let p = memberCache.get(index);
  if (!p) {
    p = fetch(`/api/markets/constituents?index=${encodeURIComponent(index)}`).then(async (r) => {
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error ?? "Could not load the index members.");
      return (j.constituents ?? []) as Member[];
    });
    p.catch(() => memberCache.delete(index));
    memberCache.set(index, p);
  }
  return p;
}

/**
 * Index → its stocks, or → option contracts (expiry, strike, call/put) of the index or of a stock. It only picks a
 * chart symbol; the workspace loads that instrument's bars exactly as for any other symbol.
 */
export function InstrumentBar({ symbol, index, onIndex, onPick }: { symbol: string; index: string; onIndex: (i: string) => void; onPick: (s: string) => void }) {
  const [members, setMembers] = useState<{ index: string; list: Member[]; error?: string } | null>(null);
  const [kind, setKind] = useState<"stock" | "option">("stock");
  const [underlying, setUnderlying] = useState<string>("");
  const [expiry, setExpiry] = useState<string>("");
  const [chain, setChain] = useState<{ key: string; data: Chain | null; error?: string } | null>(null);
  const [strike, setStrike] = useState<string>("");

  useEffect(() => {
    let live = true;
    loadMembers(index).then((list) => live && setMembers({ index, list }), (e) => live && setMembers({ index, list: [], error: (e as Error).message }));
    return () => { live = false; };
  }, [index]);

  const idxU = indexUnderlying(index);
  const stockCode = symbol.startsWith("NSE:") ? symbol.slice(4) : "";
  const optU = underlying || idxU || stockCode;
  const chainKey = `${optU}|${expiry}`;
  useEffect(() => {
    if (kind !== "option" || !optU) return;
    let live = true;
    fetch(`/api/derivatives/contracts?underlying=${encodeURIComponent(optU)}${expiry ? `&expiry=${expiry}` : ""}`)
      .then(async (r) => {
        const j = await r.json().catch(() => ({}));
        if (live) setChain({ key: chainKey, data: r.ok ? (j as Chain) : null, error: r.ok ? undefined : j.error ?? "No listed options." });
      })
      .catch(() => live && setChain({ key: chainKey, data: null, error: "Could not load the option chain." }));
    return () => { live = false; };
  }, [kind, optU, expiry, chainKey]);

  const list = members?.index === index ? members.list : [];
  const c = chain?.key === chainKey ? chain.data : null;
  const strikes = c?.chain ?? [];
  const pickOption = (k: string, side: "ce" | "pe") => {
    const row = strikes.find((r) => String(r.strike) === k);
    const leg = row?.[side];
    if (c && leg) onPick(contractSymbol(c.exchange, leg.token));
  };

  return (
    <div className="flex flex-wrap items-center gap-2" data-testid="ws-instrument-bar">
      <label className="flex items-center gap-1 text-muted">Index
        <select aria-label="Index" value={index} onChange={(e) => { onIndex(e.target.value); setUnderlying(""); setExpiry(""); setStrike(""); onPick(indexSymbol(e.target.value)); }} className={field}>
          <optgroup label="Broad market">{BROAD_INDICES.map((i) => <option key={i} value={i}>{indexLabel(i)}</option>)}</optgroup>
          <optgroup label="Sectoral">{SECTORAL_INDICES.map((i) => <option key={i} value={i}>{indexLabel(i)}</option>)}</optgroup>
        </select>
      </label>
      <div role="group" aria-label="Instrument type" className="flex overflow-hidden rounded-md border border-line">
        {(["stock", "option"] as const).map((k) => (
          <button key={k} type="button" aria-pressed={kind === k} onClick={() => setKind(k)} className={`h-7 px-2 ${kind === k ? "bg-white/10 text-soft" : "text-muted hover:bg-white/5"}`}>{k === "stock" ? "Index & stocks" : "Options"}</button>
        ))}
      </div>
      {kind === "stock" ? (
        <label className="flex items-center gap-1 text-muted">Chart
          <select aria-label="Stock of the index" data-testid="ws-stock-select" value={indexOfSymbol(symbol) === index ? "" : stockCode} onChange={(e) => onPick(e.target.value ? stockSymbol(e.target.value) : indexSymbol(index))} className={field}>
            <option value="">{indexLabel(index)} (index)</option>
            {list.map((m) => <option key={m.symbol} value={m.symbol}>{m.symbol} · {m.name}</option>)}
          </select>
          {members?.index === index && members.error ? <span className="text-gold">{members.error}</span> : null}
        </label>
      ) : (
        <>
          <label className="flex items-center gap-1 text-muted">Underlying
            <select aria-label="Option underlying" value={optU} onChange={(e) => { setUnderlying(e.target.value); setExpiry(""); setStrike(""); }} className={field}>
              {idxU && <option value={idxU}>{indexLabel(index)} ({idxU})</option>}
              {!idxU && !stockCode && <option value="">Pick a stock</option>}
              {list.map((m) => <option key={m.symbol} value={m.symbol}>{m.symbol}</option>)}
            </select>
          </label>
          <label className="flex items-center gap-1 text-muted">Expiry
            <select aria-label="Option expiry" value={c?.selectedExpiry ?? ""} onChange={(e) => { setExpiry(e.target.value); setStrike(""); }} className={field} disabled={!c}>
              {(c?.optionExpiries ?? []).map((x) => <option key={x} value={x}>{x}</option>)}
            </select>
          </label>
          <label className="flex items-center gap-1 text-muted">Strike
            <select aria-label="Option strike" value={strike} onChange={(e) => setStrike(e.target.value)} className={field} disabled={!strikes.length}>
              <option value="">—</option>
              {strikes.map((r) => <option key={r.strike} value={r.strike}>{r.strike}</option>)}
            </select>
          </label>
          <button type="button" disabled={!strike} onClick={() => pickOption(strike, "ce")} className="h-7 rounded-md border border-line px-2 text-soft hover:bg-white/5 disabled:opacity-40">Chart call (CE)</button>
          <button type="button" disabled={!strike} onClick={() => pickOption(strike, "pe")} className="h-7 rounded-md border border-line px-2 text-soft hover:bg-white/5 disabled:opacity-40">Chart put (PE)</button>
          {chain?.key === chainKey && chain.error ? <span className="text-gold">{chain.error}</span> : null}
        </>
      )}
    </div>
  );
}
