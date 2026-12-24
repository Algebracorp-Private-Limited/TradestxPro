import { fail, json } from "@/lib/api";
import { adminHandler } from "@/lib/agent/http";
import { audit } from "@/lib/auth";
import { chat } from "@/lib/intelligence/xi/chat-server";

// XI.21 chat (owner only). POST { question } → an answer built from the agents' recorded research and the platform's
// engines. The same owner check and regulatory gates as every XIntelligence page apply; there is no order route.
export const maxDuration = 60;

export const POST = adminHandler(async ({ user, req }) => {
  const body = (await req.json().catch(() => null)) as { question?: unknown } | null;
  const q = typeof body?.question === "string" ? body.question.trim() : "";
  if (!q) return fail("Ask a question.");
  if (q.length > 500) return fail("Keep the question under 500 characters.");
  const answer = await chat(user.id, q);
  if (answer.intent === "execution") await audit(user.id, "xi.chat.execution_refused", { question: q.slice(0, 200) });
  return json(answer);
});
