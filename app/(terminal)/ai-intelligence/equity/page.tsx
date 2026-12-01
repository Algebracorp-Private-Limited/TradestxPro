import type { Metadata } from "next";
import { EquityAI } from "@/components/intelligence/equity-view";
import { EquityAdminTabs } from "@/components/agent/equity-tabs";
import { getSessionUser } from "@/lib/auth";
import { isAdmin } from "@/lib/admin";
import { agentsEnabled } from "@/lib/agent/http";

export const metadata: Metadata = { title: "Equity AI" };

export default async function EquityPage() {
  // Admins also get the private Equity Agent (actionable buy levels); everyone else sees the page unchanged.
  const admin = isAdmin(await getSessionUser().catch(() => null)) && agentsEnabled();
  return (
    <div className="space-y-4">
      <header>
        <h1 className="text-xl font-semibold tracking-tight">Equity AI</h1>
        <p className="text-sm text-muted">Conditional trade setups for NSE stocks: entry, confirmation, stop-loss, targets, sizing and costs, with reasons to avoid.</p>
      </header>
      {admin ? <EquityAdminTabs /> : <EquityAI />}
    </div>
  );
}
