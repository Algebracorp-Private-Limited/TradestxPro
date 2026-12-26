import Link from "next/link";
import type { SummaryRow } from "@/lib/intelligence/xi/multi";

const TONE = { up: "text-up", down: "text-down", warn: "text-amber-700", muted: "text-muted" } as const;

/** Summary of several instruments researched at once; each row opens that instrument's full research. */
export function MultiResults({ rows, title }: { rows: SummaryRow[]; title: string }) {
  return (
    <section className="rounded-xl border border-line bg-panel p-3 text-xs" data-testid="multi-results">
      <h2 className="text-sm font-semibold">{title} ({rows.length})</h2>
      <p className="mt-0.5 text-muted">One line per instrument. Open one for the full research, levels, evidence and charts.</p>
      <div className="mt-2 overflow-x-auto">
        <table className="w-full text-left">
          <thead className="text-muted"><tr><th className="py-1 pr-3">Instrument</th><th className="pr-3">Outcome</th><th className="pr-3">Side</th><th className="pr-3">Entry</th><th className="pr-3">Stop-loss</th><th className="pr-3">Targets</th><th className="pr-3">Why</th><th /></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.symbol} className="border-t border-line align-top" data-testid="multi-row">
                <td className="py-1 pr-3 font-mono font-semibold">{r.symbol}</td>
                <td className={`pr-3 font-medium ${TONE[r.tone]}`}>{r.error ? "error" : r.status}</td>
                <td className="pr-3">{r.side ?? "—"}</td>
                <td className="pr-3">{r.entry ?? "—"}</td>
                <td className="pr-3">{r.stop ?? "—"}</td>
                <td className="pr-3">{r.targets ?? "—"}</td>
                <td className="pr-3 text-soft">{r.error ?? r.note ?? ""}</td>
                <td className="whitespace-nowrap"><Link href={r.href} className="text-sky-600 hover:underline">Full research</Link>{r.chart && <> · <Link href={r.chart} className="text-sky-600 hover:underline">Chart</Link></>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
