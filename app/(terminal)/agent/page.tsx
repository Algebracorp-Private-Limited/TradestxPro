import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getSessionUser } from "@/lib/auth";
import { isAdmin } from "@/lib/admin";
import { AgentApp } from "@/components/agent/agent-app";
import { AGENTS_OFF, agentAccess } from "@/lib/agent/http";

/** Title only for administrators, so other users get no hint that the page exists. */
export async function generateMetadata(): Promise<Metadata> {
  return (await agentAccess(await getSessionUser(), false)) === "on" ? { title: "Options Agent" } : {};
}

/** Private Options Agent: admins only (everyone else gets a 404, so the page stays invisible). */
export default async function AgentPage() {
  const user = await getSessionUser();
  if (!isAdmin(user)) notFound();
  const access = await agentAccess(user);
  if (access === "hidden") notFound();
  if (access !== "on") return <p className="rounded-xl border border-line bg-panel p-5 text-sm text-muted">{AGENTS_OFF}</p>;
  return <AgentApp />;
}
