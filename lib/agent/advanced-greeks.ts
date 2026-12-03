// Second-order Greeks for the Options Agent's contract ideas, from the Python quant engine (engine-only).
// One batched request per scan batch, bounded in time; when the engine is off, slow or failing the ideas
// are unchanged (no advancedGreeks), so the agent never waits on or depends on the engine.
import { RISK_FREE } from "./payoff.ts";
import type { AdvancedGreeks, ContractIdea } from "./opportunities.ts";
import type { CalcRouter } from "../quant/router.ts";
import { daysToExpiry } from "../quant/futures.ts";

export async function attachAdvancedGreeks(ideas: ContractIdea[], router: CalcRouter | null, now = new Date(), budgetMs = 4000): Promise<number> {
  if (!router || router.mode === "off") return 0;
  const todo = ideas.filter((c) => c.spot && c.spot > 0 && c.ivPct && c.ivPct > 0 && daysToExpiry(c.expiry, now) > 0);
  if (!todo.length) return 0;
  const contracts = todo.map((c) => ({ underlying: c.spot!, strike: c.strike, days: daysToExpiry(c.expiry, now), r: RISK_FREE, q: 0, right: c.right, sigma: c.ivPct! / 100 }));
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<null>((res) => (timer = setTimeout(() => res(null), budgetMs)));
  const r = await Promise.race([router.engineOnly("options.secondOrder", (c) => c.optionsPrice({ contracts })), late]).finally(() => clearTimeout(timer));
  if (!r || !r.available) return 0;
  let n = 0;
  r.value.results.forEach((res, i) => {
    const g = res.greeks;
    if (!g || ![g.vanna, g.volga, g.charm, g.speed, g.zomma, g.color, g.veta].every(Number.isFinite)) return;
    const c = todo[i], lot = c.lotSize ?? 1;
    const ag: AdvancedGreeks = {
      per: c.lotSize ? `per lot of ${c.lotSize}` : "per unit",
      vanna: g.vanna * lot, volga: g.volga * lot, charm: g.charm * lot, speed: g.speed * lot, zomma: g.zomma * lot, color: g.color * lot, veta: g.veta * lot,
      source: "python-quant-engine",
    };
    c.advancedGreeks = ag;
    n++;
  });
  return n;
}
