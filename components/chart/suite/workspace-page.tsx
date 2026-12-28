// Server side of an XChart Suite workspace route (XA.04): plan access is decided here, before anything renders.
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { getSessionUser } from "@/lib/auth";
import { isPlatformOwner } from "@/lib/agent/owner-account";
import { suiteAccess } from "@/lib/xchart-suite/access";
import { SUITE_ROUTE, productById } from "@/lib/xchart-suite/products";
import { ProductLogo } from "./product-logo";
import { SuiteShell } from "./suite-ui";
import { Workspace } from "./workspace";

export const workspaceMetadata = (id: string): Metadata => ({ title: productById(id)?.name ?? "XChart Suite" });

export async function WorkspacePage({ id }: { id: string }) {
  const p = productById(id);
  if (!p) notFound();
  const user = await getSessionUser();
  if (!user) notFound();
  const access = suiteAccess(id, { plan: user.plan, trialEndsAt: user.trialEndsAt ? new Date(user.trialEndsAt) : null, owner: await isPlatformOwner(user) });
  if (!access.allowed) {
    return (
      <SuiteShell>
        <div className="mx-auto max-w-xl rounded-xl border border-line bg-panel p-6 text-sm" data-testid="ws-locked">
          <div className="flex items-center gap-3"><ProductLogo name={p.name} size={40} /><h1 className="text-xl font-semibold">{p.name}</h1></div>
          <p className="mt-4 font-medium">This workspace is not included in your plan</p>
          <p className="mt-1 text-soft">{access.reason}</p>
          <p className="mt-3 text-xs text-muted">Plans and prices are on the pricing page. Nothing on this page has run.</p>
          <div className="mt-4 flex gap-3"><Link href="/#pricing" className="text-accent hover:underline">See plans</Link><Link href={SUITE_ROUTE} className="text-accent hover:underline">Back to XChart Suite</Link></div>
        </div>
      </SuiteShell>
    );
  }
  return (
    <Suspense fallback={<p className="text-sm text-muted">Loading {p.name}…</p>}>
      <Workspace productId={id} access={access.basis} />
    </Suspense>
  );
}
