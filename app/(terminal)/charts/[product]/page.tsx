import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { PRO_ROUTE, SUITE_ROUTE, productById } from "@/lib/xchart-suite/products";
import { displaySymbol, readContext, withContext } from "@/lib/xchart-suite/context";
import { ProductLogo } from "@/components/chart/suite/product-logo";
import { DataChips, ReadinessBadge, SuiteShell } from "@/components/chart/suite/suite-ui";

type Props = { params: Promise<{ product: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const p = productById((await params).product);
  return { title: p ? p.name : "Not found" };
}

const SERVICE_TEXT = { "quant-engine": "the quant service (not hosted yet)", "feed-recorder": "the live feed recorder (not activated yet)", "broker-session": "a connected broker session" } as const;

/**
 * XChart Suite product page (XA.03). Until the product's workspace ships (XA.04) this page states, from the product
 * registry, what exists today and where to use it, and what is not built yet. It runs no calculation itself.
 */
export default async function ProductPage({ params, searchParams }: Props) {
  const p = productById((await params).product);
  if (!p) notFound();
  const sp = await searchParams;
  const ctx = readContext({ get: (k) => (typeof sp[k] === "string" ? (sp[k] as string) : null) });
  return (
    <SuiteShell>
      <nav aria-label="Breadcrumb" className="text-xs text-muted">
        <Link href={withContext(SUITE_ROUTE, ctx)} className="hover:underline">XChart Suite</Link> <span aria-hidden>/</span> <span className="text-soft">{p.name}</span>
      </nav>
      <header className="flex flex-wrap items-start gap-4 rounded-xl border border-line p-4" style={{ borderLeft: `4px solid ${p.colour}` }}>
        <ProductLogo name={p.name} size={48} />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-2xl font-semibold tracking-tight">{p.name}</h1>
            <ReadinessBadge p={p} />
          </div>
          <p className="mt-1 text-sm text-soft">{p.tagline}</p>
          <p className="mt-2 max-w-3xl text-sm leading-6 text-soft">{p.description}</p>
        </div>
        <Link href={withContext(PRO_ROUTE, ctx)} className="rounded-lg bg-accent px-4 py-2 text-sm font-semibold text-white hover:opacity-90">
          Open {ctx.symbol ? displaySymbol(ctx.symbol) : "XChart PRO"}{ctx.tf ? ` · ${ctx.tf}` : ""}
        </Link>
      </header>

      <div className="rounded-xl border border-line bg-panel p-4 text-sm">
        <p className="font-medium">The {p.name} workspace is not built yet.</p>
        <p className="mt-1 text-soft">{p.readiness.summary} The parts that exist today are in XChart PRO.</p>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <section aria-labelledby="today" className="rounded-xl border border-line bg-panel p-4">
          <h2 id="today" className="text-sm font-semibold">Exists today</h2>
          <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-soft">{p.today.map((t) => <li key={t}>{t}</li>)}</ul>
        </section>
        <section aria-labelledby="missing" className="rounded-xl border border-line bg-panel p-4">
          <h2 id="missing" className="text-sm font-semibold">Not built yet</h2>
          <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-soft">{p.missing.map((t) => <li key={t}>{t}</li>)}</ul>
        </section>
      </div>

      <section aria-labelledby="data" className="rounded-xl border border-line bg-panel p-4 text-sm">
        <h2 id="data" className="text-sm font-semibold">Data and limitations</h2>
        <p className="mt-2 flex flex-wrap items-center gap-2 text-soft">Needs: <DataChips p={p} />{p.data.optional.length > 0 && <>Uses when available: <DataChips p={p} optional /></>}</p>
        {p.services.length > 0 && <p className="mt-2 text-soft">Some features need {p.services.map((s) => SERVICE_TEXT[s]).join(" and ")}.</p>}
        {p.readiness.limitations.length > 0 && <ul className="mt-2 list-disc space-y-1 pl-5 text-soft">{p.readiness.limitations.map((t) => <li key={t}>{t}</li>)}</ul>}
      </section>
    </SuiteShell>
  );
}
