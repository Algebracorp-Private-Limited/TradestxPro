import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getSessionUser } from "@/lib/auth";
import { isAdmin } from "@/lib/admin";
import { quantConfigFromEnv } from "@/lib/quant/client";
import { buildChartReference, tally, FIXTURE_NOTE, PATTERN_EXAMPLE_NOTE, type BrowserAudit } from "@/lib/xchart-pro/reference/chart-reference";
import AUDIT from "@/lib/xchart-pro/reference/browser-audit.json" with { type: "json" };
import { ChartReferenceView } from "@/components/admin/chart-reference";

/** Title and indexing hints only for administrators, so other users get no hint that the page exists. */
export async function generateMetadata(): Promise<Metadata> {
  return isAdmin(await getSessionUser()) ? { title: "Chart reference and status (admin)", robots: { index: false, follow: false } } : {};
}
export const dynamic = "force-dynamic";

export default async function ChartReference() {
  if (!isAdmin(await getSessionUser())) notFound();
  const audit = AUDIT as unknown as BrowserAudit;
  const engineConfigured = quantConfigFromEnv() !== null;
  const sections = buildChartReference({ engineConfigured, audit });
  return (
    <ChartReferenceView
      sections={sections}
      summary={tally(sections)}
      notes={{
        fixture: FIXTURE_NOTE,
        patterns: PATTERN_EXAMPLE_NOTE,
        engine: engineConfigured ? "Quant engine: configured on this deployment." : "Quant engine: NOT configured on this deployment, so engine-run patterns are unavailable on the chart.",
        audit: `Browser audit: ${audit.generatedAt.slice(0, 16).replace("T", " ")} UTC on ${audit.symbol} (${audit.data || "data source not shown"}), ${audit.viewport}, signed-in synthetic test user, ${audit.errors.length} page error(s).`,
      }}
    />
  );
}
