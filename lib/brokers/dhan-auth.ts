// DhanHQ v2 "API key & secret" login (pure helpers, no network; the adapter makes the calls).
//
// Flow, as implemented by Dhan's official Python SDK (dhanhq 2.3.0, dhanhq/auth.py):
//   1. POST https://auth.dhan.co/app/generate-consent?client_id=<Dhan client ID>
//      headers app_id = API key, app_secret = API secret → { status: "success", consentAppId }
//   2. The user logs in at https://auth.dhan.co/login/consentApp-login?consentAppId=<id>; Dhan then
//      redirects to the Redirect URL set on the API key, adding ?tokenId=<id>.
//   3. GET https://auth.dhan.co/app/consumeApp-consent?tokenId=<id> with the same two headers
//      → { dhanClientId, dhanClientName, accessToken, expiryTime, ... }
// The resulting access token is used exactly as a manually generated one (access-token + client-id headers).

export const DHAN_AUTH = "https://auth.dhan.co";

export const dhanAppHeaders = (apiKey: string, apiSecret: string) => ({ app_id: apiKey, app_secret: apiSecret, Accept: "application/json" });

export const dhanConsentUrl = (clientId: string) => `${DHAN_AUTH}/app/generate-consent?${new URLSearchParams({ client_id: clientId })}`;

export const dhanLoginUrl = (consentAppId: string) => `${DHAN_AUTH}/login/consentApp-login?${new URLSearchParams({ consentAppId })}`;

export const dhanConsumeUrl = (tokenId: string) => `${DHAN_AUTH}/app/consumeApp-consent?${new URLSearchParams({ tokenId })}`;

/** Dhan access tokens last 24 hours; used when the response carries no readable expiry. */
export const DHAN_TOKEN_HOURS = 24;

/**
 * Token expiry from Dhan's `expiryTime`. A timestamp without a zone is IST (Dhan's local time).
 * Unreadable or missing → now + 24 h.
 */
export function dhanExpiry(expiryTime: unknown, now = new Date()): Date {
  const fallback = new Date(now.getTime() + DHAN_TOKEN_HOURS * 3600_000);
  if (typeof expiryTime === "number" && Number.isFinite(expiryTime)) return new Date(expiryTime < 1e12 ? expiryTime * 1000 : expiryTime);
  if (typeof expiryTime !== "string" || !expiryTime.trim()) return fallback;
  let s = expiryTime.trim().replace(" ", "T");
  s = s.replace(/^(\d\d)[/-](\d\d)[/-](\d{4})/, "$3-$2-$1"); // DD/MM/YYYY → YYYY-MM-DD
  if (/^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d(\.\d+)?)?$/.test(s)) s += "+05:30";
  const t = Date.parse(s);
  return Number.isFinite(t) ? new Date(t) : fallback;
}

export type DhanConsumed = { dhanClientId?: string | number; dhanClientName?: string; accessToken?: string; expiryTime?: string | number };

/**
 * The session from a consume-consent response. The token must belong to the client ID the user
 * entered: this binds the callback to the login this user started (Dhan does not echo a `state`).
 */
export function dhanSessionFrom(r: DhanConsumed | null | undefined, expectedClientId: string, now = new Date()) {
  const accessToken = r?.accessToken?.trim();
  if (!accessToken) return { error: "Dhan did not return an access token. Please connect again." } as const;
  const got = r?.dhanClientId !== undefined && r?.dhanClientId !== null ? String(r.dhanClientId).trim() : "";
  if (got && got !== expectedClientId.trim()) return { error: "That Dhan login belongs to a different client ID than the one entered here." } as const;
  const clientId = got || expectedClientId.trim();
  const name = r?.dhanClientName?.trim();
  return { session: { clientId, accessToken }, label: name ? `${name} (${clientId})` : clientId, expiresAt: dhanExpiry(r?.expiryTime, now) } as const;
}

/**
 * XI.25A.06 token renewal, as in Dhan's official SDK (dhanhq 2.3.0, DhanLogin.renew_token):
 *   GET https://api.dhan.co/v2/RenewToken with headers access-token = the current, still active token, dhanClientId.
 * It returns a new token valid for another 24 hours. No PIN, TOTP, password or browser login is involved, and it only
 * works while the current token is active: once a token has lapsed the owner must log in again (MFA is never
 * bypassed). Renewal is therefore attempted while time is left, never after expiry.
 */
export const DHAN_RENEW_URL = "https://api.dhan.co/v2/RenewToken";
export const dhanRenewHeaders = (s: { accessToken: string; clientId: string }) => ({ "access-token": s.accessToken, dhanClientId: s.clientId, Accept: "application/json" });

/** Renew when less than this is left. Two daily crons 11.5 h apart and the minute monitor keep a token alive. */
export const DHAN_RENEW_WITHIN_HOURS = 23;

/** Whether a stored Dhan session should be renewed now: still active, and less than `withinHours` left. */
export function dhanRenewDue(expiresAt: Date | null, now = new Date(), withinHours = DHAN_RENEW_WITHIN_HOURS): "due" | "not-due" | "lapsed" | "unknown" {
  if (!expiresAt) return "unknown";
  const left = expiresAt.getTime() - now.getTime();
  if (left <= 60_000) return "lapsed";
  return left < withinHours * 3600_000 ? "due" : "not-due";
}

export type DhanRenewed = { accessToken?: string; token?: string; access_token?: string; expiryTime?: string | number; tokenExpiry?: string | number; dhanClientId?: string | number; status?: string; errorMessage?: string; message?: string };

/** The renewed session from a RenewToken response; refuses a token for another client or a response without one. */
export function dhanRenewedSession(r: DhanRenewed | null | undefined, clientId: string, now = new Date()) {
  const accessToken = (r?.accessToken ?? r?.token ?? r?.access_token ?? "").trim();
  if (!accessToken) return { error: `Dhan did not renew the token${r?.errorMessage || r?.message ? `: ${r.errorMessage ?? r.message}` : ""}.` } as const;
  const got = r?.dhanClientId !== undefined && r?.dhanClientId !== null ? String(r.dhanClientId).trim() : "";
  if (got && got !== clientId.trim()) return { error: "The renewed token belongs to a different Dhan client ID." } as const;
  return { session: { clientId: clientId.trim(), accessToken }, expiresAt: dhanExpiry(r?.expiryTime ?? r?.tokenExpiry, now) } as const;
}
