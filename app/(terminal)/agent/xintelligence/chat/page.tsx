import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getSessionUser } from "@/lib/auth";
import { isAdmin } from "@/lib/admin";
import { AGENTS_OFF, agentAccess } from "@/lib/agent/http";
import { EXAMPLES } from "@/lib/intelligence/xi/chat-intents";
import { XiChat } from "@/components/agent/xi-chat";

export async function generateMetadata(): Promise<Metadata> {
  return (await agentAccess(await getSessionUser(), false)) === "on" ? { title: "XIntelligence — Chat", robots: { index: false, follow: false } } : {};
}

/** XI.21 chat over verified research (owner only). */
export default async function ChatPage() {
  const user = await getSessionUser();
  if (!isAdmin(user)) notFound();
  const access = await agentAccess(user);
  if (access === "hidden") notFound();
  if (access !== "on") return <p className="rounded-xl border border-line bg-panel p-5 text-sm text-muted">{AGENTS_OFF}</p>;
  return (
    <div className="space-y-4">
      <header className="space-y-1">
        <h1 className="text-xl font-semibold">XIntelligence Chat</h1>
        <p className="text-sm text-muted">Ask about the agents&apos; research. Every answer comes from the recommendation archive, the live monitor or the platform&apos;s own engines (market, technical, options, XStrategy, XRisk), and names its source. The chat never makes up a recommendation, follows the same owner and regulatory gates as the pages, and cannot place orders.</p>
      </header>
      <XiChat examples={EXAMPLES} />
    </div>
  );
}
