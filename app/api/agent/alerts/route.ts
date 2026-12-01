import { json } from "@/lib/api";
import { adminHandler } from "@/lib/agent/http";
import { listAlerts } from "@/lib/agent/store";

export const dynamic = "force-dynamic";

export const GET = adminHandler(async ({ user }) => json({ ok: true, alerts: await listAlerts(user.id, 100) }));
