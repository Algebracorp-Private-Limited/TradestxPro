import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getSessionUser } from "@/lib/auth";
import { isAdmin } from "@/lib/admin";
import { isDbConfigured } from "@/lib/db";
import { ownerUserId } from "@/lib/agent/store";
import { activationReport } from "@/lib/intelligence/xi/activation-server";
import { DHAN_RENEWAL_EXPLANATION, OWNER_PERMISSION_PLAN, type ActivationStatus } from "@/lib/intelligence/xi/activation";

/** Owner only: the configured owner account, not every administrator. Everyone else gets 404. */
async function owner() {
  const user = await getSessionUser();
  if (!isAdmin(user)) return null;
  const o = await ownerUserId().catch(() => null);
  return o && user && o.id === user.id ? user : null;
}

export async function generateMetadata(): Promise<Metadata> {
  return (await owner()) ? { title: "Production activation (owner)" } : {};
}
export const dynamic = "force-dynamic";

const TONE: Record<ActivationStatus, string> = {
  operational: "border-up/40 bg-up/10 text-up",
  partial: "border-accent/60 bg-accent/10 text-accent",
  stale: "border-accent/60 bg-accent/10 text-accent",
  "not-configured": "border-line bg-panel text-muted",
  unsupported: "border-down/40 bg-down/10 text-down",
};
const LABEL: Record<ActivationStatus, string> = { operational: "Operational", partial: "Partial", stale: "Stale", "not-configured": "Not configured", unsupported: "Not supported yet" };
const Badge = ({ s }: { s: ActivationStatus }) => <span className={`inline-block whitespace-nowrap rounded-full border px-2 py-0.5 text-xs ${TONE[s]}`}>{LABEL[s]}</span>;
const fmt = (s: string | null) => (s ? (s.length <= 10 ? s : new Date(s).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" }) + " IST") : "—");

export default async function Activation() {
  const user = await owner();
  if (!user) notFound();
  if (!isDbConfigured()) return <p className="text-sm text-muted">Database not configured.</p>;
  const o = await ownerUserId();
  const r = await activationReport(o?.id ?? null);
  const live = r.assets.filter((a) => a.status === "operational").length;

  return (
    <>
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Production activation</h1>
        <p className="mt-1 text-sm text-muted">
          Owner only (XI.25A.06–08). Checked live at {fmt(r.facts.now)}. Counts, dates and connection status only: secret values are never shown, only whether they are set.
          {" "}{live} of {r.assets.length} data classes are operational. A class with no source is never shown as operational.
        </p>
      </div>

      <section aria-labelledby="data-h" data-testid="activation-data">
        <h2 id="data-h" className="text-lg font-semibold">Market data by asset class</h2>
        <p className="mt-1 text-xs text-muted">Expected end-of-day session: {r.facts.expectedSession}. No data subscription is assumed to grant storage or redistribution rights.</p>
        <ul className="mt-3 grid gap-3 lg:grid-cols-2">
          {r.assets.map((a) => (
            <li key={a.id} className="rounded-2xl border border-line p-4 text-sm" data-asset={a.id}>
              <div className="flex items-start justify-between gap-2">
                <h3 className="font-semibold">{a.label}</h3>
                <Badge s={a.status} />
              </div>
              <dl className="mt-2 grid grid-cols-[8rem_1fr] gap-x-3 gap-y-1 text-xs">
                <dt className="text-muted">Provider</dt><dd>{a.provider}</dd>
                <dt className="text-muted">Entitlement</dt><dd>{a.entitlement}</dd>
                <dt className="text-muted">Connection</dt><dd>{a.connection}</dd>
                <dt className="text-muted">Instruments</dt><dd>{a.instruments}</dd>
                <dt className="text-muted">Freshness</dt><dd>{a.freshness}</dd>
                <dt className="text-muted">History</dt><dd>{a.history}</dd>
                <dt className="text-muted">Last retrieval</dt><dd>{fmt(a.lastRetrieval)}</dd>
                <dt className="text-muted">Missing</dt><dd>{a.missing.length ? a.missing.join("; ") : "—"}</dd>
              </dl>
              {a.ownerAction ? <p className="mt-2 border-t border-line pt-2 text-xs"><span className="font-medium">Owner action:</span> {a.ownerAction}</p> : null}
            </li>
          ))}
        </ul>
      </section>

      <section aria-labelledby="dhan-h" className="rounded-2xl border border-line bg-panel p-4" data-testid="dhan-renewal">
        <h2 id="dhan-h" className="text-lg font-semibold">Why Dhan asked for a login every day</h2>
        <ul className="mt-2 list-disc space-y-1 pl-5 text-sm">{DHAN_RENEWAL_EXPLANATION.map((l) => <li key={l}>{l}</li>)}</ul>
      </section>

      <section aria-labelledby="ai-h" data-testid="activation-ai">
        <h2 id="ai-h" className="text-lg font-semibold">AI and quant engines</h2>
        <p className="mt-1 text-xs text-muted">An LLM never supplies prices, Greeks, targets or probabilities. Deterministic research stays available when no AI provider is configured.</p>
        <ul className="mt-3 grid gap-2 md:grid-cols-2">
          {r.ai.map((a) => (
            <li key={a.id} className="rounded-2xl border border-line p-3 text-sm">
              <div className="flex items-center justify-between gap-2"><span className="font-medium">{a.label}</span><Badge s={a.status} /></div>
              <p className="mt-1 text-xs text-muted">{a.detail}</p>
              {a.action ? <p className="mt-1 text-xs">Owner action: {a.action}</p> : null}
            </li>
          ))}
        </ul>
      </section>

      <section aria-labelledby="perm-h" data-testid="activation-permissions">
        <h2 id="perm-h" className="text-lg font-semibold">Owner research permissions</h2>
        <div className="mt-3 overflow-x-auto rounded-2xl border border-line">
          <table className="w-full min-w-[720px] text-left text-xs">
            <thead className="bg-panel text-muted"><tr>{["Flag", "State", "What it blocks for the owner", "Effect on everyone else", "Recommendation"].map((h) => <th key={h} className="px-3 py-2 font-medium">{h}</th>)}</tr></thead>
            <tbody>
              {r.permissions.map((p) => (
                <tr key={p.flag} className="border-t border-line align-top">
                  <td className="px-3 py-2 font-mono">{p.flag}</td>
                  <td className="px-3 py-2">{p.flag === "LIVE_EXECUTION" ? "Hard-disabled" : p.enabled ? "On" : "Off"}</td>
                  <td className="px-3 py-2">{p.blocksOwner}</td>
                  <td className="px-3 py-2">{p.publicEffect}</td>
                  <td className="px-3 py-2">{p.recommendation}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="mt-3 rounded-2xl border border-accent/60 bg-panel p-4">
          <h3 className="text-sm font-semibold">Proposed owner-only activation (awaiting your approval; nothing here is active)</h3>
          <ol className="mt-2 list-decimal space-y-1 pl-5 text-sm">{OWNER_PERMISSION_PLAN.map((l) => <li key={l}>{l}</li>)}</ol>
        </div>
      </section>
    </>
  );
}
