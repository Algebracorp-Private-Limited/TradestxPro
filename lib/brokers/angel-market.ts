/**
 * Angel One SmartAPI market data: batched quotes (LTP, OHLC, volume, OI, 5-level depth) and
 * option Greeks. Tokens are exchange tokens, the same ones stored in instruments and
 * derivative_contracts. Requests use the user's own session and API key.
 */
import { BrokerAuthError, BrokerError, httpJson, type Creds, type Session } from "./common";
import { angelBatches, angelExpiry, parseAngelGreeks, parseAngelQuotes, type AngelExchange, type AngelGreek, type AngelQuote } from "./angel-format.ts";
export type { AngelExchange, AngelGreek, AngelQuote };

export const ANGEL = "https://apiconnect.angelone.in";

export const angelHeaders = (jwt: string, apiKey: string) => ({
  Authorization: `Bearer ${jwt}`,
  "Content-Type": "application/json",
  Accept: "application/json",
  "X-UserType": "USER",
  "X-SourceID": "WEB",
  "X-ClientLocalIP": "127.0.0.1",
  "X-ClientPublicIP": "127.0.0.1",
  "X-MACAddress": "00:00:00:00:00:00",
  "X-PrivateKey": apiKey,
});

/** The user's own SmartAPI key, else the platform key. */
export function angelApiKey(creds: Creds): string {
  const k = creds.apiKey || process.env.ANGEL_API_KEY;
  if (!k) throw new BrokerError("Angel One API key is missing: reconnect Angel One on the Brokers page.");
  return k;
}

/** FULL-mode quotes for up to many tokens per exchange, keyed `${exchange}:${token}`. */
export async function angelQuotes(session: Session, creds: Creds, byExchange: Partial<Record<AngelExchange, string[]>>): Promise<Map<string, AngelQuote>> {
  const apiKey = angelApiKey(creds);
  const out = new Map<string, AngelQuote>();
  for (const exchangeTokens of angelBatches(byExchange)) {
    const r = await httpJson<{ status?: boolean; message?: string; errorcode?: string; data?: { fetched?: Record<string, unknown>[] } }>(`${ANGEL}/rest/secure/angelbroking/market/v1/quote/`, {
      method: "POST",
      headers: angelHeaders(session.jwt, apiKey),
      body: JSON.stringify({ mode: "FULL", exchangeTokens }),
    });
    if (r.status === false && (/^AG800[123]$/.test(r.errorcode ?? "") || /invalid token|token expired/i.test(r.message ?? ""))) {
      throw new BrokerAuthError(`Angel One session expired (${r.errorcode ?? r.message}). Log in again on the Brokers page.`);
    }
    if (r.status === false && !r.data) throw new BrokerError(`Angel One: ${r.message ?? r.errorcode ?? "quote request failed"}`);
    for (const q of parseAngelQuotes(r.data?.fetched)) out.set(`${q.exchange}:${q.symbolToken}`, q);
  }
  return out;
}

/** Broker Greeks and IV for one underlying and expiry (IV as a decimal). Empty when Angel has none. */
export async function angelOptionGreeks(session: Session, creds: Creds, name: string, expiryIso: string): Promise<AngelGreek[]> {
  const r = await httpJson<{ status?: boolean; data?: Record<string, unknown>[] | null }>(`${ANGEL}/rest/secure/angelbroking/marketData/v1/optionGreek`, {
    method: "POST",
    headers: angelHeaders(session.jwt, angelApiKey(creds)),
    body: JSON.stringify({ name, expirydate: angelExpiry(expiryIso) }),
  });
  return parseAngelGreeks(r.data ?? []);
}
