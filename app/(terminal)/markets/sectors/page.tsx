import type { Metadata } from "next";
import Link from "next/link";
import { IndexHub } from "@/components/market/index-hub";

export const metadata: Metadata = { title: "Sectors" };

export default function SectorsPage() {
  return (
    <>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <Link href="/markets" className="text-xs text-muted hover:text-white">← Markets</Link>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight">Sectors</h1>
          <p className="mt-1 text-sm text-muted">Every NSE sectoral index in today&apos;s index file. Select a sector for its chart, constituents, gainers and losers, breadth, relative strength, technicals, valuation and F&amp;O activity.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link href="/markets/indices" className="rounded-lg border border-line px-3 py-2 text-sm hover:bg-white/5">All indices →</Link>
          <Link href="/markets/heatmap" className="rounded-lg border border-line px-3 py-2 text-sm hover:bg-white/5">Stock heatmap →</Link>
        </div>
      </div>
      <IndexHub category="Sectoral" />
    </>
  );
}
