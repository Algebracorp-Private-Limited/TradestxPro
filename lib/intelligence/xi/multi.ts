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

/** Runs `fn` over the items, at most `limit` at a time, keeping the order; a failure becomes that item's error. */
export async function mapLimit<T, R>(items: readonly T[], limit: number, fn: (x: T) => Promise<R>): Promise<({ ok: true; v: R } | { ok: false; error: string })[]> {
  const out: ({ ok: true; v: R } | { ok: false; error: string })[] = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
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
