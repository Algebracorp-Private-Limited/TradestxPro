import { json } from "@/lib/api";
import { adminHandler } from "@/lib/agent/http";
import { getUniverse } from "@/lib/agent/universe";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** Option universe for the agent: index options, and every F&O stock grouped by sector. Admin only. */
export const GET = adminHandler(async () => json({ ok: true, ...(await getUniverse()) }));
