import type { Metadata } from "next";
import { Suspense } from "react";
import { getSessionUser } from "@/lib/auth";
import { SuiteLanding } from "@/components/chart/suite/suite-landing";

export const metadata: Metadata = { title: "XChart Suite" };

const PLAN_NAMES: Record<string, string> = { trial: "Free trial", essential: "Essential", plus: "Plus", premium: "Premium", ultimate: "Ultimate" };

export default async function SuitePage() {
  const user = await getSessionUser();
  const plan = user ? PLAN_NAMES[user.plan.toLowerCase()] ?? user.plan : null;
  return (
    <Suspense fallback={<p className="text-sm text-muted">Loading XChart Suite…</p>}>
      <SuiteLanding plan={plan} />
    </Suspense>
  );
}
