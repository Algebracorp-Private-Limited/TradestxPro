"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";

/** Runs one bounded discovery batch for the chosen lanes (owner only); the page then shows the new coverage. */
export function RunDiscovery({ lanes }: { lanes: { id: string; label: string }[] }) {
  const router = useRouter();
  const [pick, setPick] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const run = async () => {
    setBusy(true); setMsg(null);
    const r = await fetch("/api/agent/xintelligence/discovery", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "run", lanes: pick }) }).catch(() => null);
    const b = r ? await r.json().catch(() => null) : null;
    setBusy(false);
    if (!r?.ok) { setMsg(b?.error ?? "The request failed."); return; }
    setMsg(b.skipped ?? `${b.lanes.reduce((a: number, l: { claimed: number }) => a + l.claimed, 0)} instruments analysed, ${b.lanes.reduce((a: number, l: { archived: number }) => a + l.archived, 0)} new recommendations archived.`);
    router.refresh();
  };
  return (
    <div className="space-y-2 text-xs" data-testid="discovery-run">
      <div className="flex flex-wrap gap-1.5">
        {lanes.map((l) => (
          <label key={l.id} className={`cursor-pointer rounded-full border px-2 py-0.5 ${pick.includes(l.id) ? "border-indigo-500 bg-indigo-500/10 text-indigo-700" : "border-line"}`}>
            <input type="checkbox" className="sr-only" checked={pick.includes(l.id)} onChange={(e) => setPick((p) => (e.target.checked ? [...p, l.id] : p.filter((x) => x !== l.id)))} />{l.label}
          </label>
        ))}
      </div>
      <button onClick={run} disabled={busy} className="rounded-lg bg-indigo-600 px-3 py-1.5 font-semibold text-white disabled:opacity-40">{busy ? "Running…" : pick.length ? "Run one batch for the selected lanes" : "Run one batch for every lane"}</button>
      <p className="text-muted">One batch analyses two instruments per lane (about 45 seconds at most) and continues each lane&apos;s run from its checkpoint. The scheduler does the same every few minutes once configured.</p>
      {msg && <p role="status" className="text-indigo-700">{msg}</p>}
    </div>
  );
}
