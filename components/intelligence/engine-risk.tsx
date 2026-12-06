"use client";
// Engine risk for an opened Strategy AI candidate (4.1A.4.6): Greeks including the higher-order ones, and
// full-revaluation scenarios. Loaded on demand; says why when the engine cannot answer.
import { useEffect, useState } from "react";
import type { EngineRisk } from "@/lib/intelligence/strategy/engine-risk";
import { fmt, inr, Loading } from "./ui";

const HIGHER = ["vanna", "volga", "charm", "speed", "zomma", "color", "veta", "ultima"] as const;

export function EngineRiskPanel({ u, id, expiry, spot }: { u: string; id: string; expiry: string; spot?: number | null }) {
  const [r, setR] = useState<EngineRisk | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    fetch(`/api/intelligence/strategy/risk?u=${encodeURIComponent(u)}&id=${encodeURIComponent(id)}&expiry=${encodeURIComponent(expiry)}${spot ? `&spot=${spot}` : ""}`)
      .then(async (res) => {
        const j = await res.json();
        if (!alive) return;
        if (!res.ok) setErr(j.error ?? "Engine risk failed");
        else setR(j.risk as EngineRisk);
      })
      .catch((e) => alive && setErr((e as Error).message));
    return () => { alive = false; };
  }, [u, id, expiry, spot]);
  if (err) return <p className="text-xs text-down">{err}</p>;
  if (!r) return <Loading label="Engine risk…" />;
  if (!r.available) return <p className="text-xs text-muted" data-testid="engine-risk">Engine risk unavailable: {r.reason}</p>;
  const g = r.greeks;
  const days = [...new Set(r.scenarios.map((s) => s.daysForward))];
  const moves = [...new Set(r.scenarios.map((s) => s.spotShockPct))];
  const at = (m: number, d: number) => r.scenarios.find((s) => s.spotShockPct === m && s.daysForward === d && s.volShock === 0);
  return (
    <div className="mt-2 space-y-2 rounded-lg border border-line p-3 text-xs" data-testid="engine-risk">
      <div className="flex flex-wrap gap-x-4 gap-y-1">
        <span>Δ {fmt(g.delta)}</span><span>Γ {fmt(g.gamma, 4)}</span><span>Θ {inr(g.theta)}/day</span><span>Vega {inr(g.vega)}/vol pt</span><span>ρ {inr(g.rho)}/pp</span>
        {r.cash.deltaCash1Pct !== null && <span>1% move ≈ {inr(r.cash.deltaCash1Pct)} (+{inr(r.cash.gammaCash1Pct)} convexity)</span>}
      </div>
      <div className="flex flex-wrap gap-x-4 gap-y-1 text-muted">{HIGHER.map((k) => <span key={k}>{k} {fmt(g[k], 5)}</span>)}</div>
      <table className="w-full text-right font-mono">
        <thead><tr className="text-muted"><th className="text-left font-normal">Spot move</th>{days.map((d) => <th key={d} className="font-normal">{d === 0 ? "now" : `+${d}d`}</th>)}</tr></thead>
        <tbody>{moves.map((m) => <tr key={m}><td className="text-left">{m > 0 ? "+" : ""}{m}%</td>{days.map((d) => { const s = at(m, d); return <td key={d} className={s && s.pnl < 0 ? "text-down" : "text-up"}>{s ? inr(s.pnl, 0) : "—"}</td>; })}</tr>)}</tbody>
      </table>
      <p className="text-[11px] text-muted">Python quant engine, full revaluation at unchanged IV (±3 vol points also computed; worst {r.worst ? inr(r.worst.pnl, 0) : "—"}). Rate {(r.assumptions.r * 100).toFixed(1)}%, {r.assumptions.dayCount}. {r.units}</p>
    </div>
  );
}
