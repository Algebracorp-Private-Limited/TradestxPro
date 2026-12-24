import { fail, json } from "@/lib/api";
import { adminHandler } from "@/lib/agent/http";
import { audit } from "@/lib/auth";
import { ownerUserId } from "@/lib/agent/store";
import { journal, saveReview, type Review } from "@/lib/intelligence/xi/journal-server";

// XI.22 research performance and journal (owner only). GET → the journal; POST { id, status, note } records the
// owner's review of an improvement proposal. A review never changes a live rule: that needs a versioned code change.
export const maxDuration = 60;
const STATUSES: Review["status"][] = ["under evaluation", "rejected", "accepted for testing"];
const owner = async (fallback: number) => (await ownerUserId())?.id ?? fallback;

export const GET = adminHandler(async ({ user, req }) => {
  const days = Math.min(730, Math.max(7, Number(new URL(req.url).searchParams.get("days")) || 180));
  return json(await journal(await owner(user.id), days));
});

export const POST = adminHandler(async ({ user, req }) => {
  const b = (await req.json().catch(() => null)) as { id?: unknown; status?: unknown; note?: unknown } | null;
  if (typeof b?.id !== "string" || !/^[a-z]+(:[\w .&-]{1,80})?$/i.test(b.id)) return fail("Unknown proposal.");
  if (!STATUSES.includes(b.status as Review["status"])) return fail(`status must be one of: ${STATUSES.join(", ")}.`);
  const reviews = await saveReview(await owner(user.id), b.id, b.status as Review["status"], typeof b.note === "string" ? b.note : "");
  await audit(user.id, "xi.journal.review", { id: b.id, status: b.status });
  return json({ reviews });
});
