import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getSessionUser } from "@/lib/auth";
import { isAdmin } from "@/lib/admin";
import { AgentApp } from "@/components/agent/agent-app";

export const metadata: Metadata = { title: "Options Agent" };

/** Private Options Agent: admins only (everyone else gets a 404, so the page stays invisible). */
export default async function AgentPage() {
  const user = await getSessionUser();
  if (!isAdmin(user)) notFound();
  return <AgentApp />;
}
