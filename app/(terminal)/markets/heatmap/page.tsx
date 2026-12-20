import type { Metadata } from "next";
import Link from "next/link";
import { MarketHeatmap } from "@/components/market/market-heatmap";

export const metadata: Metadata = { title: "Market heatmap" };

export default function MarketHeatmapPage() {
  return (
    <>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Market heatmap</h1>
          <p className="mt-1 text-sm text-muted">Sectors and stocks coloured and sized by the metric you choose, with drill-down from the market to a sector to its stocks. End of day.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link href="/markets/breadth" className="rounded-lg border border-line px-3 py-2 text-sm hover:bg-white/5">Market breadth →</Link>
          <Link href="/markets" className="rounded-lg border border-line px-3 py-2 text-sm hover:bg-white/5">← Markets</Link>
        </div>
      </div>
      <MarketHeatmap />
    </>
  );
}
