// Option underlying finder (OSC-02). Pure, client- and test-safe: ranks the listed option underlyings
// (indices and stocks from the contract master; no hardcoded F&O universe) for a search text, and keeps a
// short validated list of recently chosen underlyings.

export type FinderItem = {
  symbol: string; name: string; exchange: string; kind: "index" | "stock";
  /** Nearest listed expiry (YYYY-MM-DD) that has not passed, when known. */
  nearestExpiry?: string | null;
  /** Lot size of that nearest expiry's contracts, when known. */
  lotSize?: number | null;
  /** Number of listed live expiries, when known. */
  expiries?: number;
  hasMembers?: boolean;
};

const norm = (s: string) => s.toUpperCase().replace(/[^A-Z0-9& ]+/g, " ").replace(/\s+/g, " ").trim();
// Words that do not help tell companies apart.
const STOP = new Set(["LIMITED", "LTD", "THE", "OF", "AND", "INDIA", "CO", "COMPANY", "CORPORATION", "CORP", "INDUSTRIES", "&"]);

/**
 * Match score for one item, higher is better; 0 = no match. Order: exact symbol, symbol prefix, a name word
 * starting with the text (e.g. "reliance", "state bank"), symbol substring, name substring. Indices win ties
 * on exact matches.
 */
export function finderScore(item: FinderItem, query: string): number {
  const q = norm(query);
  if (!q) return 1;
  // Symbol and query are compared without punctuation on both sides (MCDOWELL-N ↔ "mcdowell-n" / "mcdowelln").
  const sym = item.symbol.toUpperCase().replace(/[^A-Z0-9&]/g, "");
  const qs = q.replace(/ /g, "");
  const name = norm(item.name);
  if (sym === qs) return 1000 + (item.kind === "index" ? 1 : 0);
  if (sym.startsWith(qs)) return 800 - Math.min(99, sym.length - qs.length);
  const words = name.split(" ").filter((w) => !STOP.has(w));
  const qw = q.split(" ").filter((w) => w && !STOP.has(w));
  if (qw.length && words.length) {
    // Every query word starts some name word, in order: "state bank" -> STATE BANK OF INDIA.
    let i = 0, ok = true;
    for (const w of qw) {
      while (i < words.length && !words[i].startsWith(w)) i++;
      if (i >= words.length) { ok = false; break; }
      i++;
    }
    if (ok) return 600 + (words[0].startsWith(qw[0]) ? 50 : 0) - Math.min(49, words.length);
  }
  if (sym.includes(qs)) return 400;
  if (qs.length >= 2 && words.join("").includes(qs)) return 200;
  return 0;
}

/** Ranked matches; ties keep indices first, then alphabetical by symbol. */
export function searchUnderlyings(items: readonly FinderItem[], query: string, limit = 50): FinderItem[] {
  const scored: { it: FinderItem; s: number }[] = [];
  for (const it of items) {
    const s = finderScore(it, query);
    if (s > 0) scored.push({ it, s });
  }
  scored.sort((a, b) => b.s - a.s || (a.it.kind === b.it.kind ? 0 : a.it.kind === "index" ? -1 : 1) || (a.it.symbol < b.it.symbol ? -1 : a.it.symbol > b.it.symbol ? 1 : 0));
  return scored.slice(0, Math.max(1, limit)).map((x) => x.it);
}

export const RECENT_KEY = "txp.options.recent.v1";
export const RECENT_MAX = 8;
const SYMBOL = /^[A-Z0-9&-]{1,30}$/;

/** Parses a stored recent list: valid symbols only, unique, newest first, at most RECENT_MAX. */
export function parseRecent(raw: string | null | undefined): string[] {
  if (!raw) return [];
  let v: unknown;
  try { v = JSON.parse(raw); } catch { return []; }
  if (!Array.isArray(v)) return [];
  const out: string[] = [];
  for (const s of v) if (typeof s === "string" && SYMBOL.test(s) && !out.includes(s)) out.push(s);
  return out.slice(0, RECENT_MAX);
}

/** Adds a symbol to the front of the recent list. */
export function pushRecent(list: readonly string[], symbol: string): string[] {
  if (!SYMBOL.test(symbol)) return [...list];
  return [symbol, ...list.filter((s) => s !== symbol)].slice(0, RECENT_MAX);
}
