import { db } from "@/lib/db";
import { fail, json, userHandler } from "@/lib/api";
import { isAdmin } from "@/lib/admin";
import { ownerUserId } from "@/lib/agent/store";
import { paiseTick, flowSeriesFor, heartbeats, latestDay, readMinutes } from "@/lib/feed/store";

export const dynamic = "force-dynamic";

/**
 * Recorded order flow for the chart's footprint panel (owner only: the data comes from the owner's own broker
 * session). `?symbol=<chart symbol>&date=YYYY-MM-DD` (default: the latest recorded day). Returns the minutes; the
 * browser builds the footprint, delta and CVD from them. This is market data, not a recommendation, so it does not
 * depend on the agents switch; but only the dedicated owner account sees it (an administrator is not the owner).
 * Everyone else gets a plain 404.
 */
export const GET = userHandler(async ({ user, req }) => {
  const owner = isAdmin(user) ? await ownerUserId().catch(() => null) : null;
  if (!owner || !user || owner.id !== user.id) return fail("Not found.", 404);
  const sp = new URL(req.url).searchParams;
  const sql = await db();
  const target = await flowSeriesFor(sql, sp.get("symbol") ?? "");
  const recorder = await heartbeats(sql).catch(() => []);
  if (!target) return json({ ok: true, minutes: [], series: null, note: "No recorded order flow for this chart: the recorder covers the NIFTY 50 stocks and the NIFTY and BANKNIFTY futures.", recorder });
  const date = sp.get("date");
  let range: [number, number] | null = null;
  if (date) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return fail("Bad date.");
    const d = Date.parse(`${date}T00:00:00+05:30`) / 1000;
    range = [d, d + 86_400];
  } else range = await latestDay(sql, target.series, "dhan-feed");
  const minutes = range ? await readMinutes(sql, target.series, "dhan-feed", range[0], range[1]) : [];
  // Tick size of the recorded series, so the rows match the instrument's price grid.
  const [t] = target.series.startsWith("NFO:")
    ? await sql<{ tick: string | null }[]>`SELECT tick_size::text AS tick FROM derivative_contracts WHERE exchange = 'NFO' AND token = ${target.series.slice(4)} LIMIT 1`
    : await sql<{ tick: string | null }[]>`SELECT tick_size::text AS tick FROM instruments WHERE exchange = 'NSE' AND symbol = ${target.series.slice(4)} AND active ORDER BY id LIMIT 1`;
  const tick = !t?.tick ? null : target.series.startsWith("NFO:") ? paiseTick(t.tick) : Number(t.tick) > 0 ? Number(t.tick) : null;
  return json({ ok: true, series: target.series, note: target.note, source: "dhan-feed", provider: "Dhan", tick, minutes, recorder });
});
