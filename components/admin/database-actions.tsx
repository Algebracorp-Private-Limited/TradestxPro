"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";

const input = "max-w-full rounded border border-line bg-panel px-2 py-1 text-xs";

/** XI.25A.01 owner-only apply form. Applies exactly the plan shown (its token), after password and typed confirmation. */
export function ApplyMigrations({ token, pending }: { token: string; pending: string[] }) {
  const router = useRouter();
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true); setMsg(null);
    const r = await fetch("/api/admin/database", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "apply", token, confirm, password }) }).catch(() => null);
    const b = r ? await r.json().catch(() => null) : null;
    setBusy(false); setPassword("");
    if (r?.ok) { setMsg({ ok: true, text: b?.applied?.length ? `Applied: ${b.applied.join(", ")}.` : "Nothing to apply." }); router.refresh(); }
    else setMsg({ ok: false, text: b?.error ?? "The request failed." });
  };
  return (
    <form onSubmit={submit} className="space-y-2 text-xs" data-testid="db-apply">
      <p>Applies <b>{pending.length}</b> migration{pending.length === 1 ? "" : "s"} in order, each in its own transaction: {pending.join(", ")}. Take a Neon branch backup first (see below).</p>
      <div className="flex flex-wrap items-end gap-2">
        <label className="max-w-full">Type <code className="rounded bg-amber-500/10 px-1 text-amber-800">APPLY {token}</code>
          <input aria-label="Confirmation" className={`${input} block w-64`} value={confirm} onChange={(e) => setConfirm(e.target.value)} autoComplete="off" /></label>
        <label className="max-w-full">Your password
          <input aria-label="Password" type="password" className={`${input} block w-48`} value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" /></label>
        <button disabled={busy || confirm.trim() !== `APPLY ${token}` || !password} className="rounded-lg bg-amber-600 px-3 py-1.5 font-semibold text-white disabled:opacity-40">{busy ? "Applying…" : "Apply reviewed plan"}</button>
      </div>
      {msg && <p className={msg.ok ? "text-up" : "text-down"} role="status">{msg.text}</p>}
    </form>
  );
}
