import { getOptionChain } from "@/lib/options/chain";
import { fail, json, userHandler } from "@/lib/api";

// The Options page: without a live broker chain, end-of-day closes are shown, labelled as such (OSC-04).
export const GET = userHandler(async ({ user, req }) => {
  const u = new URL(req.url).searchParams;
  const underlying = (u.get("u") ?? "NIFTY").slice(0, 40);
  const r = await getOptionChain(user.id, underlying, u.get("expiry") ?? undefined, u.get("exchange") ?? undefined, { eodFallback: true });
  return r ? json({ ok: true, ...r }) : fail("No listed options for that underlying.", 404);
});
