import type { Metadata } from "next";
import Link from "next/link";
import { IndexComponents } from "@/components/index-components";
import { IndexHub } from "@/components/market/index-hub";
import { AiAnalysis } from "@/components/ai-analysis";

export const metadata: Metadata = { title: "Indices" };

export default async function IndicesPage({ searchParams }: { searchParams: Promise<{ index?: string }> }) {
  const { index } = await searchParams;
  if (!index) {
    return (
      <>
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <Link href="/markets" className="text-xs text-muted hover:text-white">← Markets</Link>
            <h1 className="mt-1 text-2xl font-semibold tracking-tight">NSE indices</h1>
            <p className="mt-1 text-sm text-muted">Every index in NSE&apos;s daily index file — broad, sectoral, thematic, strategy, fixed income and volatility — with performance, valuation and a heatmap. Select an index for its detail.</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Link href="/markets/sectors" className="rounded-lg border border-line px-3 py-2 text-sm hover:bg-white/5">Sectors →</Link>
            <Link href="/markets/indices?index=NIFTY%2050" className="rounded-lg border border-line px-3 py-2 text-sm hover:bg-white/5">Index components →</Link>
          </div>
        </div>
        <IndexHub />
      </>
    );
  }
  const key = index.toUpperCase().slice(0, 80);
  return (
    <>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <Link href="/markets/indices" className="text-xs text-muted hover:text-white">← Indices</Link>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight">Index components</h1>
          <p className="mt-1 text-sm text-muted">Pick an index to see every member with price, OHLC, change, volume, beta and how it is moving against the index.</p>
        </div>
      </div>
      <AiAnalysis scope="index" target={key} />
      <IndexComponents initial={key} />
    </>
  );
}
