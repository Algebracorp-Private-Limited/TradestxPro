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

/**
 * One SmartAPI data request. Angel One answers 401/403 both for an expired session and for an
 * endpoint this API key may not use. Only the first should log the user out, so a refusal is
 * checked against getProfile: if the session still works, the refusal is reported for this kind
 * of data only (the connection stays usable for the rest).
 */
export async function angelCall<T>(session: Session, apiKey: string, what: string, path: string, body: unknown): Promise<T> {
  try {
    return await httpJson<T>(`${ANGEL}${path}`, { method: "POST", headers: angelHeaders(session.jwt, apiKey), body: JSON.stringify(body) });
  } catch (e) {
    if (!(e instanceof BrokerAuthError)) throw e;
    const alive = await httpJson<{ data?: { clientcode?: string } }>(`${ANGEL}/rest/secure/angelbroking/user/v1/getProfile`, { headers: angelHeaders(session.jwt, apiKey) })
      .then((p) => Boolean(p.data?.clientcode)).catch(() => false);
    if (!alive) throw new BrokerAuthError("Angel One session expired. Log in again on the Brokers page.");
    throw new BrokerError(`Angel One refused ${what} although your session is valid (${e.message.replace(/^[^:]*rejected the login( or session)?\.?:?\s*/i, "") || "access denied"}). Check that this data is enabled for your SmartAPI app.`);
  }
}

/** FULL-mode quotes for up to many tokens per exchange, keyed `${exchange}:${token}`. */
export async function angelQuotes(session: Session, creds: Creds, byExchange: Partial<Record<AngelExchange, string[]>>): Promise<Map<string, AngelQuote>> {
  const apiKey = angelApiKey(creds);
  const out = new Map<string, AngelQuote>();
  for (const exchangeTokens of angelBatches(byExchange)) {
    const r = await angelCall<{ status?: boolean; message?: string; errorcode?: string; data?: { fetched?: Record<string, unknown>[] } }>(session, apiKey, "market quotes", "/rest/secure/angelbroking/market/v1/quote/", { mode: "FULL", exchangeTokens });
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
  const r = await angelCall<{ status?: boolean; data?: Record<string, unknown>[] | null }>(session, angelApiKey(creds), "option Greeks", "/rest/secure/angelbroking/marketData/v1/optionGreek", { name, expirydate: angelExpiry(expiryIso) });
  return parseAngelGreeks(r.data ?? []);
}
