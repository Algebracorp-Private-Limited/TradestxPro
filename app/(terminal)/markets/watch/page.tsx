import type { Metadata } from "next";
import Link from "next/link";
import { MarketWatch } from "@/components/market/market-watch";

export const metadata: Metadata = { title: "Equity market watch" };

export default function MarketWatchPage() {
  return (
    <>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Equity market watch</h1>
          <p className="mt-1 text-sm text-muted">Every NSE equity: search, sort, filter by index, sector, F&amp;O, price, market cap and liquidity, and save column layouts.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link href="/markets/movers" className="rounded-lg border border-line px-3 py-2 text-sm hover:bg-white/5">Market movers →</Link>
          <Link href="/markets" className="rounded-lg border border-line px-3 py-2 text-sm hover:bg-white/5">← Markets</Link>
        </div>
      </div>
      <MarketWatch />
    </>
  );
}
