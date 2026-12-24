import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getSessionUser } from "@/lib/auth";
import { isAdmin } from "@/lib/admin";
import { ownerUserId } from "@/lib/agent/store";
import { flagStates } from "@/lib/flags";
import { CATEGORIES, categoryReadiness, effectiveGate, entryStatus, FEATURE_GATES, ITEM_KINDS, LAYERS, RESTRICTED } from "@/lib/compliance/register";
import { loadRegister } from "@/lib/compliance/server";
import { ActivationForm, EntryActions, EntryForm } from "@/components/admin/compliance-forms";

export const dynamic = "force-dynamic";
export async function generateMetadata(): Promise<Metadata> {
  return isAdmin(await getSessionUser()) ? { title: "Regulatory and compliance control panel", robots: { index: false, follow: false } } : {};
}

const card = "rounded-xl border border-line bg-panel p-3 text-xs";
const GATE_TONE: Record<string, string> = { RETAINED: "bg-emerald-500/10 text-emerald-800 border-emerald-500/40", "OWNER ONLY": "bg-purple-500/10 text-purple-800 border-purple-500/40", DISABLED: "bg-red-500/10 text-red-700 border-red-500/40", "DISABLED PENDING SEPARATE AUTHORIZATION": "bg-amber-500/10 text-amber-800 border-amber-500/40" };
const STATUS_TONE: Record<string, string> = { verified: "text-up", expiring: "text-amber-700", recorded: "text-sky-700", expired: "text-down", missing: "text-soft" };
const label = (id: string) => ITEM_KINDS.find((k) => k.id === id)?.label ?? id;

/** XI.24 Regulatory and compliance control panel (administrators). */
export default async function CompliancePage() {
  const user = await getSessionUser();
  if (!isAdmin(user)) notFound();
  const now = new Date();
  const reg = await loadRegister((await ownerUserId().catch(() => null))?.id ?? user!.id);
  const groups = [...new Set(ITEM_KINDS.map((k) => k.group))];
  const flags = flagStates();
  return (
    <div className="space-y-4" data-testid="compliance">
      <header className="space-y-1">
        <h1 className="text-xl font-semibold">Regulatory and compliance control panel</h1>
        <p className="text-sm text-muted">The register records certifications, registrations, approvals and documents. Recording or verifying an entry never unlocks a feature: restricted features are fixed in code and change only after independent verification, an audited activation request and a reviewed release. NISM certification is not a SEBI registration. Requirements below are a checklist to verify against current regulations, not legal advice.</p>
      </header>

      <section className={card} data-testid="compliance-gates">
        <h2 className="mb-2 font-semibold">Feature gates</h2>
        <div className="grid gap-2 sm:grid-cols-3">
          {FEATURE_GATES.map((g) => <div key={g.id} className={`rounded-lg border p-2 ${GATE_TONE[effectiveGate(g.id)]}`}><p className="font-medium">{g.label}</p><p className="text-[11px] font-semibold">{effectiveGate(g.id)}</p></div>)}
        </div>
        <p className="mt-2 text-muted">Deployment flags: {flags.map((f) => `${f.flag} ${f.enabled ? "on" : "off"}`).join(" · ")}. LIVE_EXECUTION cannot be enabled. Actionable flags only open owner-only pages; they never make research public.</p>
      </section>

      <section className={card}>
        <h2 className="mb-2 font-semibold">Requirements by service</h2>
        <div className="grid gap-2 md:grid-cols-2">
          {CATEGORIES.map((c) => { const r = categoryReadiness(c, reg.entries, now); return (
            <div key={c.id} className="rounded-lg border border-line p-2">
              <p className="font-medium">{c.label}</p>
              <p className="text-[11px] text-soft">{c.note}</p>
              {r.length ? <ul className="mt-1">{r.map((x) => <li key={x.item} className="flex justify-between gap-2 border-t border-line py-0.5"><span>{label(x.item)}</span><span className={`font-medium ${STATUS_TONE[x.status]}`}>{x.status}</span></li>)}</ul> : <p className="mt-1 text-[11px] text-up">No registration items; keep analytics non-advisory.</p>}
            </div>
          ); })}
        </div>
      </section>

      <section className={card}>
        <h2 className="mb-2 font-semibold">Register</h2>
        {groups.map((g) => (
          <div key={g} className="mb-2">
            <h3 className="text-[11px] font-semibold uppercase tracking-wide text-purple-700">{g}</h3>
            <div className="overflow-x-auto"><table className="w-full min-w-[900px]"><tbody>
              {ITEM_KINDS.filter((k) => k.group === g).map((k) => { const es = reg.entries.filter((e) => e.kind === k.id); return es.length ? es.map((e) => { const st = entryStatus(e, now); return (
                <tr key={e.id} className="border-t border-line align-top"><td className="py-1 pr-2 font-medium">{k.label}</td><td className="pr-2">{e.title}{e.reference ? ` · ${e.reference}` : ""}{e.issuer ? ` · ${e.issuer}` : ""}</td><td className="pr-2 whitespace-nowrap">{e.issuedOn ?? "—"} → {e.validUntil ?? "—"}</td><td className={`pr-2 font-medium ${STATUS_TONE[st]}`}>{st}{e.verification ? <span className="block text-[10px] font-normal text-soft">by {e.verification.by}: {e.verification.evidence}</span> : null}</td><td><EntryActions id={e.id} verified={Boolean(e.verification)} /></td></tr>
              ); }) : <tr key={k.id} className="border-t border-line"><td className="py-1 pr-2 font-medium">{k.label}</td><td className="text-soft" colSpan={4}>Not recorded</td></tr>; })}
            </tbody></table></div>
          </div>
        ))}
        <h3 className="mt-3 text-[11px] font-semibold">Record an entry</h3>
        <EntryForm kinds={ITEM_KINDS.map((k) => ({ id: k.id, label: k.label }))} />
      </section>

      <section className={card}>
        <h2 className="mb-2 font-semibold">Activation workflow</h2>
        <p className="mb-2 text-soft">1. Record every required item. 2. Verify each one independently (named verifier, evidence, password). 3. Request activation (password, audited): the request checks the prerequisites and is recorded. 4. Confirm the current regulations with a qualified adviser. 5. A reviewed code change and deployment changes the gate. Steps 1–3 never change a gate by themselves.</p>
        <ActivationForm gates={FEATURE_GATES.filter((g) => RESTRICTED.has(g.id) && g.state !== "OWNER ONLY").map((g) => ({ id: g.id, label: g.label }))} />
        {reg.activations.length > 0 && <ul className="mt-2">{reg.activations.slice().reverse().map((a) => <li key={a.id} className="border-t border-line py-0.5"><span className="text-muted">{a.requestedAt.slice(0, 16).replace("T", " ")}</span> {FEATURE_GATES.find((g) => g.id === a.gate)?.label}: <span className={a.status.startsWith("blocked") ? "text-down" : "text-amber-700"}>{a.status}</span> <span className="text-soft">({a.prerequisites.filter((p) => p.status !== "verified").length} prerequisites not verified)</span></li>)}</ul>}
      </section>

      <section className={card}>
        <h2 className="mb-2 font-semibold">Public algo architecture</h2>
        <ul className="list-disc space-y-0.5 pl-4 text-soft">
          <li>Public strategies would run through a broker-hosted arrangement with an empanelled algo provider and exchange-registered strategy ids; this Vercel app would not originate customer orders.</li>
          <li>The XAlgo adapter interface (lib/xalgo/broker.ts) is the seam for a broker-hosted adapter; today every live adapter refuses to trade.</li>
          <li>Customer logins through their own broker accounts do not remove algo-provider obligations.</li>
        </ul>
      </section>

      <section className={card}>
        <h2 className="mb-2 font-semibold">Where authorisation is enforced</h2>
        <table className="w-full"><tbody>{LAYERS.map((l) => <tr key={l.layer} className="border-t border-line align-top"><td className="py-1 pr-2 font-medium text-sky-700">{l.layer}</td><td className="pr-2">{l.how}</td><td className="font-mono text-[10px] text-soft">{l.files.join(", ")}</td></tr>)}</tbody></table>
        <p className="mt-2 text-muted">Administrator monitoring: <Link className="text-sky-700 underline" href="/admin/monitor">users, subscriptions, usage and security</Link>.</p>
      </section>
    </div>
  );
}
