import type { FuturesPanel } from "@/lib/quant/futures";

const n = (v: number | null | undefined, d = 2) => (v === null || v === undefined || !Number.isFinite(v) ? "—" : v.toLocaleString("en-IN", { minimumFractionDigits: d, maximumFractionDigits: d }));
const tone = (v: number | null | undefined) => (v === null || v === undefined ? "" : v >= 0 ? "text-up" : "text-down");

/** Futures analytics from the Python quant engine (server-rendered; omitted when the engine is off). */
export function FuturesAnalyticsPanel({ p }: { p: FuturesPanel }) {
  if (!p.available) {
    return <p className="rounded-2xl border border-line bg-panel px-5 py-3 text-xs text-muted">Futures analytics (Python engine): not available, {p.reason}.</p>;
  }
  const v = p.value;
  const rows: [string, string, string, string?][] = [
    ["Market state", v.state === "contango" ? "Contango (futures above spot)" : v.state === "backwardation" ? "Backwardation (futures below spot)" : v.state, "Contango is normal: holding the stock costs interest, so futures trade at a premium."],
    ["Basis (near month)", `${n(v.basis)} (${n(v.basisPct)}%)`, "Near-month futures price minus spot.", tone(v.basis)],
    ["Annualised cost of carry", `${n(v.impliedCarryPctContinuous)}%`, "The yearly interest rate the futures premium implies. Well above the risk-free rate means expensive futures (often heavy long demand)."],
    ["Fair value (near month)", n(v.fairValue), `Spot carried forward at the ${n(p.r * 100, 1)}% risk-free rate, before dividends.`],
    ["Mispricing vs fair value", v.mispricing === null ? "—" : `${n(v.mispricing)} (${n(v.mispricingPct, 3)}%)`, "Positive: futures richer than fair value; negative: cheaper. Small gaps are normal (dividends, costs).", tone(v.mispricing)],
    ["Implied dividend yield", v.impliedDividendYieldPct === null ? "—" : `${n(v.impliedDividendYieldPct)}%`, "The dividend yield that would explain the gap between fair value and the market price."],
    ...(v.rollSpread !== null ? [["Roll spread (next − near)", `${n(v.rollSpread)} (${n(v.rollSpreadPct)}%)`, "Cost of rolling a long position to the next month.", tone(v.rollSpread)] as [string, string, string, string]] : []),
    ...(v.rollCarryPctContinuous !== null ? [["Roll carry (annualised)", `${n(v.rollCarryPctContinuous)}%`, "The carry rate implied between the near and next months."] as [string, string, string]] : []),
    ...(v.rolloverPct !== null ? [["Rollover", `${n(v.rolloverPct, 1)}%`, "Share of open interest already in the next months: high near expiry means positions are being carried forward."] as [string, string, string]] : []),
  ];
  return (
    <section aria-labelledby="futa" className="overflow-hidden rounded-2xl border border-line bg-panel">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-5 py-3">
        <h2 id="futa" className="text-sm font-semibold">Futures analytics <span className="font-normal text-muted">· Python quant engine</span></h2>
        <span className="text-xs text-muted">From live prices of the {p.contracts} nearest contract{p.contracts === 1 ? "" : "s"}</span>
      </div>
      <dl className="divide-y divide-line text-sm">
        {rows.map(([k, val, help, cls]) => (
          <div key={k} className="grid gap-1 px-5 py-2.5 sm:grid-cols-[14rem_10rem_1fr] sm:items-baseline">
            <dt className="text-soft">{k}</dt>
            <dd className={`font-mono font-semibold ${cls ?? ""}`}>{val}</dd>
            <dd className="text-xs text-muted">{help}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
