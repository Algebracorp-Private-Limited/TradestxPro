// Shared XChart Suite UI pieces (XA.03): page shell with the light default, readiness badge and data chips.
import type { ReactNode } from "react";
import { FINANCIAL_COLORS } from "@/lib/xchart-pro/tokens";
import { readinessLabel, type SuiteProduct } from "@/lib/xchart-suite/products";
import type { DataCapability } from "@/lib/xchart-pro/contracts/market-data";

/** Fills the terminal's main area; uses the light palette unless the user chose a theme (see globals.css). */
export function SuiteShell({ children }: { children: ReactNode }) {
  return <div className="suite-default-light -m-4 min-h-full space-y-6 p-4 sm:-m-6 sm:p-6">{children}</div>;
}

const BADGE: Record<string, string> = { "Needs data": FINANCIAL_COLORS.warning, "Awaiting deployment": FINANCIAL_COLORS.warning, Planned: FINANCIAL_COLORS.neutral, "In development": FINANCIAL_COLORS.neutral, Available: FINANCIAL_COLORS.entry, Operational: FINANCIAL_COLORS.entry };

/** Status as text with a shape; colour is only a secondary cue. */
export function ReadinessBadge({ p }: { p: SuiteProduct }) {
  const label = readinessLabel(p);
  const c = BADGE[label] ?? FINANCIAL_COLORS.neutral;
  return (
    <span data-testid={`readiness-${p.id}`} className="inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[11px] font-medium" style={{ borderColor: c, color: c }}>
      <span aria-hidden className="h-1.5 w-1.5 rounded-full" style={{ background: c }} />
      {label}
    </span>
  );
}

const DATA_LABEL: Record<DataCapability, string> = {
  ohlcv: "Bars", volume: "Volume", oi: "Open interest", "option-chain": "Option chain", greeks: "Greeks", iv: "Implied volatility",
  depth: "Market depth", trades: "Trades", "classified-trades": "Trades with side", "order-events": "Order events", basis: "Basis", "session-calendar": "Expiry calendar",
};

export function DataChips({ p, optional = false }: { p: SuiteProduct; optional?: boolean }) {
  const list = optional ? p.data.optional : p.data.required;
  return (
    <span className="inline-flex flex-wrap gap-1" aria-label={`${optional ? "Optional" : "Required"} data`}>
      {list.map((d) => <span key={d} className="rounded border border-line px-1.5 py-0.5 text-[10px] text-muted">{DATA_LABEL[d]}</span>)}
    </span>
  );
}
