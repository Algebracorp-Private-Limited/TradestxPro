import type { Metadata } from "next";
import Link from "next/link";
import { MarketBreadth } from "@/components/market/market-breadth";

export const metadata: Metadata = { title: "Market breadth" };

export default async function MarketBreadthPage({ searchParams }: { searchParams: Promise<{ index?: string }> }) {
  const { index } = await searchParams;
  return (
    <>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Market breadth</h1>
          <p className="mt-1 text-sm text-muted">Advances, declines, new highs and lows, participation, sector breadth, the advance/decline line, McClellan Oscillator and divergence. End of day.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link href="/markets/heatmap" className="rounded-lg border border-line px-3 py-2 text-sm hover:bg-white/5">Heatmap →</Link>
          <Link href="/markets" className="rounded-lg border border-line px-3 py-2 text-sm hover:bg-white/5">← Markets</Link>
        </div>
      </div>
      <MarketBreadth initialIndex={(index ?? "").toUpperCase().slice(0, 120)} />
    </>
  );
}
