"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";

const btn = "rounded border px-2 py-1 text-[11px]";
const input = "max-w-full rounded border border-line bg-panel px-1.5 py-0.5 text-[11px]";
async function post(body: unknown) {
  const r = await fetch("/api/admin/compliance", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const j = (await r.json().catch(() => ({}))) as Record<string, unknown>;
  return { ok: r.ok, j, err: String(j.error ?? j.message ?? "Not done.") };
}

/** Records a register entry. Recording never verifies the entry and never unlocks anything. */
export function EntryForm({ kinds }: { kinds: { id: string; label: string }[] }) {
  const router = useRouter();
  const [f, setF] = useState({ kind: kinds[0]?.id ?? "", title: "", reference: "", issuer: "", issuedOn: "", validUntil: "", notes: "" });
  const [msg, setMsg] = useState<string | null>(null);
  const save = async () => {
    const { ok, err } = await post({ action: "record", entry: { ...f, issuedOn: f.issuedOn || null, validUntil: f.validUntil || null } });
    setMsg(ok ? "Recorded (not verified). Nothing was unlocked." : err);
    if (ok) { setF({ ...f, title: "", reference: "", issuer: "", issuedOn: "", validUntil: "", notes: "" }); router.refresh(); }
  };
  return (
    <div className="space-y-2" data-testid="compliance-entry-form">
      <div className="flex flex-wrap items-end gap-2 text-[11px]">
        <label className="max-w-full">Item <select className={input} value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value })}>{kinds.map((k) => <option key={k.id} value={k.id}>{k.label}</option>)}</select></label>
        <label className="max-w-full">Title <input className={input} value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} maxLength={160} /></label>
        <label className="max-w-full">Reference / number <input className={input} value={f.reference} onChange={(e) => setF({ ...f, reference: e.target.value })} maxLength={120} /></label>
        <label className="max-w-full">Issuer <input className={input} value={f.issuer} onChange={(e) => setF({ ...f, issuer: e.target.value })} maxLength={120} /></label>
        <label className="max-w-full">Issued <input type="date" className={input} value={f.issuedOn} onChange={(e) => setF({ ...f, issuedOn: e.target.value })} /></label>
        <label className="max-w-full">Valid until <input type="date" className={input} value={f.validUntil} onChange={(e) => setF({ ...f, validUntil: e.target.value })} /></label>
      </div>
      <label className="block text-[11px]">Notes <textarea className={`${input} h-14 w-full`} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} maxLength={1000} /></label>
      <button type="button" onClick={save} className={`${btn} border-sky-600 bg-sky-600 text-white`}>Record entry</button>
      {msg && <p className="text-[11px] text-muted" role="status">{msg}</p>}
    </div>
  );
}

/** Independent verification of one entry (password, verifier and evidence) and removal. */
export function EntryActions({ id, verified }: { id: string; verified: boolean }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [f, setF] = useState({ verifier: "", evidence: "", password: "" });
  const [msg, setMsg] = useState<string | null>(null);
  const verify = async () => { const { ok, err } = await post({ action: "verify", id, ...f }); setMsg(ok ? "Verified and audited. Gates are unchanged." : err); setF({ ...f, password: "" }); if (ok) { setOpen(false); router.refresh(); } };
  const remove = async () => { if (!confirm("Remove this register entry? The removal is audited.")) return; const { ok, err } = await post({ action: "remove", id }); setMsg(ok ? "Removed." : err); if (ok) router.refresh(); };
  return (
    <span className="inline-flex flex-col gap-1">
      <span className="flex gap-1">
        {!verified && <button type="button" onClick={() => setOpen(!open)} className={`${btn} border-emerald-700 text-emerald-800`}>Verify</button>}
        <button type="button" onClick={remove} className={`${btn} border-line text-soft`}>Remove</button>
      </span>
      {open && (
        <span className="flex flex-col gap-1 text-[11px]">
          <input className={input} placeholder="Verified by" value={f.verifier} onChange={(e) => setF({ ...f, verifier: e.target.value })} />
          <input className={input} placeholder="Evidence checked (public register URL, date)" value={f.evidence} onChange={(e) => setF({ ...f, evidence: e.target.value })} />
          <input type="password" autoComplete="current-password" className={input} placeholder="Your password" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} />
          <button type="button" onClick={verify} className={`${btn} border-emerald-700 bg-emerald-700 text-white`}>Confirm verification</button>
        </span>
      )}
      {msg && <span className="text-[10px] text-muted">{msg}</span>}
    </span>
  );
}

/** Audited activation request for a restricted gate. It records the request only; the gate does not change. */
export function ActivationForm({ gates }: { gates: { id: string; label: string }[] }) {
  const router = useRouter();
  const [f, setF] = useState({ gate: gates[0]?.id ?? "", reason: "", password: "" });
  const [msg, setMsg] = useState<string | null>(null);
  const go = async () => {
    const { ok, j, err } = await post({ action: "activate", ...f });
    const a = j.activation as { status: string } | undefined;
    setMsg(ok ? `Request recorded: ${a?.status}. The feature stays disabled until a reviewed release changes it.` : err); setF({ ...f, password: "" });
    if (ok) router.refresh();
  };
  return (
    <div className="space-y-2" data-testid="compliance-activation-form">
      <div className="flex flex-wrap items-end gap-2 text-[11px]">
        <label className="max-w-full">Feature <select className={input} value={f.gate} onChange={(e) => setF({ ...f, gate: e.target.value })}>{gates.map((g) => <option key={g.id} value={g.id}>{g.label}</option>)}</select></label>
        <label className="max-w-full">Reason <input className={`${input} w-64`} value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })} maxLength={500} /></label>
        <label className="max-w-full">Password <input type="password" autoComplete="current-password" className={input} value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} /></label>
        <button type="button" onClick={go} className={`${btn} border-amber-600 text-amber-800`}>Request activation review</button>
      </div>
      {msg && <p className="text-[11px] text-muted" role="status">{msg}</p>}
    </div>
  );
}
