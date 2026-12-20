import { runOverview } from "@/lib/market/service";
import { json, userHandler } from "@/lib/api";

/** MKT-01 market overview: every widget's data in one call. */
export const GET = userHandler(async ({ user }) => json({ ok: true, ...(await runOverview(user.id)) }));
