"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";

/** XI.20: records a CORRECTION event. Nothing already recorded is changed; the correction is a new, dated entry. */
export function ArchiveCorrection({ recId, events }: { recId: number; events: { id: number; version: number; label: string }[] }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [eventId, setEventId] = useState("");
  const [reason, setReason] = useState("");
  const [exitPrice, setExitPrice] = useState("");
  const [outcome, setOutcome] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  if (!open) {
    return <button type="button" onClick={() => setOpen(true)} className="rounded border border-gold/40 px-2 py-1 text-xs text-gold hover:bg-gold/10">Record a correction…</button>;
  }
  const submit = async () => {
    setBusy(true);
    setMsg(null);
    try {
      const r = await fetch("/api/agent/archive/correct", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ recId, eventId: eventId || null, reason, exitPrice: exitPrice.trim() === "" ? null : exitPrice, outcome: outcome || null }),
      });
      const b = (await r.json().catch(() => ({}))) as { error?: string; event?: { version: number } };
      if (!r.ok) setMsg(b.error ?? "The correction was not recorded.");
      else {
        setMsg(`Recorded as version ${b.event?.version}.`);
        setReason(""); setExitPrice(""); setOutcome(""); setEventId("");
        router.refresh();
      }
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="mt-2 space-y-2 rounded-lg border border-gold/40 bg-gold/5 p-3 text-xs" data-testid="archive-correction">
      <p className="text-muted">A correction is added as a new event. The original recommendation and the event you correct stay exactly as recorded.</p>
      <div className="flex flex-wrap gap-2">
        <label className="flex flex-col gap-1">Event corrected
          <select value={eventId} onChange={(e) => setEventId(e.target.value)} className="rounded border border-line bg-panel px-2 py-1">
            <option value="">(the recommendation in general)</option>
            {events.map((e) => <option key={e.id} value={e.id}>v{e.version} {e.label}</option>)}
          </select>
        </label>
        <label className="flex flex-col gap-1">Corrected exit price
          <input inputMode="decimal" value={exitPrice} onChange={(e) => setExitPrice(e.target.value)} className="w-28 rounded border border-line bg-panel px-2 py-1" />
        </label>
        <label className="flex flex-col gap-1">Corrected outcome
          <select value={outcome} onChange={(e) => setOutcome(e.target.value)} className="rounded border border-line bg-panel px-2 py-1">
            <option value="">(unchanged)</option>
            {["profit", "loss", "breakeven", "not_triggered", "expired", "cancelled", "failed"].map((o) => <option key={o} value={o}>{o.replace("_", " ")}</option>)}
          </select>
        </label>
      </div>
      <label className="flex flex-col gap-1">Reason (required)
        <textarea value={reason} onChange={(e) => setReason(e.target.value)} rows={2} className="rounded border border-line bg-panel px-2 py-1" />
      </label>
      <div className="flex items-center gap-2">
        <button type="button" disabled={busy || reason.trim().length < 5} onClick={submit} className="rounded bg-gold/80 px-3 py-1 font-medium text-white disabled:opacity-50">Record correction</button>
        <button type="button" onClick={() => setOpen(false)} className="rounded border border-line px-3 py-1">Cancel</button>
        {msg && <span className="text-muted">{msg}</span>}
      </div>
    </div>
  );
}
