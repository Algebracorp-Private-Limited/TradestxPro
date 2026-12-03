import { listConnections } from "@/lib/brokers/store";
import { isVaultConfigured } from "@/lib/brokers/vault";
import { BROKERS } from "@/lib/brokers/catalog";
import { json, userHandler } from "@/lib/api";

export const GET = userHandler(async ({ user }) => {
  const connections = await listConnections(user.id);
  // Every broker can be connected with the user's own API app; `platform` marks one-click brokers
  // whose TradestXPro platform app keys are configured (no own-app keys needed).
  const platform = Object.fromEntries(BROKERS.map((b) => [b.id, Boolean(b.platformKeys?.length && b.platformKeys.every((k) => Boolean(process.env[k])))]));
  return json({ ok: true, configured: isVaultConfigured(), connections, platform });
});
