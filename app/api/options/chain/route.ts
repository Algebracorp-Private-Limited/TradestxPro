import { getOptionChain } from "@/lib/options/chain";
import { fail, json, userHandler } from "@/lib/api";

// With ?eod=1 (the Options terminal only, which labels them): without a live broker chain, end-of-day
// closes fill the chain (OSC-04). Other callers, such as the strategy builder, get the unpriced chain.
export const GET = userHandler(async ({ user, req }) => {
  const u = new URL(req.url).searchParams;
  const underlying = (u.get("u") ?? "NIFTY").slice(0, 40);
  const r = await getOptionChain(user.id, underlying, u.get("expiry") ?? undefined, u.get("exchange") ?? undefined, { eodFallback: u.get("eod") === "1" });
  return r ? json({ ok: true, ...r }) : fail("No listed options for that underlying.", 404);
});
