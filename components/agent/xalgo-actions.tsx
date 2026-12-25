"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";

const btn = "rounded border px-2 py-1 text-[11px]";
const input = "max-w-full rounded border border-line bg-panel px-1.5 py-0.5 text-[11px]";
async function post(body: unknown) {
  const r = await fetch("/api/agent/xalgo", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  return { ok: r.ok, j: j as Record<string, unknown> };
}
const errOf = (j: Record<string, unknown>) => String(j.error ?? j.message ?? "Not done.");

/** Emergency controls. Stopping is immediate; releasing asks for the owner's password again. */
export function EmergencyControls({ actions }: { actions: { id: string; label: string; safe: boolean; effect: string }[] }) {
  const router = useRouter();
  const [msg, setMsg] = useState<string | null>(null);
  const [password, setPassword] = useState("");
  const [reason, setReason] = useState("");
  const run = async (control: string, safe: boolean) => {
    if (!safe && !password) { setMsg("Enter your password to release a control."); return; }
    const { ok, j } = await post({ action: "control", control, reason, password: safe ? undefined : password });
    setMsg(ok ? `${control.replace(/_/g, " ")}: recorded in the audit log.` : errOf(j)); setPassword("");
    if (ok) router.refresh();
  };
  const cancel = async () => {
    if (!confirm("Cancel all pending XAlgo orders (paper and awaiting approval)? Positions are not closed.")) return;
    const { ok, j } = await post({ action: "cancel_pending" });
    setMsg(ok ? `Cancel requested for ${j.cancelled} order(s).` : errOf(j)); if (ok) router.refresh();
  };
  const reconcile = async () => { const { ok, j } = await post({ action: "reconcile" }); setMsg(ok ? `Reconciled: ${j.updated}/${j.checked} updated. ${((j.notes as string[]) ?? []).join(" ")}` : errOf(j)); if (ok) router.refresh(); };
  return (
    <div className="space-y-2" data-testid="xalgo-emergency">
      <label className="flex flex-wrap items-center gap-2 text-[11px]">Reason <input className={`${input} w-64`} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} /></label>
      <div className="grid gap-2 sm:grid-cols-2">
        {actions.map((a) => (
          <div key={a.id} className={`rounded-lg border p-2 ${a.safe ? "border-red-500/40 bg-red-500/5" : "border-emerald-500/40 bg-emerald-500/5"}`}>
            <button type="button" onClick={() => run(a.id, a.safe)} className={`${btn} ${a.safe ? "border-red-600 bg-red-600 text-white" : "border-emerald-700 text-emerald-800"}`}>{a.label}</button>
            <p className="mt-1 text-[11px] text-soft">{a.effect}</p>
          </div>
        ))}
      </div>
      <label className="flex flex-wrap items-center gap-2 text-[11px]">Password (to release) <input type="password" autoComplete="current-password" className={input} value={password} onChange={(e) => setPassword(e.target.value)} /></label>
      <div className="flex flex-wrap gap-2">
        <button type="button" onClick={cancel} className={`${btn} border-amber-600 text-amber-800`}>Cancel pending orders (separate workflow)</button>
        <button type="button" onClick={reconcile} className={`${btn} border-sky-600 text-sky-800`}>Reconcile orders and positions</button>
      </div>
      {msg && <p className="text-[11px] text-muted" role="status">{msg}</p>}
    </div>
  );
}

/** Risk configuration editor: the server sanitises every field. */
export function RiskConfigForm({ config }: { config: Record<string, unknown> }) {
  const router = useRouter();
  const [text, setText] = useState(JSON.stringify(config, null, 2));
  const [msg, setMsg] = useState<string | null>(null);
  const save = async () => {
    let parsed: unknown;
    try { parsed = JSON.parse(text); } catch { setMsg("Not valid JSON."); return; }
    const { ok, j } = await post({ action: "config", config: parsed });
    if (ok) { setText(JSON.stringify(j.config, null, 2)); setMsg("Saved (out-of-range values were reset to defaults). Audited."); router.refresh(); } else setMsg(errOf(j));
  };
  return (
    <div className="space-y-2">
      <textarea aria-label="Risk configuration" className="h-80 w-full rounded border border-line bg-panel p-2 font-mono text-[11px]" value={text} onChange={(e) => setText(e.target.value)} />
      <button type="button" onClick={save} className={`${btn} border-purple-600 bg-purple-600 text-white`}>Save risk configuration</button>
      {msg && <p className="text-[11px] text-muted" role="status">{msg}</p>}
    </div>
  );
}

/** Defines an algorithm (a registry strategy on one series) in research, paper or assisted mode, and runs it once. */
export function AlgorithmForm({ strategies, algorithms }: { strategies: { id: string; name: string }[]; algorithms: { id: string; mode: string }[] }) {
  const router = useRouter();
  const [f, setF] = useState({ id: "", name: "", strategy: strategies[0]?.id ?? "", series: "NSE:RELIANCE", mode: "paper", qty: 1 });
  const [msg, setMsg] = useState<string | null>(null);
  const save = async () => { const { ok, j } = await post({ action: "algorithm", algorithm: f }); setMsg(ok ? "Saved. Audited." : errOf(j)); if (ok) router.refresh(); };
  const run = async (algoId: string) => { const { ok, j } = await post({ action: "run", algoId }); setMsg(ok ? String(j.result) : errOf(j)); if (ok) router.refresh(); };
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-end gap-2 text-[11px]">
        <label className="max-w-full">Id <input className={input} value={f.id} onChange={(e) => setF({ ...f, id: e.target.value })} placeholder="reliance-ema" /></label>
        <label className="max-w-full">Name <input className={input} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></label>
        <label className="max-w-full">Strategy <select className={input} value={f.strategy} onChange={(e) => setF({ ...f, strategy: e.target.value })}>{strategies.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
        <label className="max-w-full">Series <input className={input} value={f.series} onChange={(e) => setF({ ...f, series: e.target.value.toUpperCase() })} /></label>
        <label className="max-w-full">Mode <select className={input} value={f.mode} onChange={(e) => setF({ ...f, mode: e.target.value })}><option value="research">Research (alerts only)</option><option value="paper">Paper</option><option value="assisted">Assisted</option></select></label>
        <label className="max-w-full">Qty <input type="number" min={1} className={`${input} w-20`} value={f.qty} onChange={(e) => setF({ ...f, qty: Number(e.target.value) })} /></label>
        <button type="button" onClick={save} className={`${btn} border-purple-600 bg-purple-600 text-white`}>Save algorithm</button>
      </div>
      {algorithms.length > 0 && <div className="flex flex-wrap gap-1">{algorithms.map((a) => <button key={a.id} type="button" onClick={() => run(a.id)} className={`${btn} border-sky-600 text-sky-800`}>Run {a.id} once ({a.mode})</button>)}</div>}
      {msg && <p className="text-[11px] text-muted" role="status">{msg}</p>}
    </div>
  );
}

/** A manual owner signal through the nine-step pipeline (paper or assisted). */
export function ManualSignal() {
  const router = useRouter();
  const [f, setF] = useState({ instrument: "NSE:RELIANCE", side: "BUY", qty: 1, price: "", stop: "", strategy: "manual", mode: "paper" });
  const [res, setRes] = useState<string | null>(null);
  const send = async () => {
    const { ok, j } = await post({ action: "signal", mode: f.mode, signal: { instrument: f.instrument, side: f.side, qty: f.qty, price: Number(f.price), stop: Number(f.stop), strategy: f.strategy, priceAt: new Date().toISOString(), validated: true, reason: "owner manual signal", id: `${Date.now()}` } });
    if (!ok) { setRes(errOf(j)); return; }
    const pl = j.pipeline as { steps: { n: number; name: string; ok: boolean; detail: string }[]; blockReason: string | null; destination: string };
    setRes(pl.steps.map((s) => `${s.ok ? "✓" : "✕"} ${s.n}. ${s.name}: ${s.detail}`).join("\n") + `\n→ ${pl.blockReason ?? `sent to ${pl.destination}`}`);
    router.refresh();
  };
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-end gap-2 text-[11px]">
        <label className="max-w-full">Instrument <input className={input} value={f.instrument} onChange={(e) => setF({ ...f, instrument: e.target.value.toUpperCase() })} /></label>
        <label className="max-w-full">Side <select className={input} value={f.side} onChange={(e) => setF({ ...f, side: e.target.value })}><option>BUY</option><option>SELL</option></select></label>
        <label className="max-w-full">Qty <input type="number" min={1} className={`${input} w-20`} value={f.qty} onChange={(e) => setF({ ...f, qty: Number(e.target.value) })} /></label>
        <label className="max-w-full">Price <input className={`${input} w-24`} value={f.price} onChange={(e) => setF({ ...f, price: e.target.value })} /></label>
        <label className="max-w-full">Stop <input className={`${input} w-24`} value={f.stop} onChange={(e) => setF({ ...f, stop: e.target.value })} /></label>
        <label className="max-w-full">Strategy <input className={`${input} w-28`} value={f.strategy} onChange={(e) => setF({ ...f, strategy: e.target.value })} /></label>
        <label className="max-w-full">Mode <select className={input} value={f.mode} onChange={(e) => setF({ ...f, mode: e.target.value })}><option value="paper">Paper</option><option value="assisted">Assisted</option></select></label>
        <button type="button" onClick={send} className={`${btn} border-sky-600 bg-sky-600 text-white`}>Run the pipeline</button>
      </div>
      {res && <pre className="whitespace-pre-wrap rounded border border-line bg-panel p-2 text-[11px]" data-testid="xalgo-pipeline-result">{res}</pre>}
    </div>
  );
}

export function AuthoriseButton({ orderId }: { orderId: number }) {
  const router = useRouter();
  const [msg, setMsg] = useState<string | null>(null);
  const go = async () => { const { ok, j } = await post({ action: "authorise", orderId }); setMsg(ok ? "Authorised and recorded; blocked because live execution is disabled." : errOf(j)); if (ok) router.refresh(); };
  return <span><button type="button" onClick={go} className={`${btn} border-purple-600 text-purple-800`}>Authorise</button>{msg && <span className="ml-1 text-[10px] text-muted">{msg}</span>}</span>;
}

export function BrokerSync() {
  const [r, setR] = useState<Record<string, unknown> | null>(null);
  const go = async () => { const x = await fetch("/api/agent/xalgo?what=broker"); setR(await x.json().catch(() => ({ error: "failed" }))); };
  return (
    <div className="space-y-2">
      <button type="button" onClick={go} className={`${btn} border-sky-600 text-sky-800`}>Read Dhan funds, positions, holdings and orders (read-only)</button>
      {r && <pre className="max-h-64 overflow-auto whitespace-pre-wrap rounded border border-line bg-panel p-2 text-[11px]">{r.connected === false ? "Dhan is not connected (Brokers page). Nothing was read." : JSON.stringify(r, null, 2)}</pre>}
    </div>
  );
}
