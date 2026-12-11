import "server-only";
import { db, isDbConfigured } from "../db";
import type { Session } from "../brokers/common";
import { DEFAULT_TARGETS, DHAN_API, DHAN_PROBES, PROBE_SPACING_MS, analyseExpiryList, observe, summarise, type ProbeClass, type ProbeObservation, type ProbeReport, type ProbeTargets } from "./dhan-probe.ts";

/**
 * Runs the read-only Dhan probe with the caller's own session (B.32). Calls are made one at a time, spaced inside
 * the published limits; the access token is sent only to api.dhan.co and never returned. The scrip-master probe
 * fetches only the first 4 KB (the header) of Dhan's public file, without credentials.
 */
async function targets(): Promise<ProbeTargets> {
  const t: ProbeTargets = { ...DEFAULT_TARGETS };
  if (!isDbConfigured()) return t;
  try {
    const sql = await db();
    const today = new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
    const [fut] = await sql<{ token: string; expiry: Date }[]>`
      SELECT token, expiry FROM derivative_contracts WHERE exchange = 'NFO' AND underlying = 'NIFTY' AND instrument_type = 'FUTIDX'
        AND expiry >= ${today} ORDER BY expiry LIMIT 1`;
    if (fut) t.future = { id: fut.token, label: `NIFTY future ${fut.expiry.toISOString().slice(0, 10)} (NSE_FNO ${fut.token})` };
    const opts = await sql<{ token: string; strike: string; option_type: string; expiry: Date }[]>`
      SELECT token, strike, option_type, expiry FROM derivative_contracts WHERE exchange = 'NFO' AND underlying = 'NIFTY' AND instrument_type = 'OPTIDX'
        AND option_type = 'CE' AND expiry = (SELECT min(expiry) FROM derivative_contracts WHERE exchange = 'NFO' AND underlying = 'NIFTY' AND instrument_type = 'OPTIDX' AND expiry >= ${today})
      ORDER BY strike`;
    const mid = opts[Math.floor(opts.length / 2)];
    if (mid) t.option = { id: mid.token, label: `NIFTY ${Number(mid.strike)} CE ${mid.expiry.toISOString().slice(0, 10)} (NSE_FNO ${mid.token})` };
  } catch {
    // no contract table: the futures and option probes are skipped
  }
  return t;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function runDhanProbe(session: Session, now = new Date()): Promise<ProbeReport> {
  const t = await targets();
  const last: Partial<Record<ProbeClass, number>> = {};
  const observations: ProbeObservation[] = [];
  for (const def of DHAN_PROBES) {
    const req = def.build(t, now);
    if ("skip" in req) {
      observations.push({ probe: def.id, label: def.label, outcome: "skipped", fields: {}, facts: [], error: req.skip });
      continue;
    }
    const wait = (last[req.cls] ?? 0) + PROBE_SPACING_MS[req.cls] - Date.now();
    if (wait > 0) await sleep(wait);
    const started = Date.now();
    last[req.cls] = started;
    try {
      const res = "url" in req
        ? await fetch(req.url, { headers: { Range: req.range }, cache: "no-store", signal: AbortSignal.timeout(15_000) })
        : await fetch(DHAN_API + req.endpoint, {
            method: "POST",
            headers: { "access-token": session.accessToken, "client-id": session.clientId, "Content-Type": "application/json", Accept: "application/json" },
            body: JSON.stringify(req.body),
            cache: "no-store",
            signal: AbortSignal.timeout(15_000),
          });
      const text = "url" in req ? (await res.text()).slice(0, 4096) : await res.text();
      let body: unknown = text;
      if (!("url" in req)) {
        try {
          body = text ? JSON.parse(text) : null;
        } catch {
          body = null;
        }
      }
      const ob = observe(def, res.status, Date.now() - started, body);
      if (def.id === "expiry-list" && ob.outcome === "ok") t.expiry = analyseExpiryList(body).first;
      observations.push(ob);
    } catch (e) {
      const timeout = (e as Error).name === "TimeoutError";
      observations.push({ probe: def.id, label: def.label, outcome: "error", ms: Date.now() - started, fields: {}, facts: [], error: timeout ? "No response within 15 s" : "Could not reach Dhan" });
    }
  }
  const targetsUsed = [t.equity.label, t.index.label, t.future?.label, t.option?.label, t.expiry ? `expiry ${t.expiry}` : null].filter((x): x is string => !!x);
  return { at: now.toISOString(), broker: "dhan", targets: targetsUsed, observations, ...summarise(observations) };
}
