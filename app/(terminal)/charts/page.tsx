import type { Metadata } from "next";
import { Suspense } from "react";
import { ChartTerminal } from "@/components/chart/chart-terminal";

export const metadata: Metadata = { title: "Advanced Chart" };

export default function ChartsPage() {
  return (
    <Suspense fallback={<p className="text-sm text-muted">Loading chart…</p>}>
      {/* The explanation (movement, trend, entry and exit, price ranges) is part of the terminal, under the chart. */}
      <ChartTerminal />
    </Suspense>
  );
}
