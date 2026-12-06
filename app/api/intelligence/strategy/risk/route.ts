import { fail, json, userHandler } from "@/lib/api";
import { requireFlag, symbolParam, rateLimit } from "@/lib/intelligence/http";
import { atmStrike, buildLegs } from "@/lib/intelligence/strategy/evaluate";
import { strategyEngineRisk } from "@/lib/intelligence/strategy/engine-risk";
import { getStrategy } from "@/lib/intelligence/strategy/registry";
import { strategyInputs } from "@/lib/intelligence/strategy/server";
import { router } from "@/lib/quant/router";

export const dynamic = "force-dynamic";

/**
 * Engine risk for one Strategy AI candidate (4.1A.4.6): position Greeks (incl. higher-order) and full-revaluation
 * scenarios. The legs are rebuilt here from the same chain Strategy AI used, never taken from the request, so the
 * figures always describe real listed contracts; `spot` (the analysis's) detects a moved at-the-money strike. Unavailable states are returned with their reason (HTTP 200).
 */
export const GET = userHandler(async ({ user, req }) => {
  const limited = await rateLimit("scenario", user.id);
  if (limited) return limited;
  const off = await requireFlag("RESEARCH");
  if (off) return off;
  const p = new URL(req.url).searchParams;
  const u = symbolParam(p.get("u"));
  const id = p.get("id") ?? "";
  const expiry = p.get("expiry") ?? undefined;
  if (!u) return fail("u (underlying) is required");
  if (expiry && !/^\d{4}-\d{2}-\d{2}$/.test(expiry)) return fail("invalid expiry");
  const def = /^[a-z0-9_.-]{1,60}$/i.test(id) ? getStrategy(id) : undefined;
  if (!def) return fail("unknown strategy", 404);
  const src = await strategyInputs(user.id, u, expiry);
  if (!src) return fail("No option chain for this underlying.", 404);
  const near = src.inputs.near;
  // The legs are rebuilt from the current chain. If the underlying has since moved to another at-the-money strike,
  // they would be different contracts from the ones the user is looking at: say so instead of showing their risk.
  const analysedSpot = Number(p.get("spot"));
  if (p.get("spot") && Number.isFinite(analysedSpot) && analysedSpot > 0) {
    const then = atmStrike(near, analysedSpot), now = atmStrike(near);
    if (then !== null && now !== null && then !== now) return json({ ok: true, risk: { available: false, reason: `the underlying has moved since the analysis (at-the-money strike ${then} → ${now}), so the legs would be different contracts; re-run Strategy AI` } });
  }
  const built = buildLegs(def, src.inputs);
  if (built.missing.length) return json({ ok: true, risk: { available: false, reason: `missing data: ${built.missing.slice(0, 3).join("; ")}` } });
  const risk = await strategyEngineRisk(router(), { legs: built.legs, underlying: u, spot: near.spot ?? NaN, lotSize: near.lotSize ?? NaN, futuresPrice: src.inputs.futures?.price ?? null });
  return json({ ok: true, underlying: u, expiry: near.expiry, strategy: def.id, source: src.source, provenance: near.provenance, risk });
});
