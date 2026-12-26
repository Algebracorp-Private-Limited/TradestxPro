"use client";

// XChart Suite landing page (XA.03). Everything shown is read from the product registry and the user's own browser
// or account (recent instruments, saved charts); readiness comes from the XA register, so nothing is advertised
// before it exists.
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { PRO_ROUTE, SUITE_PRODUCTS, readinessLabel, type SuiteProduct } from "@/lib/xchart-suite/products";
import { LAST_SYMBOL_KEY, RECENT_KEY, displaySymbol, readContext, sanitizeRecent, validSymbol, withContext, type RecentInstrument, type SuiteContext } from "@/lib/xchart-suite/context";
import { useSavedCharts } from "@/components/chart/pro/use-saved-charts";
import { ProductLogo } from "./product-logo";
import { SuiteShell, ReadinessBadge, DataChips } from "./suite-ui";

const UTILITIES: { name: string; what: string; where: string; href: string }[] = [
  { name: "Saved charts", what: "Named chart layouts, kept to your account when available.", where: "XChart PRO → Charts menu", href: PRO_ROUTE },
  { name: "XReplay", what: "Replay past sessions bar by bar.", where: "XChart PRO → Replay", href: PRO_ROUTE },
  { name: "XTemplates", what: "Reusable indicator and drawing templates.", where: "XChart PRO → Templates", href: PRO_ROUTE },
  { name: "XFreeze", what: "Freeze a chart state to compare later.", where: "XChart PRO → Advanced Studies", href: PRO_ROUTE },
  { name: "Alerts", what: "Price, drawing and signal alerts on completed bars.", where: "XChart PRO → Alerts", href: PRO_ROUTE },
  { name: "Watchlists", what: "Your lists of indices, futures, options and stocks.", where: "Watchlists", href: "/watchlists" },
];

export function SuiteLanding({ plan }: { plan: string | null }) {
  const params = useSearchParams();
  const urlCtx = readContext(params);
  const [recent, setRecent] = useState<RecentInstrument[]>([]);
  const [last, setLast] = useState<string | null>(null);
  const saved = useSavedCharts();
  useEffect(() => {
    let r: RecentInstrument[] = [], l: string | null = null;
    try {
      r = sanitizeRecent(JSON.parse(localStorage.getItem(RECENT_KEY) ?? "[]"));
      const s = localStorage.getItem(LAST_SYMBOL_KEY);
      l = validSymbol(s) ? s : null;
    } catch { /* storage unavailable */ }
    Promise.resolve().then(() => { setRecent(r); setLast(l); });
  }, []);
  const ctx: SuiteContext = urlCtx.symbol ? urlCtx : { symbol: recent[0]?.symbol ?? last, tf: recent[0]?.tf ?? null };

  return (
    <SuiteShell>
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div className="max-w-2xl">
          <p className="text-xs font-semibold uppercase tracking-wider text-muted">XChart Suite</p>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight">Eleven analytical workspaces on the XChart PRO engines</h1>
          <p className="mt-2 text-sm leading-6 text-soft">
            Each product reuses the platform&apos;s existing calculations: indicators, drawings, patterns, the strategy engine and the
            quant service. It works without the AI agents. Every result states its instrument, timeframe, data source and limitations.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link href={withContext(PRO_ROUTE, ctx)} className="rounded-lg bg-accent px-4 py-2 text-sm font-semibold text-white hover:opacity-90">Open XChart PRO</Link>
        </div>
      </header>

      <section aria-labelledby="suite-continue" className="grid gap-4 lg:grid-cols-2">
        <div className="rounded-xl border border-line bg-panel p-4">
          <h2 id="suite-continue" className="text-sm font-semibold">Recent instruments</h2>
          {recent.length ? (
            <ul className="mt-3 flex flex-wrap gap-2">
              {recent.map((r) => (
                <li key={r.symbol}>
                  <Link href={withContext(PRO_ROUTE, { symbol: r.symbol, tf: r.tf })} className="inline-flex items-center gap-1.5 rounded-md border border-line px-2.5 py-1 text-xs hover:bg-white/5">
                    <span className="font-medium">{displaySymbol(r.symbol)}</span>
                    {r.tf && <span className="font-mono text-muted">{r.tf}</span>}
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-2 text-sm text-muted">Instruments you open in XChart PRO appear here (kept in this browser only).</p>
          )}
          {ctx.symbol && (
            <p className="mt-3 text-xs text-muted">Workspaces open with <span className="font-medium text-soft">{displaySymbol(ctx.symbol)}</span>{ctx.tf ? ` · ${ctx.tf}` : ""}.</p>
          )}
        </div>
        <div className="rounded-xl border border-line bg-panel p-4">
          <h2 className="text-sm font-semibold">Saved layouts</h2>
          {saved.list.length ? (
            <ul className="mt-3 space-y-1">
              {saved.list.slice(0, 6).map((c) => (
                <li key={c.id}>
                  <Link href={`${PRO_ROUTE}?saved=${encodeURIComponent(c.id)}`} className="flex items-center justify-between gap-3 rounded-md px-2 py-1.5 text-sm hover:bg-white/5">
                    <span className="truncate">{c.name}</span>
                    <span className="shrink-0 text-xs text-muted">{c.setup.cells.length} chart{c.setup.cells.length === 1 ? "" : "s"} · {displaySymbol(c.setup.cells[0].symbol)}</span>
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-2 text-sm text-muted">No saved layouts yet. Save one from the Charts menu in XChart PRO.</p>
          )}
          <p className="mt-3 text-xs text-muted">{saved.store === "account" ? "Saved to your account." : "Kept in this browser only."}</p>
        </div>
      </section>

      <section aria-labelledby="suite-products">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 id="suite-products" className="text-lg font-semibold">Products</h2>
          <p className="text-xs text-muted">Status shows what exists today, not what is planned.</p>
        </div>
        <ul className="mt-3 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {SUITE_PRODUCTS.map((p) => <li key={p.id}><ProductCard p={p} ctx={ctx} /></li>)}
        </ul>
      </section>

      <section aria-labelledby="suite-utilities">
        <h2 id="suite-utilities" className="text-lg font-semibold">Utilities</h2>
        <ul className="mt-3 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {UTILITIES.map((u) => (
            <li key={u.name}>
              <Link href={u.href === PRO_ROUTE ? withContext(PRO_ROUTE, ctx) : u.href} className="block h-full rounded-xl border border-line bg-panel p-4 hover:border-accent/40">
                <p className="text-sm font-semibold">{u.name}</p>
                <p className="mt-1 text-sm text-soft">{u.what}</p>
                <p className="mt-2 text-xs text-muted">{u.where}</p>
              </Link>
            </li>
          ))}
        </ul>
      </section>

      <section aria-labelledby="suite-readiness" className="rounded-xl border border-line bg-panel p-4">
        <h2 id="suite-readiness" className="text-lg font-semibold">Readiness and data limitations</h2>
        <ul className="mt-3 space-y-2 text-sm text-soft">
          <li><span className="font-medium text-white">Daily bars</span> come from the NSE end-of-day files; <span className="font-medium text-white">intraday bars</span> come from your own connected broker session.</li>
          <li><span className="font-medium text-white">Trade-level data</span> (footprint, tape, order flow) is not available on the platform yet. Those views stay empty rather than show simulated trades.</li>
          <li><span className="font-medium text-white">Market depth</span> needs a connected broker that provides it.</li>
          <li>The <span className="font-medium text-white">quant service</span> (statistical models, automatic pattern detection) is not hosted yet, so features that need it say so.</li>
        </ul>
        <div className="mt-4 overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="text-xs text-muted"><tr><th className="py-1.5 pr-3 font-medium">Product</th><th className="py-1.5 pr-3 font-medium">Status</th><th className="hidden py-1.5 font-medium sm:table-cell">Summary</th></tr></thead>
            <tbody>
              {SUITE_PRODUCTS.map((p) => (
                <tr key={p.id} className="border-t border-line">
                  <td className="py-1.5 pr-3"><span className="inline-flex items-center gap-2"><ProductLogo name={p.name} size={16} decorative />{p.name}</span></td>
                  <td className="py-1.5 pr-3"><ReadinessBadge p={p} /></td>
                  <td className="hidden py-1.5 text-xs text-muted sm:table-cell">{p.readiness.summary}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section aria-labelledby="suite-access" className="rounded-xl border border-line bg-panel p-4 text-sm">
        <h2 id="suite-access" className="text-lg font-semibold">Access</h2>
        <p className="mt-2 text-soft">
          {plan ? <>Your plan: <span className="font-medium text-white">{plan}</span>. </> : null}
          XChart Suite pages are open on every plan while plan access is being finalised. Any plan requirement will be shown on this page before it applies. Prices are unchanged.
        </p>
        <p className="mt-2 text-xs text-muted">XChart Suite gives analysis only. It places no orders and makes no recommendations.</p>
      </section>
    </SuiteShell>
  );
}

function ProductCard({ p, ctx }: { p: SuiteProduct; ctx: SuiteContext }) {
  return (
    <Link href={withContext(p.route, ctx)} className="suite-card group flex h-full flex-col rounded-xl border border-line p-4 hover:border-[color:var(--suite-accent)]"
      style={{ ["--suite-accent" as string]: p.colour, borderLeft: `4px solid ${p.colour}`, background: "var(--suite-card-bg)", ["--suite-light" as string]: p.lightSurface, ["--suite-dark" as string]: p.darkSurface }}>
      <div className="flex items-start gap-3">
        <ProductLogo name={p.name} size={36} />
        <div className="min-w-0">
          <p className="font-semibold">{p.name}</p>
          <p className="mt-0.5 text-sm text-soft">{p.tagline}</p>
        </div>
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <ReadinessBadge p={p} />
        <DataChips p={p} />
      </div>
      <p className="mt-2 text-xs leading-5 text-muted">{p.readiness.summary}</p>
      <span className="mt-auto pt-3 text-xs font-medium text-accent group-hover:underline">{readinessLabel(p) === "Available" ? "Open workspace" : "See what exists today"} →</span>
    </Link>
  );
}
