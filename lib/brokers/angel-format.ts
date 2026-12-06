/** Pure Angel One SmartAPI helpers (no network, no server-only imports; unit-tested). */
export type AngelExchange = "NSE" | "BSE" | "NFO" | "BFO";
type Lvl = { price?: number; quantity?: number; orders?: number };
export type AngelQuote = {
  exchange: AngelExchange; symbolToken: string; ltp: number | null; open: number | null; high: number | null; low: number | null; close: number | null;
  netChange: number | null; percentChange: number | null; tradeVolume: number | null; opnInterest: number | null; exchFeedTime: string | null;
  depth: { buy: { price: number; qty: number; orders?: number }[]; sell: { price: number; qty: number; orders?: number }[] };
};
export type AngelGreek = { strike: number; right: "CE" | "PE"; delta: number | null; gamma: number | null; theta: number | null; vega: number | null; iv: number | null };

export const num = (v: unknown) => {
  const x = typeof v === "number" ? v : Number(v);
  return v !== null && v !== undefined && v !== "" && Number.isFinite(x) ? x : null;
};

/** Rows of `data.fetched` from the FULL-mode quote API. */
export function parseAngelQuotes(fetched: Record<string, unknown>[] = []): AngelQuote[] {
  return fetched.map((f) => {
    const d = (f.depth ?? {}) as { buy?: Lvl[]; sell?: Lvl[] };
    const lv = (x: Lvl[] = []) => x.filter((l) => (l.price ?? 0) > 0).map((l) => ({ price: Number(l.price), qty: Number(l.quantity ?? 0), ...(l.orders !== undefined ? { orders: Number(l.orders) } : {}) }));
    return {
      exchange: f.exchange as AngelExchange, symbolToken: String(f.symbolToken),
      ltp: num(f.ltp), open: num(f.open), high: num(f.high), low: num(f.low), close: num(f.close),
      netChange: num(f.netChange), percentChange: num(f.percentChange), tradeVolume: num(f.tradeVolume), opnInterest: num(f.opnInterest),
      exchFeedTime: typeof f.exchFeedTime === "string" ? f.exchFeedTime : null,
      depth: { buy: lv(d.buy), sell: lv(d.sell) },
    };
  });
}

/** Rows of the optionGreek API; IV returned as a decimal. */
export function parseAngelGreeks(rows: Record<string, unknown>[] = []): AngelGreek[] {
  return rows.flatMap((g) => {
    const strike = num(g.strikePrice);
    const right = g.optionType === "CE" || g.optionType === "PE" ? g.optionType : null;
    if (strike === null || !right) return [];
    const iv = num(g.impliedVolatility);
    return [{ strike, right, delta: num(g.delta), gamma: num(g.gamma), theta: num(g.theta), vega: num(g.vega), iv: iv === null ? null : iv > 3 ? iv / 100 : iv }];
  });
}

const MON = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];
/** "2026-12-30" → "30DEC2026" (SmartAPI's expiry format). */
export const angelExpiry = (iso: string) => `${iso.slice(8, 10)}${MON[Number(iso.slice(5, 7)) - 1]}${iso.slice(0, 4)}`;

/** "03-Dec-2026 15:29:59" (exchange time, IST) → ISO-8601; null when unparseable. */
export function angelTime(v: string | null): string | null {
  const m = v?.match(/^(\d{1,2})-([A-Za-z]{3})-(\d{4}) (\d{2}):(\d{2}):(\d{2})$/);
  if (!m) return null;
  const mon = MON.indexOf(m[2].toUpperCase());
  if (mon < 0) return null;
  const t = Date.UTC(Number(m[3]), mon, Number(m[1]), Number(m[4]), Number(m[5]), Number(m[6])) - 5.5 * 3600_000;
  return Number.isFinite(t) ? new Date(t).toISOString() : null;
}

/** Splits exchange→tokens into SmartAPI quote requests of at most `size` tokens each (deduplicated). */
export function angelBatches(byExchange: Partial<Record<AngelExchange, string[]>>, size = 50): Record<string, string[]>[] {
  const items = Object.entries(byExchange).flatMap(([ex, toks]) => [...new Set(toks ?? [])].map((t) => [ex, t] as const));
  const out: Record<string, string[]>[] = [];
  for (let i = 0; i < items.length; i += size) {
    const b: Record<string, string[]> = {};
    for (const [ex, t] of items.slice(i, i + size)) (b[ex] ??= []).push(t);
    out.push(b);
  }
  return out;
}

/**
 * Login request for a personal SmartAPI app (PR #35): client ID, PIN and TOTP go to loginByPassword. The PIN and
 * TOTP are only placed in this request body; nothing returned here is stored. Missing fields name the field only.
 */
export function angelLoginBody(f: { clientCode?: string; pin?: string; totp?: string }): { clientcode: string; password: string; totp: string } | { missing: string } {
  const clientcode = f.clientCode?.trim().toUpperCase() ?? "";
  const password = f.pin?.replace(/\D/g, "") ?? "";
  const totp = f.totp?.replace(/\D/g, "") ?? "";
  if (!clientcode) return { missing: "Client ID" };
  if (!password) return { missing: "PIN" };
  if (!totp) return { missing: "TOTP" };
  return { clientcode, password, totp };
}
export const ANGEL_LOGIN_PATH = "/rest/auth/angelbroking/user/v1/loginByPassword";

/**
 * Angel One answers 401/403 both for an expired session and for data this API key may not use (PR #38). Only a
 * failed profile check means the session is gone; otherwise the refusal applies to this kind of data alone.
 */
export async function angelRefusal(what: string, message: string, profileAlive: () => Promise<boolean>): Promise<{ expired: boolean; message: string }> {
  const alive = await profileAlive().catch(() => false);
  if (!alive) return { expired: true, message: "Angel One session expired. Log in again on the Brokers page." };
  return { expired: false, message: `Angel One refused ${what} although your session is valid (${message.replace(/^[^:]*rejected the login( or session)?\.?:?\s*/i, "") || "access denied"}). Check that this data is enabled for your SmartAPI app.` };
}
