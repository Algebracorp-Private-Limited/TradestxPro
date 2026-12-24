import { json } from "@/lib/api";
import { adminHandler } from "@/lib/agent/http";
import { ownerUserId } from "@/lib/agent/store";
import { monitorState } from "@/lib/intelligence/xi/monitor-server";
import { dueTasks, workerHealth } from "@/lib/intelligence/xi/monitor-schedule";

// XI.18 monitor state and health (owner only, read-only).
export const GET = adminHandler(async ({ user }) => {
  const s = await monitorState((await ownerUserId())?.id ?? user.id);
  const now = new Date();
  return json({ health: workerHealth(s.beat, now), schedule: dueTasks(now, s.last), ...s, lock: undefined });
});
