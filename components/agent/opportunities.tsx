"use client";

import type { ScanRow } from "@/lib/agent/service";
import type { ContractIdea, GreekPnl, StrategyIdea } from "@/lib/agent/opportunities";
import { IDEA_MIN_CONVICTION } from "@/lib/agent/scanplan";
import { Conviction, fmt, Lv } from "./ui";

// After a scan: calls to buy (bullish), puts to buy (bearish), and defined-risk bullish / bearish strategies
// at or above the conviction threshold, each with its Greeks translated into rupees and Claude's analysis.

type Row = Omit<ScanRow, "msg" | "sigKey">;
const rupee = (v: number | null | undefined) => (v === null || v === undefined ? "–" : `${v < 0 ? "−" : ""}₹${Math.abs(Math.round(v)).toLocaleString("en-IN")}`);
const pnlTone = (v: number) => (v > 0 ? "text-up" : v < 0 ? "text-down" : "");

export function GreekTable({ g }: { g: GreekPnl }) {
  return (
    <div className="mt-3">
      <p className="mb-1 text-xs text-muted">Greeks in rupees ({g.basis}; 1% of spot = {fmt(g.movePts)} points)</p>
      <table className="w-full text-xs">
        <thead className="text-left text-muted"><tr><th className="p-1">Greek</th><th className="p-1">Value</th><th className="p-1">In rupees</th><th className="p-1">What it means for this trade</th></tr></thead>
        <tbody>
          {g.lines.map((l) => (
            <tr key={l.greek} className="border-t border-line align-top">
              <td className="p-1 font-semibold capitalize">{l.greek}</td>
              <td className="p-1 font-mono">{l.value}</td>
              <td className="p-1">{l.rupees}</td>
              <td className="p-1 text-muted">{l.meaning}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-4">
        {g.situations.map((s) => <Lv key={s.label} label={s.label} value={rupee(s.pnl)} cls={pnlTone(s.pnl)} />)}
      </div>
      <p className="mt-1 text-[11px] text-muted">From today&apos;s Greeks (a first-order guide; large moves and time change the Greeks themselves).</p>
    </div>
  );
}

function Notes({ title, items }: { title: string; items: string[] }) {
  if (!items.length) return null;
  return (
    <div className="mt-2">
      <p className="text-xs font-semibold">{title}</p>
      <ul className="ml-4 list-disc text-xs text-muted">{items.map((x, i) => <li key={i}>{x}</li>)}</ul>
    </div>
  );
}

const sig = (v: number) => (Math.abs(v) >= 100 ? v.toFixed(0) : Math.abs(v) >= 1 ? v.toFixed(2) : v.toPrecision(2));
const signed = (v: number) => `${v >= 0 ? "+" : "−"}${sig(Math.abs(v))}`;

/** Second-order Greeks from the Python engine: how the main Greeks themselves change. */
function AdvancedGreeks({ g }: { g: NonNullable<ContractIdea["advancedGreeks"]> }) {
  const rows: [string, string, string][] = [
    ["Vanna", signed(g.vanna), `If IV rises 1 point, delta changes by ${signed(g.vanna)} (units of the underlying)`],
    ["Charm", signed(g.charm), `Each day that passes, delta drifts by ${signed(g.charm)}, even if the price doesn't move`],
    ["Volga", signed(g.volga), `If IV rises 1 point, vega changes by ₹${signed(g.volga)} per IV point`],
    ["Veta", signed(g.veta), `Each day that passes, vega changes by ₹${signed(g.veta)} per IV point`],
    ["Speed", signed(g.speed), "How fast gamma changes per 1-point move in the underlying"],
    ["Zomma", signed(g.zomma), "How gamma changes when IV rises 1 point"],
    ["Color", signed(g.color), "How gamma changes each day that passes"],
  ];
  return (
    <div className="mt-3 rounded-lg border border-line p-2 text-xs">
      <p className="mb-1 text-[10px] uppercase tracking-wider text-muted">Advanced Greeks · Python quant engine · {g.per}</p>
      <table className="w-full">
        <tbody className="divide-y divide-line">
          {rows.map(([k, v, m]) => (
            <tr key={k}><td className="py-1 pr-3 font-semibold text-soft">{k}</td><td className="py-1 pr-3 font-mono">{v}</td><td className="py-1 text-muted">{m}</td></tr>
          ))}
        </tbody>
      </table>
      <p className="mt-1 text-muted">These describe how delta, gamma and vega themselves shift with time and volatility, which matters most near expiry and around events.</p>
    </div>
  );
}

function ContractCard({ c }: { c: ContractIdea }) {
  return (
    <details className="rounded-xl border border-line bg-ink p-3">
      <summary className="flex cursor-pointer flex-wrap items-center gap-2 text-sm">
        <Conviction v={c.conviction} />
        <b>BUY {c.symbol} {c.strike} {c.right}</b>
        <span className="text-muted">{c.expiry} · {c.style} · ₹{fmt(c.premium)}</span>
        <span className="text-xs text-muted">{c.source}</span>
      </summary>
      <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
        <Lv label="Premium" value={`₹${fmt(c.premium)}`} />
        <Lv label="Stop loss" value={`₹${fmt(c.stopLoss)}`} />
        <Lv label="Target 1 / 2" value={`₹${fmt(c.target1)} / ₹${fmt(c.target2)}`} />
        <Lv label="Underlying stop" value={fmt(c.underlyingStop)} />
        <Lv label="Breakeven at expiry" value={fmt(c.breakevenExpiry)} />
        <Lv label="Max loss" value={rupee(c.maxLossPerLot)} />
        <Lv label="Model odds" value={c.modelOdds !== null ? `${c.modelOdds}%` : "–"} />
        <Lv label="Conviction" value={c.conviction} />
      </div>
      <GreekTable g={c.greekPnl} />
      {c.advancedGreeks && <AdvancedGreeks g={c.advancedGreeks} />}
      <Notes title="Analysis" items={c.analysis} />
      <Notes title="How the Greeks help or hurt" items={c.greeksView} />
      <Notes title="Profit and loss" items={c.summary} />
      <Notes title="Risks" items={c.risks} />
      {c.invalidation && <p className="mt-2 text-xs"><b>Invalidation:</b> {c.invalidation}</p>}
    </details>
  );
}

function StrategyCard({ s }: { s: StrategyIdea }) {
  return (
    <details className="rounded-xl border border-line bg-ink p-3">
      <summary className="flex cursor-pointer flex-wrap items-center gap-2 text-sm">
        <Conviction v={s.conviction} />
        <b>{s.symbol} · {s.name}</b>
        <span className="text-muted">{s.expiry} · {s.legs.map((l) => `${l.side === "BUY" ? "+" : "−"}${l.ratio > 1 ? `${l.ratio}×` : ""}${l.strike} ${l.right}`).join("  ")}</span>
        <span className="text-xs text-muted">{s.source}</span>
      </summary>
      <table className="mt-3 w-full text-xs">
        <thead className="text-left text-muted"><tr><th className="p-1">Leg</th><th className="p-1">Strike</th><th className="p-1">Premium</th><th className="p-1">Qty (lots)</th></tr></thead>
        <tbody>{s.legs.map((l, i) => <tr key={i} className="border-t border-line"><td className={`p-1 font-semibold ${l.side === "BUY" ? "text-up" : "text-down"}`}>{l.side} {l.right}</td><td className="p-1 font-mono">{l.strike}</td><td className="p-1 font-mono">₹{fmt(l.premium)}</td><td className="p-1 font-mono">{l.ratio}</td></tr>)}</tbody>
      </table>
      <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
        <Lv label={s.netPremium !== null && s.netPremium < 0 ? "Net credit" : "Net debit"} value={rupee(s.netPremium !== null ? Math.abs(s.netPremium) : null)} />
        <Lv label="Max profit" value={s.maxProfit !== null ? rupee(s.maxProfit) : "unlimited"} cls="text-up" />
        <Lv label="Max loss" value={rupee(s.maxLoss)} cls="text-down" />
        <Lv label="Reward : risk" value={s.rewardRisk !== null ? `${s.rewardRisk} : 1` : "–"} />
        <Lv label="Breakevens" value={s.breakevens.map((b) => fmt(b)).join(", ") || "–"} />
        <Lv label="Est. costs" value={rupee(s.costs)} />
        <Lv label="Strategy rank" value={s.rankScore} />
        <Lv label="Conviction" value={s.conviction} />
      </div>
      {s.greekPnl && <GreekTable g={s.greekPnl} />}
      <Notes title="Analysis" items={s.analysis} />
      <Notes title="How the Greeks translate into profit and loss" items={s.greeksView} />
      <Notes title="Risks" items={s.risks} />
      {s.exitPlan && <p className="mt-2 text-xs"><b>Exit plan:</b> {s.exitPlan}</p>}
      <Notes title="Disclosures" items={s.disclosures} />
    </details>
  );
}

export function Opportunities({ rows }: { rows: Row[] }) {
  const contracts = rows.flatMap((r) => (r.ideas?.contract ? [r.ideas.contract] : [])).sort((a, b) => b.conviction - a.conviction);
  const strategies = rows.flatMap((r) => r.ideas?.strategies ?? []).sort((a, b) => b.conviction - a.conviction);
  const groups: { title: string; tone: string; items: React.ReactNode[] }[] = [
    { title: "Calls to buy (bullish)", tone: "text-up", items: contracts.filter((c) => c.right === "CE").map((c) => <ContractCard key={`${c.symbol}${c.style}`} c={c} />) },
    { title: "Puts to buy (bearish)", tone: "text-down", items: contracts.filter((c) => c.right === "PE").map((c) => <ContractCard key={`${c.symbol}${c.style}`} c={c} />) },
    { title: "Bullish strategies (defined risk)", tone: "text-up", items: strategies.filter((s) => s.side === "bullish").map((s) => <StrategyCard key={`${s.symbol}${s.style}${s.id}`} s={s} />) },
    { title: "Bearish strategies (defined risk)", tone: "text-down", items: strategies.filter((s) => s.side === "bearish").map((s) => <StrategyCard key={`${s.symbol}${s.style}${s.id}`} s={s} />) },
  ];
  return (
    <div className="mb-4">
      <h4 className="font-semibold">Conviction {IDEA_MIN_CONVICTION}+ ideas</h4>
      <p className="mb-3 text-xs text-muted">Conviction is the strength of the setup (rules and Claude&apos;s review combined), not a probability of profit. Click an idea for the full analysis and every Greek in rupees. Strategies are defined-risk only; required margin is not shown.</p>
      <div className="grid gap-4 lg:grid-cols-2">
        {groups.map((g) => (
          <div key={g.title}>
            <p className={`mb-2 text-sm font-semibold ${g.tone}`}>{g.title}</p>
            <div className="space-y-2">{g.items.length ? g.items : <p className="text-xs text-muted">None at conviction {IDEA_MIN_CONVICTION} or above in this scan.</p>}</div>
          </div>
        ))}
      </div>
    </div>
  );
}
