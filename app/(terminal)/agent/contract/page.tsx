import type { Metadata } from "next";
import { Suspense } from "react";
import { notFound } from "next/navigation";
import { getSessionUser } from "@/lib/auth";
import { isAdmin } from "@/lib/admin";
import { ContractApp } from "@/components/agent/contract-app";
import { AGENTS_OFF, agentAccess } from "@/lib/agent/http";

/** Title only for administrators, so other users get no hint that the page exists. */
export async function generateMetadata(): Promise<Metadata> {
  return (await agentAccess(await getSessionUser(), false)) === "on" ? { title: "Option contract analysis" } : {};
}

/** Options Agent: analysis of one contract, bought or sold. Admins only, like the agent itself. */
export default async function ContractPage() {
  const user = await getSessionUser();
  if (!isAdmin(user)) notFound();
  const access = await agentAccess(user);
  if (access === "hidden") notFound();
  if (access !== "on") return <p className="rounded-xl border border-line bg-panel p-5 text-sm text-muted">{AGENTS_OFF}</p>;
  return <Suspense><ContractApp /></Suspense>;
}
