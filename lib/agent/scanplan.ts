// Scan selection, conviction score and start/stop/pause state for the Options Agent scanner.
import { TradingCalendar } from "../xchart-sdk/calendar/index.ts";
// Pure functions; unit tested in tests/agent.test.ts.

export type Universe = {
  indices: { symbol: string; name: string }[];
  sectors: { sector: string; stocks: { symbol: string; name: string }[] }[];
};

export type ScanSelection = { indices: string[]; sectors: string[]; stocks: string[] };

/** Symbols to scan: chosen indices, every F&O stock of each chosen sector, plus individually chosen stocks. */
export function resolveSelection(sel: ScanSelection, u: Universe): string[] {
  const out: string[] = [];
  const add = (s: string) => {
    const x = s.toUpperCase();
    if (!out.includes(x)) out.push(x);
  };
  const known = new Set(u.indices.map((i) => i.symbol));
  for (const i of sel.indices) if (known.has(i.toUpperCase())) add(i);
  for (const sec of sel.sectors) for (const st of u.sectors.find((x) => x.sector === sec)?.stocks ?? []) add(st.symbol);
  const fno = new Set(u.sectors.flatMap((x) => x.stocks.map((s) => s.symbol)));
  for (const s of sel.stocks) if (fno.has(s.toUpperCase())) add(s);
  return out;
}

/** Older settings kept a flat symbol list: split it into indices and stocks. */
export function selectionFromLegacy(symbols: string[], indexSymbols: string[]): ScanSelection {
  const idx = new Set(indexSymbols.map((s) => s.toUpperCase()));
  const up = symbols.map((s) => s.toUpperCase());
  return { indices: up.filter((s) => idx.has(s)), sectors: [], stocks: up.filter((s) => !idx.has(s)) };
}

/**
 * Conviction (0–100): how strong and agreed-upon a setup is. NOT a win probability — an option
 * buy rarely has better than ~50% model odds because of time decay.
 * Rule strength = |bias score| × 1.25 (capped). With a Claude TAKE it is averaged with Claude's
 * confidence; without a Claude review the rule strength is discounted 10%.
 */
export function conviction(score: number, claude: { verdict: string; confidence: number } | null): number {
  const rule = Math.min(100, Math.abs(score) * 1.25);
  if (!claude) return Math.round(rule * 0.9);
  if (claude.verdict !== "TAKE") return 0;
  return Math.round(0.5 * rule + 0.5 * Math.max(0, Math.min(100, claude.confidence)));
}

/** Ideas (contracts and strategies) are listed after a scan only at or above this conviction. */
export const IDEA_MIN_CONVICTION = 80;

export type ScanRunState = { state: "running" | "stopped" | "paused"; label: string };

/** Paused through the end of `pausedUntil` (IST date); resumes automatically the next day. */
export function scanRunState(scan: { enabled: boolean; pausedUntil?: string | null }, todayIst: string): ScanRunState {
  if (!scan.enabled) return { state: "stopped", label: "Stopped" };
  if (scan.pausedUntil && scan.pausedUntil >= todayIst) return { state: "paused", label: `Paused until ${scan.pausedUntil} (resumes the next trading day)` };
  return { state: "running", label: "Running" };
}

/** Rough per-scan size: each symbol costs 3 broker calls; ~6 symbols are processed per scheduler minute. */
export const SCAN_BATCH = 6;
export function scanEstimate(symbols: number, styles: number) {
  const jobs = symbols * styles;
  return { jobs, minutes: Math.max(1, Math.ceil(jobs / SCAN_BATCH)) };
}

/**
 * XI.01: whether the agents' scheduler should work now, from the shared NSE trading calendar (weekends and any
 * loaded holiday list) and 09:15–15:32 IST (two minutes past the close so the last check completes). No holiday
 * list is loaded today, so a weekday holiday is reported as "unverified"; the stalled-feed guard in finalizeScan
 * still stops alerts when spot prices are frozen.
 */
export function agentWindow(now: Date, cal = new TradingCalendar("NSE")): { open: boolean; note: string } {
  const t = Math.floor(now.getTime() / 1000);
  const day = cal.dayStatus(cal.localDate(t));
  if (day.status === "non-trading") return { open: false, note: `market closed (${day.reason})` };
  const hm = new Intl.DateTimeFormat("en-GB", { timeZone: cal.timeZone, hour: "2-digit", minute: "2-digit", hour12: false }).format(now);
  const [h, m] = hm.split(":").map(Number);
  const mins = (h % 24) * 60 + m;
  if (mins < 9 * 60 + 15 || mins > 15 * 60 + 32) return { open: false, note: `market closed (${hm} IST)` };
  return { open: true, note: day.status === "unknown" ? "market hours (holidays unverified)" : "market hours" };
}
