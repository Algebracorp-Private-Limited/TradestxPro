"use client";
import { useState } from "react";
import type { OverlayPrefs } from "@/lib/xchart-pro/xintel-overlays";

/**
 * XI.19 "SHOW AGENT RECOMMENDATIONS ON XCHART" (default OFF). It sets the XI.03 overlay preference for the XChart
 * workspace; it is display only and never starts or stops monitoring.
 */
export function XChartAgentToggle({ prefs }: { prefs: OverlayPrefs }) {
  const [on, setOn] = useState(prefs.recommendations);
  const [msg, setMsg] = useState<string | null>(null);
  const set = async (next: boolean) => {
    setMsg(null);
    const r = await fetch("/api/agent/chart-overlays", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ws: "charts", prefs: { ...prefs, recommendations: next } }) });
    if (r.ok) { setOn(next); setMsg(next ? "Agent recommendations will show on XChart." : "XChart shows no agent recommendations. Monitoring continues."); }
    else setMsg("Not saved.");
  };
  return (
    <div className="flex flex-wrap items-center gap-3" data-testid="oc-xchart-toggle">
      <label className="flex items-center gap-2 font-semibold">
        <input type="checkbox" checked={on} onChange={(e) => set(e.target.checked)} className="h-4 w-4 accent-purple-600" />
        SHOW AGENT RECOMMENDATIONS ON XCHART
      </label>
      <span className={on ? "text-purple-700" : "text-muted"}>{on ? "ON" : "OFF"}</span>
      {msg && <span className="text-soft">{msg}</span>}
    </div>
  );
}
