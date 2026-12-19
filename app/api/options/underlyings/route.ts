import { db } from "@/lib/db";
import { getConstituents } from "@/lib/constituents";
import { UNDERLYING_INDEX } from "@/lib/options/underlyings";
import { listOptionUnderlyings } from "@/lib/options/underlying-list";
import { istToday } from "@/lib/instrument-map";
import { json, userHandler } from "@/lib/api";

/**
 * Option underlyings for the option finder (Options page and screener). Without ?index: index underlyings
 * + stock underlyings with a live listed expiry, each with its nearest expiry, live-expiry count and lot
 * size (from the contract master). With ?index=NIFTY (an index underlying): its constituent stocks that
 * have listed options.
 */
export const GET = userHandler(async ({ req }) => {
  const list = await listOptionUnderlyings(await db(), istToday());
  const index = new URL(req.url).searchParams.get("index")?.toUpperCase();
  if (index) {
    const key = UNDERLYING_INDEX[index] ?? index;
    const members = await getConstituents(key);
    const fno = new Map(list.stocks.map((o) => [o.symbol, o]));
    return json({
      ok: true,
      index,
      stocks: members.filter((m) => fno.has(m.symbol)).map((m) => ({ ...fno.get(m.symbol)!, name: m.name })),
      withoutOptions: members.filter((m) => !fno.has(m.symbol)).length,
    });
  }
  return json({ ok: true, ...list });
});
