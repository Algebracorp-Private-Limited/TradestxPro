/**
 * Feed health (B.33): stale and missing data, out-of-order exchange times, and the NSE session window, so a quiet
 * instrument after the close is "closed" while a quiet instrument during the session is "stale".
 */

/** NSE cash and F&O continuous session, IST. Holidays and special sessions are not bundled (register XB-002). */
export const NSE_SESSION = { open: 9 * 3600 + 15 * 60, close: 15 * 3600 + 30 * 60, utcOffsetS: 19800 } as const;

export function sessionState(utcSeconds: number): "pre-open" | "open" | "closed" | "weekend" {
  const ist = utcSeconds + NSE_SESSION.utcOffsetS;
  const dow = new Date(ist * 1000).getUTCDay();
  if (dow === 0 || dow === 6) return "weekend";
  const sod = ((ist % 86400) + 86400) % 86400;
  if (sod < NSE_SESSION.open) return sod >= NSE_SESSION.open - 15 * 60 ? "pre-open" : "closed";
  return sod < NSE_SESSION.close ? "open" : "closed";
}

export type InstrumentHealth = {
  instrument: string;
  lastReceipt: number | null;
  lastExchangeTime: number | null;
  packets: number;
  outOfOrder: number;
  maxGapS: number;
  state: "live" | "stale" | "closed" | "never";
};

/** Tracks packets per instrument. `staleAfterS` applies only while the session is open. */
export class FeedHealth {
  private m = new Map<string, Omit<InstrumentHealth, "state" | "instrument">>();
  private readonly staleAfterS: number;
  constructor(staleAfterS = 10) { this.staleAfterS = staleAfterS; }

  observe(instrument: string, receiptTime: number, exchangeTime: number | null) {
    const e = this.m.get(instrument) ?? { lastReceipt: null, lastExchangeTime: null, packets: 0, outOfOrder: 0, maxGapS: 0 };
    if (e.lastReceipt !== null) e.maxGapS = Math.max(e.maxGapS, receiptTime - e.lastReceipt);
    if (exchangeTime !== null && e.lastExchangeTime !== null && exchangeTime < e.lastExchangeTime) e.outOfOrder++;
    e.lastReceipt = receiptTime;
    if (exchangeTime !== null) e.lastExchangeTime = Math.max(e.lastExchangeTime ?? 0, exchangeTime);
    e.packets++;
    this.m.set(instrument, e);
  }

  status(instrument: string, now: number): InstrumentHealth {
    const e = this.m.get(instrument);
    if (!e || e.lastReceipt === null) return { instrument, lastReceipt: null, lastExchangeTime: null, packets: 0, outOfOrder: 0, maxGapS: 0, state: "never" };
    const open = sessionState(now) === "open";
    const state = !open ? "closed" : now - e.lastReceipt > this.staleAfterS ? "stale" : "live";
    return { instrument, ...e, state };
  }

  all(now: number): InstrumentHealth[] {
    return [...this.m.keys()].map((k) => this.status(k, now));
  }
}
