"use client";

import { Fragment, useState } from "react";
import { MODULE_COLORS } from "@/lib/xchart-pro/tokens";
import { fmtPrice } from "../engine";
import { DEFAULT_SIM, checkOrder, type CostMode, type OrderType, type Side, type SimResult, type SimSettings } from "@/lib/xchart-pro/replay/xreplay-pro";

const C = MODULE_COLORS.XReplay;
const btn = "h-7 rounded-md border border-line px-2 text-[11px] font-medium hover:bg-white/5 disabled:cursor-not-allowed disabled:opacity-40";
const inp = "h-7 rounded-md border border-line bg-ink px-1.5 text-[11px] text-soft";
const money = (v: number) => `₹${v.toLocaleString("en-IN", { maximumFractionDigits: 2, minimumFractionDigits: 2 })}`;
const signed = (v: number) => `${v > 0 ? "+" : v < 0 ? "−" : ""}${money(Math.abs(v))}`;
const when = (t: number, intraday: boolean) => { const d = new Date((t + 19800) * 1000).toISOString(); return intraday ? `${d.slice(0, 10)} ${d.slice(11, 16)}` : d.slice(0, 10); };

export type TicketInput = { side: Side; type: OrderType; qty: number; price: number | null; validBars: number; bracket: { stop: number | null; target: number | null } | null };

/**
 * XReplay PRO ticket and blotter (B.68). Orders placed here are simulated on the replayed bars; nothing is sent to a
 * broker. Fills appear only as the cursor moves forward past them.
 */
export function XReplayTrade({ result, cursorClose, cursorBar, intraday, settings, ordersCount, onPlace, onCancel, onSettings, onReset, onExport, onClose }: {
  result: SimResult; cursorClose: number; cursorBar: number; intraday: boolean; settings: SimSettings; ordersCount: number;
  onPlace(o: TicketInput): void; onCancel(id: string): void; onSettings(s: SimSettings): void; onReset(): void; onExport(): void; onClose(): void;
}) {
  const [side, setSide] = useState<Side>("BUY");
  const [type, setType] = useState<OrderType>("MARKET");
  const [qty, setQty] = useState("10");
  const [price, setPrice] = useState("");
  const [valid, setValid] = useState("20");
  const [useBracket, setUseBracket] = useState(false);
  const [stop, setStop] = useState("");
  const [target, setTarget] = useState("");
  const [errors, setErrors] = useState<string[]>([]);
  const [tab, setTab] = useState<"orders" | "fills" | "trades" | "stats" | "settings">("orders");
  const [confirmReset, setConfirmReset] = useState(false);

  const pos = result.position;
  const unreal = result.lastPrice !== null && pos.qty !== 0 ? (result.lastPrice - pos.avg) * pos.qty : 0;
  const equity = result.equity.length ? result.equity[result.equity.length - 1].value : settings.startingCash;
  const num = (s: string) => (s.trim() === "" ? null : Number(s));

  const place = (o: TicketInput) => {
    const e = checkOrder(o, { close: cursorClose, position: pos.qty }, settings);
    setErrors(e);
    if (!e.length) onPlace(o);
  };
  const submit = () => place({
    side, type, qty: Number(qty), price: type === "MARKET" ? null : num(price), validBars: type === "MARKET" ? 1 : Number(valid),
    bracket: useBracket ? { stop: num(stop), target: num(target) } : null,
  });
  const working = result.orders.filter((o) => o.status === "working");

  return (
    <section role="region" aria-label="XReplay PRO simulated trading" data-testid="xreplay-trade" className="max-h-[30vh] overflow-y-auto border-b border-line bg-panel px-3 py-1.5 text-[11px] md:max-h-none md:overflow-visible">
      <div className="sticky top-0 z-10 -mx-3 flex flex-wrap items-center gap-2 bg-panel px-3 py-0.5 md:static md:mx-0 md:px-0">
        <span className="font-semibold" style={{ color: C }}>XReplay PRO</span>
        <span data-testid="xreplay-simulated" className="rounded px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-white" style={{ background: C }}>Simulated</span>
        <span className="text-muted">Orders fill on later replay bars only; nothing is sent to a broker.</span>
        <span className="ml-auto flex items-center gap-1">
          <button className={btn} onClick={onExport} disabled={!ordersCount}>Export session</button>
          {confirmReset
            ? <button className={`${btn} text-down`} onClick={() => { onReset(); setConfirmReset(false); }}>Reset? (clears orders)</button>
            : <button className={btn} onClick={() => setConfirmReset(true)} disabled={!ordersCount}>Reset</button>}
          <button className={btn} onClick={onClose} aria-label="Close simulated trading">✕</button>
        </span>
      </div>

      <div className="mt-1 grid gap-2 lg:grid-cols-[minmax(0,420px)_minmax(0,1fr)]">
        <div className="space-y-1 rounded-md border border-line p-1.5" data-testid="xreplay-ticket">
          <div className="flex flex-wrap items-center gap-1">
            {(["BUY", "SELL"] as const).map((s) => (
              <button key={s} aria-pressed={side === s} onClick={() => setSide(s)} className={`${btn} ${side === s ? (s === "BUY" ? "border-up/60 bg-up/15 text-up" : "border-down/60 bg-down/15 text-down") : ""}`}>{s === "BUY" ? "Buy" : "Sell"}</button>
            ))}
            <select aria-label="Order type" value={type} onChange={(e) => setType(e.target.value as OrderType)} className={inp}>
              <option value="MARKET">Market (next bar open)</option><option value="LIMIT">Limit</option><option value="STOP">Stop</option>
            </select>
            <input aria-label="Quantity" inputMode="numeric" value={qty} onChange={(e) => setQty(e.target.value)} className={`${inp} w-20`} />
            {type !== "MARKET" && <input aria-label={type === "LIMIT" ? "Limit price" : "Stop trigger"} placeholder={type === "LIMIT" ? "Limit" : "Trigger"} inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} className={`${inp} w-24`} />}
            {type !== "MARKET" && <label className="flex items-center gap-1 text-muted">for<input aria-label="Valid for bars" inputMode="numeric" value={valid} onChange={(e) => setValid(e.target.value)} className={`${inp} w-12`} />bars</label>}
          </div>
          <div className="flex flex-wrap items-center gap-1">
            <label className="flex items-center gap-1 text-muted"><input type="checkbox" checked={useBracket} onChange={(e) => setUseBracket(e.target.checked)} />Bracket</label>
            {useBracket && <>
              <input aria-label="Stop-loss price" placeholder="Stop-loss" inputMode="decimal" value={stop} onChange={(e) => setStop(e.target.value)} className={`${inp} w-24`} />
              <input aria-label="Target price" placeholder="Target" inputMode="decimal" value={target} onChange={(e) => setTarget(e.target.value)} className={`${inp} w-24`} />
            </>}
            <button className={btn} style={{ borderColor: C }} onClick={submit}>Place {side === "BUY" ? "buy" : "sell"}</button>
            {pos.qty !== 0 && <button className={btn} onClick={() => place({ side: pos.qty > 0 ? "SELL" : "BUY", type: "MARKET", qty: Math.abs(pos.qty), price: null, validBars: 1, bracket: null })}>Close position</button>}
          </div>
          <p className="text-muted">At bar {cursorBar + 1}: close {fmtPrice(cursorClose)}. Market orders fill at the next bar&apos;s open{settings.slippageBps ? ` plus ${settings.slippageBps} bps slippage` : ""}.</p>
          {errors.length > 0 && <ul role="alert" className="list-disc pl-4 text-down">{errors.map((e) => <li key={e}>{e}</li>)}</ul>}
        </div>

        <div className="min-w-0 space-y-1">
          <div data-testid="xreplay-account" className="flex flex-wrap gap-x-3 gap-y-0.5">
            <span>Position <b className="font-mono">{pos.qty === 0 ? "flat" : `${pos.qty > 0 ? "long" : "short"} ${Math.abs(pos.qty)} @ ${fmtPrice(pos.avg)}`}</b></span>
            <span>Unrealised <b className={`font-mono ${unreal > 0 ? "text-up" : unreal < 0 ? "text-down" : ""}`}>{signed(unreal)}</b></span>
            <span>Realised <b className="font-mono">{signed(pos.realized)}</b></span>
            <span>Equity <b className="font-mono">{money(equity)}</b> <span className={result.stats.returnPct > 0 ? "text-up" : result.stats.returnPct < 0 ? "text-down" : "text-muted"}>({result.stats.returnPct > 0 ? "+" : ""}{result.stats.returnPct}%)</span></span>
            <span className="text-muted">Cash {money(result.cash)} · costs {money(result.stats.costsPaid)}</span>
          </div>
          <div role="tablist" className="flex flex-wrap gap-1">
            {([["orders", `Orders (${working.length} working)`], ["fills", `Fills (${result.fills.length})`], ["trades", `Trades (${result.trades.length})`], ["stats", "Statistics"], ["settings", "Settings"]] as const).map(([id, label]) => (
              <button key={id} role="tab" aria-selected={tab === id} onClick={() => setTab(id)} className={`rounded px-1.5 py-0.5 ${tab === id ? "bg-white/[0.08] text-soft" : "text-muted hover:text-soft"}`}>{label}</button>
            ))}
          </div>
          <div className="max-h-36 overflow-auto" data-testid={`xreplay-tab-${tab}`}>
            {tab === "orders" && (result.orders.length ? (
              <table className="w-full text-left"><thead className="text-muted"><tr><th className="pr-2 font-normal">Order</th><th className="pr-2 font-normal">Placed</th><th className="pr-2 font-normal">Status</th><th /></tr></thead>
                <tbody>{[...result.orders].reverse().map((o) => (
                  <tr key={o.id} className="border-t border-line/60">
                    <td className="pr-2 font-mono">{o.side} {o.qty} {o.type}{o.price !== null ? ` ${fmtPrice(o.price)}` : ""}{o.role !== "entry" ? ` (${o.role === "stop" ? "stop-loss" : "target"})` : o.bracket ? " + bracket" : ""}</td>
                    <td className="pr-2 text-muted">bar {o.placedAt + 1}</td>
                    <td className="pr-2">{o.status}{o.fillPrice !== null ? ` @ ${fmtPrice(o.fillPrice)} (bar ${o.filledAt! + 1})` : ""}{o.note ? <span className="text-muted"> · {o.note}</span> : null}</td>
                    <td>{o.status === "working" && <button className={btn} onClick={() => onCancel(o.id)} aria-label={`Cancel order ${o.id}`}>Cancel</button>}</td>
                  </tr>))}</tbody></table>
            ) : <p className="text-muted">No orders yet. Place one with the ticket; it can fill from the next bar.</p>)}
            {tab === "fills" && (result.fills.length ? (
              <table className="w-full text-left font-mono"><tbody>{[...result.fills].reverse().map((f, i) => (
                <tr key={i} className="border-t border-line/60"><td className="pr-2">{when(f.t, intraday)}</td><td className={`pr-2 ${f.side === "BUY" ? "text-up" : "text-down"}`}>{f.side} {f.qty}</td><td className="pr-2">@ {fmtPrice(f.price)}</td><td className="pr-2 text-muted">{f.role}</td><td className="pr-2 text-muted">costs {money(f.costs)}{f.slippage ? ` · slip ${money(f.slippage)}` : ""}</td><td className="text-muted">{f.note ?? ""}</td></tr>
              ))}</tbody></table>
            ) : <p className="text-muted">No fills yet.</p>)}
            {tab === "trades" && (result.trades.length ? (
              <table className="w-full text-left font-mono"><tbody>{[...result.trades].reverse().map((t, i) => (
                <tr key={i} className="border-t border-line/60"><td className="pr-2">{t.side} {t.qty}</td><td className="pr-2">{fmtPrice(t.entryAvg)} → {fmtPrice(t.exitAvg)}</td><td className="pr-2 text-muted">{t.bars} bars</td><td className={`pr-2 ${t.net > 0 ? "text-up" : t.net < 0 ? "text-down" : ""}`}>{signed(t.net)}</td><td className="text-muted">{t.r !== null ? `${t.r}R` : ""}</td></tr>
              ))}</tbody></table>
            ) : <p className="text-muted">No closed trades yet.</p>)}
            {tab === "stats" && <SimStatsView r={result} />}
            {tab === "settings" && <SettingsView s={settings} onChange={onSettings} />}
          </div>
          {result.warnings.length > 0 && <p className="text-[10px] text-muted">{result.warnings.join(" ")}</p>}
        </div>
      </div>
    </section>
  );
}

function SimStatsView({ r }: { r: SimResult }) {
  const s = r.stats;
  const rows: [string, string][] = [
    ["Closed trades", `${s.trades} (${s.wins} winning)`],
    ["Win rate", s.winRatePct === null ? "—" : `${s.winRatePct}%${s.winRateCi ? ` (95% interval ${s.winRateCi[0]}–${s.winRateCi[1]}%)` : ""}`],
    ["Net P&L", signed(s.netPnl)], ["Profit factor", s.profitFactor === null ? "—" : String(s.profitFactor)],
    ["Average trade", s.avgNet === null ? "—" : signed(s.avgNet)], ["Average R (bracketed trades)", s.avgR === null ? "—" : `${s.avgR}R`],
    ["Max drawdown", `${money(s.maxDrawdown)} (${s.maxDrawdownPct}%)`], ["Costs paid", money(s.costsPaid)], ["Average holding", s.avgBars === null ? "—" : `${s.avgBars} bars`],
  ];
  return (
    <div>
      <dl className="grid grid-cols-[auto_1fr] gap-x-3">{rows.map(([k, v]) => <Fragment key={k}><dt className="text-muted">{k}</dt><dd className="font-mono">{v}</dd></Fragment>)}</dl>
      <p className="mt-1 text-[10px] text-muted">Observed on your simulated trades in this replay only; a handful of trades says little. Not a forecast.</p>
    </div>
  );
}

function SettingsView({ s, onChange }: { s: SimSettings; onChange(s: SimSettings): void }) {
  const set = (p: Partial<SimSettings>) => onChange({ ...s, ...p });
  const n = (v: string, lo: number, hi: number, fb: number) => { const x = Number(v); return Number.isFinite(x) ? Math.min(hi, Math.max(lo, x)) : fb; };
  return (
    <div className="space-y-1">
      <div className="flex flex-wrap items-center gap-2">
        <label className="flex items-center gap-1">Starting cash<input aria-label="Starting cash" inputMode="numeric" defaultValue={s.startingCash} onBlur={(e) => set({ startingCash: n(e.target.value, 1000, 1e10, DEFAULT_SIM.startingCash) })} className={`${inp} w-28`} /></label>
        <label className="flex items-center gap-1">Instrument<select aria-label="Instrument kind" value={s.kind} onChange={(e) => set({ kind: e.target.value as SimSettings["kind"] })} className={inp}><option value="cash">Cash (full value)</option><option value="futures">Futures (P&L only, no margin)</option></select></label>
        <label className="flex items-center gap-1">Slippage<input aria-label="Slippage in basis points" inputMode="decimal" defaultValue={s.slippageBps} onBlur={(e) => set({ slippageBps: n(e.target.value, 0, 500, 0) })} className={`${inp} w-14`} />bps</label>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <label className="flex items-center gap-1">Costs<select aria-label="Cost schedule" value={s.costs} onChange={(e) => set({ costs: e.target.value as CostMode })} className={inp}>
          <option value="none">None</option><option value="equity-delivery">NSE equity delivery</option><option value="equity-intraday">NSE equity intraday</option><option value="futures">NSE futures</option><option value="options">NSE options</option>
        </select></label>
        <label className="flex items-center gap-1">Brokerage ₹<input aria-label="Brokerage per order" inputMode="decimal" defaultValue={s.brokeragePerOrder} onBlur={(e) => set({ brokeragePerOrder: n(e.target.value, 0, 1000, 20) })} className={`${inp} w-14`} />per order</label>
        <label className="flex items-center gap-1"><input type="checkbox" checked={s.allowShort} onChange={(e) => set({ allowShort: e.target.checked })} />Allow short selling</label>
      </div>
      <p className="text-[10px] text-muted">Settings apply to the whole session: changing them recomputes every fill from the start.</p>
    </div>
  );
}
