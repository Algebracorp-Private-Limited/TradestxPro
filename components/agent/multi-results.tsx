import Link from "next/link";
import { NOT_REACHED, type SummaryRow } from "@/lib/intelligence/xi/multi";

const TONE = { up: "text-up", down: "text-down", warn: "text-amber-700", muted: "text-muted" } as const;

/** Summary of several instruments researched at once; each row opens that instrument's full research. */
export function MultiResults({ rows, title }: { rows: SummaryRow[]; title: string }) {
  // Instruments the time budget did not reach: one link runs just those (same page and options, from a row's link).
  const left = rows.filter((r) => r.error === NOT_REACHED);
  let rerun: string | null = null;
  if (left.length) {
    const u = new URL(left[0].href, "http://x");
    u.searchParams.set("symbol", left.map((r) => new URL(r.href, "http://x").searchParams.get("symbol") ?? r.symbol).join(","));
    rerun = `${u.pathname}?${u.searchParams.toString()}`;
  }
  return (
    <section className="rounded-xl border border-line bg-panel p-3 text-xs" data-testid="multi-results">
      <h2 className="text-sm font-semibold">{title} ({rows.length})</h2>
      <p className="mt-0.5 text-muted">One line per instrument. Open one for the full research, levels, evidence and charts.</p>
      {rerun && <p className="mt-1 text-amber-700" data-testid="multi-rerun">{rows.length - left.length} of {rows.length} researched before the time budget ran out. <Link href={rerun} className="font-medium text-sky-600 underline">Run the {left.length} not reached</Link></p>}
      <div className="mt-2 overflow-x-auto">
        <table className="w-full text-left">
          <thead className="text-muted"><tr><th className="py-1 pr-3">Instrument</th><th className="pr-3">Outcome</th><th className="pr-3">Side</th><th className="pr-3">Entry</th><th className="pr-3">Stop-loss</th><th className="pr-3">Targets</th><th className="pr-3">Why</th><th /></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.symbol} className="border-t border-line align-top" data-testid="multi-row">
                <td className="py-1 pr-3 font-mono font-semibold">{r.symbol}</td>
                <td className={`pr-3 font-medium ${TONE[r.tone]}`}>{r.error === NOT_REACHED ? "not reached" : r.error ? "error" : r.status}</td>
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
