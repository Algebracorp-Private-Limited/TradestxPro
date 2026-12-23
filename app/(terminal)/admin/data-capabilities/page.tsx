import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getSessionUser } from "@/lib/auth";
import { isAdmin } from "@/lib/admin";
import { listConnections } from "@/lib/brokers/store";
import { ownerUserId } from "@/lib/agent/store";
import { db } from "@/lib/db";
import { CLASS_LABEL, FIELDS, PROVIDERS, REQUIRED_TABLES, bestAvailable, platformGaps, type Cell, type DataClass } from "@/lib/intelligence/market-data/provider-matrix";

/** Title and indexing hints only for administrators, so other users get no hint that the page exists. */
export async function generateMetadata(): Promise<Metadata> {
  return isAdmin(await getSessionUser()) ? { title: "Data capabilities (admin)", robots: { index: false, follow: false } } : {};
}
export const dynamic = "force-dynamic";

/** Colour system: blue data (real-time), teal end-of-day volume/OI files, purple quant model output, amber gaps. */
const CLASS_STYLE: Record<DataClass, string> = {
  "real-time": "bg-sky-500/15 text-sky-500 border-sky-500/40",
  eod: "bg-teal-500/15 text-teal-500 border-teal-500/40",
  theoretical: "bg-violet-500/15 text-violet-500 border-violet-500/40",
  unavailable: "bg-gold/10 text-gold border-gold/30",
};
const short: Record<DataClass, string> = { "real-time": "Live", eod: "EOD", theoretical: "Model", unavailable: "—" };

function CellView({ c }: { c: Cell }) {
  const style = c.status === "not-offered" ? "border-line text-muted" : CLASS_STYLE[c.class];
  const text = c.status === "not-integrated" ? "Not wired" : c.status === "not-offered" ? "—" : short[c.class];
  return <span title={c.note} className={`inline-block whitespace-nowrap rounded border px-1 py-0.5 text-center text-[10px] font-medium ${style}`}>{text}</span>;
}

/** XI.02: which data each provider gives the platform, and what the owner's connected brokers give today. */
export default async function DataCapabilities() {
  const user = await getSessionUser();
  if (!isAdmin(user)) notFound();
  const owner = await ownerUserId().catch(() => null);
  const acct = owner?.id ?? user!.id;
  const conns = await listConnections(acct).catch(() => []);
  const connected = conns.filter((c) => c.status === "connected").map((c) => c.broker as string);
  // Tables created by migrations that may not be applied here (fo_futures: migration 004).
  const tables = new Set<string>();
  const sql = await db().catch(() => null);
  for (const t of REQUIRED_TABLES) {
    const [r] = sql ? await sql<{ t: string | null }[]>`SELECT to_regclass(${"public." + t})::text AS t`.catch(() => [{ t: null }]) : [{ t: null }];
    if (r?.t) tables.add(t);
  }
  const missing = REQUIRED_TABLES.filter((t) => !tables.has(t));
  const best = bestAvailable(connected, tables);
  const gaps = platformGaps();
  const name = (id: string) => PROVIDERS.find((p) => p.id === id)?.name ?? id;
  return (
    <>
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Data capabilities</h1>
        <p className="mt-1 max-w-3xl text-sm text-muted">
          Which market data each source gives the platform, and its class. A cell is &quot;Live&quot; or &quot;EOD&quot; only where
          the platform&apos;s code calls the source (checked by tests). &quot;Not wired&quot; means the provider offers it but the platform does
          not call it yet. Model values are computed, never presented as broker data. Hover a cell for details.
        </p>
      </div>

      <section className="rounded-xl border border-line bg-panel/60 p-4">
        <h2 className="text-sm font-semibold">
          Available now <span className="font-normal text-muted">· {owner ? "agent owner's" : "your"} connected brokers: {connected.length ? connected.map(name).join(", ") : "none"}</span>
        </h2>
        {!connected.length && <p className="mt-1 text-xs text-gold">No broker is connected, so only end-of-day files, crypto and model values are available. Log in to a broker for live data.</p>}
        <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {FIELDS.map((f) => (
            <div key={f.id} className="flex items-start justify-between gap-2 rounded-lg border border-line bg-ink p-2.5">
              <div>
                <div className="text-sm font-medium">{f.label}</div>
                <div className="text-[11px] text-muted">{best[f.id].from.length ? best[f.id].from.join(", ") : f.needs}</div>
              </div>
              <span className={`shrink-0 rounded border px-1.5 py-0.5 text-[11px] font-medium ${CLASS_STYLE[best[f.id].class]}`}>{CLASS_LABEL[best[f.id].class]}</span>
            </div>
          ))}
        </div>
        {missing.includes("fo_futures") && <p className="mt-3 text-xs text-gold">End-of-day futures prices need migration 004 (table fo_futures), which is not applied on this deployment.</p>}
        {gaps.length > 0 && <p className="mt-3 text-xs text-gold">Not supplied by any source in the platform yet: {gaps.map((g) => FIELDS.find((f) => f.id === g)!.label).join(", ")}.</p>}
      </section>

      <section className="overflow-x-auto rounded-xl border border-line bg-panel/60">
        <table className="w-full min-w-[900px] text-xs">
          <thead>
            <tr className="border-b border-line text-left text-muted">
              <th className="w-40 p-2 font-medium">Source</th>
              {FIELDS.map((f) => <th key={f.id} className="p-1.5 text-[11px] font-medium leading-tight">{f.label}</th>)}
            </tr>
          </thead>
          <tbody>
            {PROVIDERS.map((p) => (
              <tr key={p.id} className="border-b border-line/60 align-top">
                <td className="p-2">
                  <div className="font-medium">{p.name}{connected.includes(p.id) && <span className="ml-1 text-up">● connected</span>}</div>
                  <div className="text-[11px] text-muted">{p.access}</div>
                </td>
                {FIELDS.map((f) => <td key={f.id} className="p-1.5"><CellView c={p.cells[f.id]} /></td>)}
              </tr>
            ))}
          </tbody>
        </table>
      </section>
      <p className="text-xs text-muted">
        No data subscription is assumed to permit storage beyond your own analysis, display to anyone else, or redistribution. Detailed Dhan and
        NSE terms, limits and evidence: docs/project/XCHART_DATA_CAPABILITY_ASSESSMENT.md (B.32). Full table: docs/project/XI_02_DATA_CAPABILITY_MATRIX.md.
      </p>
    </>
  );
}
