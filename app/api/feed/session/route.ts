import { db, isDbConfigured } from "@/lib/db";
import { fail, json } from "@/lib/api";
import { ownerUserId } from "@/lib/agent/store";
import { brokerSession } from "@/lib/brokers/store";
import { getConstituents } from "@/lib/constituents";
import { recorderInstruments, recorderTokenOk } from "@/lib/feed/store";

export const dynamic = "force-dynamic";

/**
 * For the owner's feed recorder only (Bearer RECORDER_TOKEN; anything else is 404). Returns the owner's current Dhan
 * live-feed credentials (client ID and access token, which the site renews daily) and the instruments to subscribe.
 * The recorder keeps the token in memory only and asks again each session. Read-only use: the recorder only opens
 * the market-data WebSocket; it has no order code. 409 when Dhan is not connected or the session has expired.
 */
export async function GET(req: Request) {
  if (!recorderTokenOk(req)) return fail("Not found.", 404);
  if (!isDbConfigured()) return fail("Database not configured.", 503);
  const owner = await ownerUserId();
  if (!owner) return fail("No owner account configured.", 409);
  const s = await brokerSession(owner.id, "dhan");
  const accessToken = typeof s?.accessToken === "string" ? s.accessToken : "";
  const clientId = typeof s?.clientId === "string" ? s.clientId : "";
  if (!accessToken || !clientId) return fail("Dhan is not connected (or its session expired): connect it at /brokers.", 409);
  const sql = await db();
  const members = (await getConstituents("NIFTY 50").catch(() => [])).map((m) => m.symbol);
  const instruments = await recorderInstruments(sql, members);
  const res = json({ ok: true, broker: "dhan", source: "dhan-feed", clientId, accessToken, mode: "full", lttOffsetS: Number(process.env.DHAN_LTT_OFFSET_S) || 0, instruments });
  res.headers.set("cache-control", "no-store");
  return res;
}
