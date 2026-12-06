# Infrastructure cost model: Python quant engine (4.1A.1.6, revised in 4.1A.5.8; register PERF-001)

**Status: option A chosen by the owner (2026-12-03).** Deployment is scripted and documented in `QUANT_ENGINE_DEPLOYMENT.md`; the Google Cloud project, billing and the first deploy are owner steps. Hosting the engine is an owner decision with a possible recurring cost. Until the owner decides, the app runs on its validated TypeScript engines; engine-only analytics (patterns, second-order Greeks, GARCH, VaR, the surface) report that they are unavailable.

Prices were collected on 2026-12-02 from the providers' public pricing pages, listed at the end. Prices change; check them again before you decide.

## 1. What the engine needs (measured, `QUANT_ENGINE_BENCHMARKS.md`)

| Resource | Measured |
|---|---|
| Memory | About 91 MB per Uvicorn worker after start-up; about 225 MB for the image's default of 2 workers. The largest rolling calculations add about 70–100 MB. **512 MB is the right size; 256 MB is too tight.** |
| CPU | Engine-only calls take 7–40 ms each (patterns on 1,000 bars, payoff, GARCH, VaR). 5,000 option contracts with implied volatility and Greeks take about 0.5 s (re-measured 2026-12-06 with valid premiums; the earlier 0.2 s skipped about half the contracts). |
| Start-up | About 0.6 s for imports and app creation, plus the platform's container start (cold start). |
| Storage | None. The engine is stateless. |
| Memory under load (4.1A.5.8, local synthetic, real HTTP) | One worker: 157 MiB resident after its first calculations, 261 MiB peak after 100,000-candle requests with up to 50 indicators (`QUANT_ENGINE_BENCHMARKS.md` §7). Two workers serving the largest requests at the same time could approach 520 MiB. **Revised: 512 MB fits the expected workload (scan batches peaked under 261 MiB for the single worker), but if 100,000-candle requests are allowed in production, either give the service 1 GB or run one worker per 512 MB instance.** Re-measure on the chosen host. |

## 2. Workload estimate

Today's design calls the engine only for engine-only analytics and for shadow comparisons. Scan indicators stay in TypeScript, because they are about 160 times cheaper in-process (benchmarks §"What the numbers mean").

| Source | Estimate per month |
|---|---|
| Market scans: chart patterns for the top 10 equity candidates. Assumes a scan every 5 minutes in market hours: 75 a day × 21 trading days. | about 16,000 requests |
| Readiness dashboard probes (2 requests per page view) | under 2,000 |
| Shadow comparisons while `QUANT_ENGINE_MODE=shadow` (option pricing, indicators at call sites moved onto the router) | assume up to 100,000 |
| **Planning figure** | **about 120,000 requests, about 50 ms CPU each: about 6,000 vCPU-seconds** |

These are assumptions, not measurements. Real usage should be read from the platform's metrics after a shadow period.

## 3. Options

The app runs on Vercel in **sin1 (Singapore)**, so the engine should run in or near Singapore. A Mumbai region is the alternative.

### A. Google Cloud Run, request-based billing, scale to zero (recommended to start)

**Tier 1 prices** (Tier 2 regions are 1.4 times these):

| Resource | Price |
|---|---|
| CPU | $0.000024 per vCPU-second |
| Memory | $0.0000025 per GiB-second |
| Requests | $0.40 per million |

**Free tier, per month:** 180,000 vCPU-seconds, 360,000 GiB-seconds and 2 million requests. It is applied as a Tier-1 spending discount.

**At the planning figure** (1 vCPU, 0.5 GiB):

| Usage | Planning figure | Free tier |
|---|---|---|
| CPU | about 6,000 vCPU-seconds | 180,000 |
| Memory | about 3,000 GiB-seconds | 360,000 |
| Requests | about 0.12 million | 2 million |

Even at 10 times the planning figure, usage stays inside the free tier. **Expected cost: $0 a month.** Outbound data is billed separately, but the responses are small.

**Trade-off: cold starts.** After an idle period the first request waits for a container start plus about 0.6 s.
- The router's timeout and TypeScript fallback absorb this.
- The readiness dashboard marks the engine degraded when a round trip exceeds 1.5 s.

**Needs:**
- A Google Cloud project with a billing account, which means a card.
- A budget alert.
- Before choosing, confirm whether the Singapore (`asia-southeast1`) or Mumbai (`asia-south1`) region is billed as Tier 1 or Tier 2.

### B. Cloud Run, instance-based with one instance always on

**Prices:** $0.000018 per vCPU-second and $0.000002 per GiB-second.

**Free tier, per month:** 240,000 vCPU-seconds and 450,000 GiB-seconds.

**One always-on instance (1 vCPU, 0.5 GiB) for a 30-day month:**

| Resource | Usage | Free tier | Cost |
|---|---|---|---|
| CPU | about 2.59 million vCPU-seconds | 240,000 | about $42 |
| Memory | about 1.30 million GiB-seconds | 450,000 | about $1.70 |
| **Total** | | | **about $44 a month** |

No cold starts. Not justified at the planning load.

### C. Fly.io, small always-on machine

| Machine (Ashburn prices) | Per month |
|---|---|
| shared-cpu-1x, 256 MB | $2.19 |
| shared-cpu-2x, 512 MB | $4.39 |
| Extra memory | $6 per GB |

- **Singapore** costs 1.269 times as much: shared-cpu-1x is $2.78. That makes shared-cpu-2x with 512 MB **about $5.57 a month** (an estimate: the multiplier applied to the listed price).
- The free allowance is $5 of usage a month once a card is added. It may cover most of one small machine, but don't plan on it.
- Egress to India costs $0.12 per GB.
- No cold starts when the machine is kept running.

### D. Render

- **Free tier:** 0.1 CPU and 512 MB. The service sleeps after 15 minutes idle and takes about a minute to wake. That is acceptable only for a trial, not for the agents.
- **Starter:** 0.5 CPU and 512 MB for **$7 a month**.
- **Standard:** 1 CPU and 2 GB for $25 a month.

## 4. Recommendation

1. **Start with option A:** Cloud Run, request-based, minimum instances 0, region `asia-southeast1` (Singapore, next to sin1).
   - Deploy the existing container image, with `QUANT_ENGINE_TOKEN` in Secret Manager.
   - In Vercel, set `QUANT_ENGINE_URL`, `QUANT_ENGINE_TOKEN` and `QUANT_ENGINE_MODE=shadow`.
   - Set a budget alert at a small amount, for example $5.
   - Expected cost at the planning load: $0.
2. **Run shadow mode for at least two weeks.**
   - Read the logged disagreements, latency and cold-start rate.
   - Use the readiness dashboard's "Analytics engines" group to check the engine.
3. **Switch to option C (about $5–6 a month)** only if cold starts prove to be a problem. Use option B only if the load grows well beyond the estimate.
4. Do not use `primary` mode until the shadow period shows no disagreements.

**Owner actions needed** (none taken):
- Choose the option.
- Create the account or project and add billing.
- Deploy, and set the variables.

## Sources (checked 2026-12-02)
- Cloud Run pricing: https://cloud.google.com/run/pricing. Request-based and instance-based prices, free tier, and Tier 2 multipliers (1.4 times request-based, 1.2 times instance-based). The multipliers were confirmed against third-party summaries dated November 2026.
- Fly.io pricing: https://fly.io/pricing. Machine prices, extra memory, regional multiplier, free allowance, egress.
- Render pricing: https://render.com/pricing and https://render.com/docs/free. Instance prices; free-tier spin-down and spin-up.
