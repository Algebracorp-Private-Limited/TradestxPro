import type { Metadata } from "next";
import Link from "next/link";
import { MarketMovers } from "@/components/market/market-movers";

export const metadata: Metadata = { title: "Market movers" };

export default function MarketMoversPage() {
  return (
    <>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Market movers</h1>
          <p className="mt-1 text-sm text-muted">24 screening categories across every NSE equity, each with its rule stated. End of day.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link href="/markets/watch" className="rounded-lg border border-line px-3 py-2 text-sm hover:bg-white/5">Market watch →</Link>
          <Link href="/markets" className="rounded-lg border border-line px-3 py-2 text-sm hover:bg-white/5">← Markets</Link>
        </div>
      </div>
      <MarketMovers />
    </>
  );
}
