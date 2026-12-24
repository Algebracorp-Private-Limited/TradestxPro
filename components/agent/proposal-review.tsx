"use client";
import { useState } from "react";

/** Records the owner's review of an XI.22 improvement proposal. It never changes a live decision rule. */
export function ProposalReview({ id, current }: { id: string; current: string | null }) {
  const [status, setStatus] = useState(current ?? "");
  const [msg, setMsg] = useState<string | null>(null);
  const save = async (s: string) => {
    const r = await fetch("/api/agent/xintelligence/journal", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id, status: s, note: "" }) });
    if (r.ok) { setStatus(s); setMsg("Recorded. Live rules are unchanged."); } else setMsg("Not saved.");
  };
  return (
    <span className="flex flex-wrap items-center gap-1">
      {["under evaluation", "accepted for testing", "rejected"].map((s) => (
        <button key={s} type="button" onClick={() => save(s)} className={`rounded border px-1.5 py-0.5 text-[10px] ${status === s ? "border-purple-600 bg-purple-600 text-white" : "border-line text-soft"}`}>{s}</button>
      ))}
      {msg && <span className="text-[10px] text-muted">{msg}</span>}
    </span>
  );
}
