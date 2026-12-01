"use client";

import { useState } from "react";
import { EquityAI } from "@/components/intelligence/equity-view";
import { EquityAgentApp } from "./equity-app";

/** Admin-only wrapper on the Equity AI page: your private Equity Agent next to the shared research view. */
export function EquityAdminTabs() {
  const [tab, setTab] = useState<"agent" | "research">("agent");
  return (
    <div className="space-y-4">
      <div className="inline-flex rounded-xl border border-line bg-panel p-1 text-sm" role="tablist">
        {([["agent", "My Equity Agent (private)"], ["research", "Equity AI research"]] as const).map(([k, label]) => (
          <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)} className={`rounded-lg px-3 py-1.5 ${tab === k ? "bg-accent font-semibold text-ink" : "text-muted hover:text-soft"}`}>{label}</button>
        ))}
      </div>
      <div hidden={tab !== "agent"}><EquityAgentApp /></div>
      <div hidden={tab !== "research"}><EquityAI /></div>
    </div>
  );
}
