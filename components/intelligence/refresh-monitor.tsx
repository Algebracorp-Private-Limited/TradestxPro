"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

/** Owner button: re-read prices and evidence for every monitored recommendation now, then reload the page. */
export function RefreshMonitor() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const run = async () => {
    setBusy(true); setMsg(null);
    try {
      const r = await fetch("/api/agent/xintelligence/monitor/refresh", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) setMsg(d.error ?? "Refresh failed.");
      else if (d.skipped) setMsg(d.skipped);
      else { setMsg(`Read ${d.read} of ${d.total} instruments.`); router.refresh(); }
    } catch { setMsg("Refresh failed: network error."); }
    setBusy(false);
  };
  return (
    <span className="inline-flex items-center gap-2 text-xs">
      <button type="button" onClick={run} disabled={busy} data-testid="oc-refresh" className="rounded bg-purple-600 px-3 py-1 font-medium text-white disabled:opacity-60">{busy ? "Refreshing…" : "Refresh prices"}</button>
      {msg && <span role="status" className="text-muted">{msg}</span>}
    </span>
  );
}
