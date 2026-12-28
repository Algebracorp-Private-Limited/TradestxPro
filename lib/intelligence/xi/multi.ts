/**
 * Several instruments chosen at once on an agent page (the dropdown picker sends them comma-separated; an index is
 * `IDX:<index key>`). Pure and client-safe.
 */
export type Picked = { value: string; symbol: string; isIndex: boolean };

const OK = /^[A-Z0-9&_.\- ]{1,40}$/;

/** The picked instruments, de-duplicated and capped; anything that is not a plain symbol or index key is dropped. */
export function parsePicked(raw: string | string[] | undefined, max = 10): Picked[] {
  const s = Array.isArray(raw) ? raw.join(",") : raw ?? "";
  const out: Picked[] = [];
  for (const part of s.split(",")) {
    const v = part.trim().toUpperCase();
    if (!v) continue;
    const isIndex = v.startsWith("IDX:");
    const symbol = (isIndex ? v.slice(4) : v).trim();
    if (!OK.test(symbol) || out.some((p) => p.symbol === symbol && p.isIndex === isIndex)) continue;
    out.push({ value: isIndex ? `IDX:${symbol}` : symbol, symbol, isIndex });
    if (out.length >= max) break;
  }
  return out;
}

/**
 * Most instruments the owner can research at once on the XIntelligence pages (all of NIFTY 500). These pages are
 * admin-only; the per-request time budget below, not a small count, is what bounds a run.
 */
export const ADMIN_MAX_PICK = 500;
/** Time budget for one page's batch: the page's 300 s limit less headroom to render. */
export const PAGE_BUDGET_MS = 240_000;
export const NOT_REACHED = "Not reached in this run: the time budget ran out before this instrument started. Run the remaining instruments again.";

/**
 * Runs `fn` over the items, at most `limit` at a time, keeping the order; a failure becomes that item's error.
 * With `budgetMs`, no item starts once the budget is spent: those items come back as {@link NOT_REACHED}.
 */
export async function mapLimit<T, R>(items: readonly T[], limit: number, fn: (x: T) => Promise<R>, budgetMs?: number): Promise<({ ok: true; v: R } | { ok: false; error: string })[]> {
  const out: ({ ok: true; v: R } | { ok: false; error: string })[] = new Array(items.length);
  const t0 = Date.now();
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      if (budgetMs !== undefined && Date.now() - t0 > budgetMs) { out[i] = { ok: false, error: NOT_REACHED }; continue; }
      try { out[i] = { ok: true, v: await fn(items[i]) }; } catch (e) { out[i] = { ok: false, error: (e as Error).message || "Research failed." }; }
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, worker));
  return out;
}

/** One line of the summary table shown when several instruments were researched. */
export type SummaryRow = {
  symbol: string; status: string; tone: "up" | "down" | "warn" | "muted"; side?: string | null;
  entry?: string | null; stop?: string | null; targets?: string | null; note?: string | null;
  href: string; chart?: string | null; error?: string | null;
};
