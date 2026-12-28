import { json } from "@/lib/api";
import { adminHandler } from "@/lib/agent/http";
import { ownerUserId } from "@/lib/agent/store";
import { monitorRefresh } from "@/lib/intelligence/xi/monitor-server";

// Owner-only: re-read prices and evidence for every monitored recommendation now. Research only: no order path.
export const maxDuration = 300;

export const POST = adminHandler(async ({ user }) => {
  const r = await monitorRefresh((await ownerUserId())?.id ?? user.id, "owner-refresh");
  return json(r);
});
