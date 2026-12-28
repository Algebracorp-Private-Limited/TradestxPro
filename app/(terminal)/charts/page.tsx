import type { Metadata } from "next";
import { Suspense } from "react";
import { ChartTerminal } from "@/components/chart/chart-terminal";
import { getSessionUser } from "@/lib/auth";
import { isPlatformOwner } from "@/lib/agent/owner-account";
import { engineLocks } from "@/lib/xchart-suite/access";

export const metadata: Metadata = { title: "Advanced Chart" };

export default async function ChartsPage() {
  // Plan access for the Analysis Engines is decided here, on the server (same rules as the Suite workspaces).
  const user = await getSessionUser();
  const locks = user ? engineLocks({ plan: user.plan, trialEndsAt: user.trialEndsAt ? new Date(user.trialEndsAt) : null, owner: await isPlatformOwner(user) }) : {};
  return (
    <Suspense fallback={<p className="text-sm text-muted">Loading chart…</p>}>
      {/* The explanation (movement, trend, entry and exit, price ranges) is part of the terminal, under the chart. */}
      <ChartTerminal engineLocks={locks} />
    </Suspense>
  );
}
