import "server-only";
import { randomBytes } from "node:crypto";
import { db } from "../db";
import { BROKER_BY_ID, CALLBACK_PATH, type BrokerId } from "./catalog";
import { open, seal } from "./vault";
import { ADAPTERS, HISTORY_PREFERENCE } from "./adapters";
import { BrokerAuthError, BrokerError, type Creds, type Instrument, type LoginResult, type Session, type Tf, lookbackDays } from "./common";
import type { Bar } from "../ta/catalog";
import { DHAN_RENEW_WITHIN_HOURS, dhanRenewDue } from "./dhan-auth";
import { audit } from "../auth";

export type ConnectionView = {
  broker: BrokerId;
  status: "pending" | "connected" | "expired" | "error";
  label: string | null;
  connectedAt: string | null;
  expiresAt: string | null;
  lastError: string | null;
  hasSavedDetails: boolean;
};

type Row = {
  broker: BrokerId; status: string; account_label: string | null; credentials_enc: string | null; session_enc: string | null;
  oauth_state: string | null; expires_at: Date | null; last_error: string | null; connected_at: Date | null;
};

export function siteOrigin(req: Request): string {
  const h = req.headers;
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "www.tradestxpro.com";
  const proto = h.get("x-forwarded-proto") ?? (host.startsWith("localhost") ? "http" : "https");
  return `${proto}://${host}`;
}

export const redirectUriFor = (req: Request, broker: BrokerId) => siteOrigin(req) + CALLBACK_PATH(broker);

const effectiveStatus = (r: Row): ConnectionView["status"] =>
  r.status === "connected" && r.expires_at && r.expires_at.getTime() < Date.now() ? "expired" : (r.status as ConnectionView["status"]);

export async function listConnections(userId: number): Promise<ConnectionView[]> {
  const sql = await db();
  const rows = await sql<Row[]>`SELECT * FROM broker_connections WHERE user_id = ${userId} ORDER BY broker`;
  return rows.map((r) => ({
    broker: r.broker,
    status: effectiveStatus(r),
    label: r.account_label,
    connectedAt: r.connected_at?.toISOString() ?? null,
    expiresAt: r.expires_at?.toISOString() ?? null,
    lastError: r.last_error,
    hasSavedDetails: Boolean(r.credentials_enc),
  }));
}

async function getRow(userId: number, broker: BrokerId): Promise<Row | null> {
  const sql = await db();
  const [r] = await sql<Row[]>`SELECT * FROM broker_connections WHERE user_id = ${userId} AND broker = ${broker}`;
  return r ?? null;
}

export async function savedCreds(userId: number, broker: BrokerId): Promise<Creds> {
  const r = await getRow(userId, broker);
  return r?.credentials_enc ? open<Creds>(r.credentials_enc) : {};
}

/** Keeps only fields the catalogue marks as storable (never TOTP/MPIN). */
function storable(broker: BrokerId, fields: Creds): Creds {
  const out: Creds = {};
  for (const f of BROKER_BY_ID[broker].fields) if (f.store && fields[f.key]) out[f.key] = String(fields[f.key]).trim();
  return out;
}

export async function beginRedirect(userId: number, broker: BrokerId, fields: Creds, redirectUri: string): Promise<string> {
  const adapter = ADAPTERS[broker];
  if (!adapter.loginUrl) throw new Error("This broker does not use a redirect login.");
  const prev = await savedCreds(userId, broker);
  // Only fields the catalogue still lists are kept (e.g. a retired Dhan access token is dropped).
  const creds = { ...storable(broker, prev), ...storable(broker, fields) };
  const state = randomBytes(16).toString("base64url");
  const url = await adapter.loginUrl({ creds, state, redirectUri });
  const sql = await db();
  await sql`
    INSERT INTO broker_connections (user_id, broker, status, credentials_enc, oauth_state, updated_at)
    VALUES (${userId}, ${broker}, 'pending', ${Object.keys(creds).length ? seal(creds) : null}, ${state}, now())
    ON CONFLICT (user_id, broker) DO UPDATE SET
      status = CASE WHEN broker_connections.status = 'connected' THEN broker_connections.status ELSE 'pending' END,
      credentials_enc = COALESCE(EXCLUDED.credentials_enc, broker_connections.credentials_enc),
      oauth_state = EXCLUDED.oauth_state, updated_at = now()`;
  return url;
}

async function store(userId: number, broker: BrokerId, res: LoginResult, creds: Creds | null) {
  const sql = await db();
  await sql`
    INSERT INTO broker_connections (user_id, broker, status, account_label, credentials_enc, session_enc, expires_at, connected_at, last_error, oauth_state, updated_at)
    VALUES (${userId}, ${broker}, 'connected', ${res.label}, ${creds && Object.keys(creds).length ? seal(creds) : null}, ${seal(res.session)}, ${res.expiresAt}, now(), NULL, NULL, now())
    ON CONFLICT (user_id, broker) DO UPDATE SET status = 'connected', account_label = EXCLUDED.account_label,
      credentials_enc = COALESCE(EXCLUDED.credentials_enc, broker_connections.credentials_enc),
      session_enc = EXCLUDED.session_enc, expires_at = EXCLUDED.expires_at, connected_at = now(),
      last_error = NULL, oauth_state = NULL, updated_at = now()`;
}

export async function recordError(userId: number, broker: BrokerId, message: string, expired = false) {
  const sql = await db();
  await sql`
    INSERT INTO broker_connections (user_id, broker, status, last_error, updated_at) VALUES (${userId}, ${broker}, ${expired ? "expired" : "error"}, ${message.slice(0, 300)}, now())
    ON CONFLICT (user_id, broker) DO UPDATE SET status = CASE WHEN ${expired} OR broker_connections.status <> 'connected' THEN EXCLUDED.status ELSE broker_connections.status END,
      last_error = EXCLUDED.last_error, updated_at = now()`;
}

export async function completeRedirect(userId: number, broker: BrokerId, params: Record<string, string>, redirectUri: string): Promise<LoginResult> {
  const row = await getRow(userId, broker);
  if (!row) throw new Error("No pending connection. Please start again from Broker Connections.");
  // ICICI does not echo `state`. Dhan does not either: it needs a login started here (a pending state), and the
  // adapter checks the token belongs to the client ID saved with it. Every other flow must match the state we issued.
  const stateOk = broker === "icici" || (broker === "dhan" ? Boolean(row.oauth_state) : Boolean(row.oauth_state) && params.state === row.oauth_state);
  if (!stateOk) {
    throw new Error("This login link has expired or did not start here. Please connect again.");
  }
  const creds = row.credentials_enc ? open<Creds>(row.credentials_enc) : {};
  const res = await ADAPTERS[broker].complete!({ params, creds, redirectUri });
  await store(userId, broker, res, null);
  return res;
}

export async function formConnect(userId: number, broker: BrokerId, fields: Creds): Promise<LoginResult> {
  const adapter = ADAPTERS[broker];
  if (!adapter.formLogin) throw new Error("This broker uses a redirect login.");
  const prev = await savedCreds(userId, broker);
  const merged = { ...prev, ...Object.fromEntries(Object.entries(fields).filter(([, v]) => v)) };
  const res = await adapter.formLogin(merged);
  await store(userId, broker, res, storable(broker, merged));
  return res;
}

export async function disconnect(userId: number, broker: BrokerId, forget: boolean) {
  const sql = await db();
  if (forget) await sql`DELETE FROM broker_connections WHERE user_id = ${userId} AND broker = ${broker}`;
  else await sql`UPDATE broker_connections SET status = 'expired', session_enc = NULL, expires_at = NULL, updated_at = now() WHERE user_id = ${userId} AND broker = ${broker}`;
}

/** The user's own live session for one broker, or null (not connected, expired or unreadable). */
export async function brokerSession(userId: number, broker: BrokerId): Promise<Session | null> {
  const sql = await db();
  const [r] = await sql<Row[]>`
    SELECT * FROM broker_connections WHERE user_id = ${userId} AND broker = ${broker} AND status = 'connected'
       AND session_enc IS NOT NULL AND (expires_at IS NULL OR expires_at > now())`;
  if (!r) return null;
  try {
    return open<Session>(r.session_enc!);
  } catch {
    return null;
  }
}

/** Connected brokers (by preference) that can serve historical candles. */
async function historyBrokers(userId: number): Promise<{ broker: BrokerId; session: Session; creds: Creds }[]> {
  const sql = await db();
  const rows = await sql<Row[]>`
    SELECT * FROM broker_connections WHERE user_id = ${userId} AND status = 'connected' AND session_enc IS NOT NULL
       AND (expires_at IS NULL OR expires_at > now())`;
  const out: { broker: BrokerId; session: Session; creds: Creds }[] = [];
  for (const b of HISTORY_PREFERENCE) {
    const r = rows.find((x) => x.broker === b);
    if (!r || !ADAPTERS[b].history) continue;
    try {
      out.push({ broker: b, session: open<Session>(r.session_enc!), creds: r.credentials_enc ? open<Creds>(r.credentials_enc) : {} });
    } catch {
      // undecryptable row: skip
    }
  }
  return out;
}

/** First connected broker (by preference) that can serve historical candles. */
export async function historyBroker(userId: number): Promise<{ broker: BrokerId; session: Session; creds: Creds } | null> {
  return (await historyBrokers(userId))[0] ?? null;
}

/** Brokers that can chart a single futures/options contract. */
const CONTRACT_HISTORY: BrokerId[] = ["icici", "dhan", "angel"];

/**
 * Candles from the user's connected brokers in HISTORY_PREFERENCE order: when one fails, the next
 * is tried. Expired sessions are marked; other refusals are only recorded.
 */
export async function brokerHistory(userId: number, inst: Instrument, tf: Tf): Promise<{ broker: BrokerId; bars: Bar[] } | null> {
  const list = (await historyBrokers(userId)).filter((hb) => !inst.contract || CONTRACT_HISTORY.includes(hb.broker));
  if (!list.length) {
    if (inst.contract && (await historyBrokers(userId)).length) throw new BrokerError("Contract charts need ICICI Direct, Dhan or Angel One.");
    return null;
  }
  const to = new Date();
  const from = new Date(to.getTime() - lookbackDays(tf) * 86400_000);
  let last: unknown = null;
  for (const hb of list) {
    try {
      const bars = await ADAPTERS[hb.broker].history!({ session: hb.session, creds: hb.creds, inst, tf, from, to });
      return { broker: hb.broker, bars };
    } catch (e) {
      last = e;
      await recordError(userId, hb.broker, (e as Error).message, e instanceof BrokerAuthError).catch(() => {});
    }
  }
  throw last;
}

export type RenewalResult = { userId: number; broker: BrokerId; result: "renewed" | "not-due" | "lapsed" | "failed" | "unknown-expiry"; expiresAt: string | null; note: string };

/**
 * XI.25A.06: extends every connected session whose broker supports renewal (Dhan RenewToken) while it is still
 * active and less than `withinHours` is left. Called by the daily Vercel crons (instruments, eod) and the minute
 * monitor, so a Dhan token is renewed well before it lapses and the owner does not have to log in every day.
 * A refusal keeps the current token (it stays valid until its own expiry) and records why, so the connections page
 * asks for a login in time. A lapsed token is never renewed: that needs the broker's own login with MFA.
 */
export async function renewBrokerSessions(now = new Date(), withinHours = DHAN_RENEW_WITHIN_HOURS): Promise<RenewalResult[]> {
  const sql = await db();
  const renewable = (Object.keys(ADAPTERS) as BrokerId[]).filter((b) => ADAPTERS[b].renew);
  if (!renewable.length) return [];
  const rows = await sql<(Row & { user_id: number })[]>`SELECT * FROM broker_connections WHERE status = 'connected' AND session_enc IS NOT NULL AND broker IN ${sql(renewable)}`;
  const out: RenewalResult[] = [];
  for (const r of rows) {
    const due = dhanRenewDue(r.expires_at, now, withinHours);
    const base = { userId: Number(r.user_id), broker: r.broker, expiresAt: r.expires_at?.toISOString() ?? null };
    if (due !== "due") {
      out.push({ ...base, result: due === "unknown" ? "unknown-expiry" : due, note: due === "lapsed" ? "The token has lapsed: log in again on Broker connections." : due === "unknown" ? "No expiry recorded." : "More than the renewal window is left." });
      continue;
    }
    try {
      const res = await ADAPTERS[r.broker].renew!({ session: open<Session>(r.session_enc!), creds: r.credentials_enc ? open<Creds>(r.credentials_enc) : {} });
      // Compare-and-set on the old session, so a login made meanwhile is never overwritten by a renewal.
      const u = await sql`UPDATE broker_connections SET session_enc = ${seal(res.session)}, expires_at = ${res.expiresAt}, last_error = NULL, updated_at = now()
        WHERE user_id = ${r.user_id} AND broker = ${r.broker} AND session_enc = ${r.session_enc}`;
      out.push({ ...base, result: u.count ? "renewed" : "not-due", expiresAt: res.expiresAt?.toISOString() ?? null, note: u.count ? "Renewed for another 24 hours." : "A new login happened meanwhile; kept it." });
      if (u.count) await audit(Number(r.user_id), "broker.session.renewed", { broker: r.broker, expiresAt: res.expiresAt?.toISOString() ?? null });
    } catch (e) {
      const msg = `Automatic renewal failed (${((e as Error).message || "error").slice(0, 160)}). The current token stays valid until ${r.expires_at?.toISOString() ?? "its expiry"}; log in again before then.`;
      await sql`UPDATE broker_connections SET last_error = ${msg.slice(0, 300)}, updated_at = now() WHERE user_id = ${r.user_id} AND broker = ${r.broker}`;
      out.push({ ...base, result: "failed", note: msg });
    }
  }
  return out;
}
