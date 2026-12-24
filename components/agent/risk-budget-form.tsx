"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import type { RiskConfig } from "@/lib/intelligence/xi/xrisk-engine";

const FIELDS: [keyof RiskConfig, string][] = [
  ["capital", "Capital (₹)"], ["maxRiskPerTrade", "Max risk per trade (₹)"], ["maxCapitalPerTrade", "Max capital per trade (₹)"],
  ["dailyLossLimit", "Daily loss limit (₹)"], ["weeklyLossLimit", "Weekly loss limit (₹)"], ["maxPortfolioExposurePct", "Max portfolio exposure (%)"],
  ["maxLeverage", "Max leverage (×)"], ["maxPositions", "Max positions"], ["maxCorrelation", "Correlation threshold (ρ)"],
  ["maxCorrelatedPositions", "Max correlated positions"], ["maxConcentrationPct", "Max sector concentration (%)"],
  ["minLiquidity", "Min median daily value (₹)"], ["maxSpreadPct", "Max spread (%)"], ["maxGapLossPerTrade", "Max gap loss per trade (₹)"],
];

/** XI.17: the owner's risk budget. Saved to the owner's agent settings; it only changes research sizing and checks. */
export function RiskBudgetForm({ config, saved }: { config: RiskConfig; saved: boolean }) {
  const router = useRouter();
  const [v, setV] = useState<Record<string, string>>(Object.fromEntries(FIELDS.map(([k]) => [k, String(config[k])])));
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    setBusy(true); setMsg(null);
    try {
      const r = await fetch("/api/agent/xintelligence/xrisk", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(Object.fromEntries(Object.entries(v).map(([k, x]) => [k, Number(x)]))) });
      const b = (await r.json().catch(() => ({}))) as { error?: string; config?: RiskConfig };
      if (!r.ok || !b.config) setMsg(b.error ?? "Not saved.");
      else { setV(Object.fromEntries(FIELDS.map(([k]) => [k, String(b.config![k])]))); setMsg("Saved. Values outside the allowed range were clamped."); router.refresh(); }
    } finally { setBusy(false); }
  };
  return (
    <details className="rounded-xl border border-line bg-panel p-3 text-xs" data-testid="xr-budget">
      <summary className="cursor-pointer font-semibold">Risk budget {saved ? "(saved)" : "(defaults: not yet saved)"}</summary>
      <div className="mt-2 grid gap-2 sm:grid-cols-3 lg:grid-cols-5">
        {FIELDS.map(([k, label]) => (
          <label key={k} className="flex flex-col gap-1 text-muted">{label}
            <input inputMode="decimal" value={v[k]} onChange={(e) => setV({ ...v, [k]: e.target.value })} className="rounded border border-line bg-panel px-2 py-1 text-ink" />
          </label>
        ))}
      </div>
      <div className="mt-2 flex items-center gap-3">
        <button type="button" disabled={busy} onClick={submit} className="rounded bg-sky-600 px-3 py-1.5 font-medium text-white disabled:opacity-50">Save budget</button>
        {msg && <span className="text-soft">{msg}</span>}
      </div>
    </details>
  );
}
