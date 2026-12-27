# Deploying the quant engine to Cloud Run

> **AWS alternative:** to host the engine on one AWS Lightsail server in Mumbai instead, follow `docs/operations/QUANT_ENGINE_LIGHTSAIL.md`. Steps 3–4 here (connect the app, shadow period) apply to both.

This follows the owner's choice of option A in `INFRASTRUCTURE_COST_MODEL.md`: Cloud Run, request-based billing, scaling to zero, in **asia-southeast1 (Singapore)**, next to Vercel's sin1.

**How it works**
- **The engine:** runs on Cloud Run as service `quant-engine`, from images in Artifact Registry.
- **The service token:** generated inside Google Cloud and stored in Secret Manager. It is never in the repository, in GitHub, or in a chat.
- **Deploys:** run from GitHub Actions without keys, using Workload Identity Federation. Only this repository's `main` branch can obtain a Google token, and only for the deployer service account.
- **The running service:** uses a separate runtime service account that can read only the token secret.

## Step 1: one-time Google Cloud setup (owner, about 5 minutes)

1. Create a Google Cloud project, or choose an existing one, at https://console.cloud.google.com/projectcreate.
2. Make sure a billing account is linked: Console → Billing. Within the expected usage this costs $0 a month, but Cloud Run requires billing to be enabled.
3. Open Cloud Shell, the terminal icon at the top right of the console. It is already signed in as you.
4. Download and run the setup script:
   ```bash
   curl -fsSLO https://raw.githubusercontent.com/Algebracorp-Private-Limited/TradestxPro/main/scripts/quant/gcp-setup.sh
   ```
   If the repository is private, upload `scripts/quant/gcp-setup.sh` through Cloud Shell's ⋮ → Upload instead.
   ```bash
   bash gcp-setup.sh YOUR_PROJECT_ID YOUR_BILLING_ACCOUNT_ID
   ```
   - The billing account id looks like `0X0X0X-0X0X0X-0X0X0X` (Console → Billing).
   - Giving it also creates a **budget alert of about US$5 a month**, in the billing account's currency (5 USD or 450 INR; any other currency: add `BUDGET_AMOUNT=<amount>` before `bash`). If that step fails, the rest of the setup still completes.
   - The script can safely be run again.
5. Add the three values the script prints as GitHub **repository variables** (not secrets), at GitHub → repository → Settings → Secrets and variables → Actions → **Variables**:

   | Variable | Value |
   |---|---|
   | `GCP_PROJECT_ID` | your project id |
   | `GCP_WIF_PROVIDER` | `projects/<number>/locations/global/workloadIdentityPools/github/providers/tradestxpro` |
   | `GCP_DEPLOY_SERVICE_ACCOUNT` | `quant-engine-deployer@<project>.iam.gserviceaccount.com` |

## Step 2: deploy

GitHub → Actions → **Quant engine deploy** → Run workflow (branch `main`).

The workflow:
1. Builds the image.
2. Pushes it to Artifact Registry.
3. Deploys it with these settings: 1 vCPU, 512 MiB, 0 to 2 instances, concurrency 40, timeout 60 s.
4. Runs a smoke test:
   - `/v1/health` must return 200;
   - `/v1/readiness` without the token must return 401.

The run summary shows the service URL.

## Step 3: connect the app (owner, in Vercel)

1. In Cloud Shell, display the token once and copy it:
   ```bash
   gcloud secrets versions access latest --secret quant-engine-token
   ```
   Don't paste it anywhere else.
2. In Vercel → Project → Settings → Environment Variables, for **Production**, add:

   | Variable | Value |
   |---|---|
   | `QUANT_ENGINE_URL` | the service URL from step 2 (`https://quant-engine-….a.run.app`) |
   | `QUANT_ENGINE_TOKEN` | the token, marked **Sensitive** |
   | `QUANT_ENGINE_MODE` | `shadow` |
3. Redeploy production so the variables take effect.
4. Open `/admin/readiness`. The **Analytics engines** group should show:
   - **"Python quant engine"** operational, with the round-trip time, the Cloud Run revision, the commit and the library versions;
   - **"Quant engine refuses unauthenticated requests"** operational.
5. On the same page, press **Run verification** (panel *Quant engine end-to-end verification*). It calls every engine endpoint from the Vercel server and checks the refusals, the timeout, the fallback and the circuit breaker. All 22 checks should pass. Copy the result table into QUANT_ENGINE_PRODUCTION_ACCEPTANCE.md §4 (production column).

## Step 4: shadow period (at least two weeks, ten trading sessions)

1. Apply migration 008 (the shadow register), after reviewing it:
   ```bash
   npm run db:migrate -- --database-url "<production database URL>"
   npm run db:migrate -- --database-url "<production database URL>" --apply
   ```
   The first command only lists what would be applied.
2. Keep `QUANT_ENGINE_MODE=shadow`.

In `shadow` mode the app's own TypeScript answers every request. After the response, the Options Agent's chain and candle loads and some Equity Agent loads are recomputed by the engine and compared; each comparison is stored in `quant_shadow_observations`, and disagreements are also logged (`shadow_mismatch`). Engine-only analytics start working: chart-pattern evidence for the top scan candidates, second-order Greeks, futures analytics, GARCH, VaR and the volatility surface.

The readiness check **"Shadow validation"** tracks progress: days, sessions, mismatches, failures, engine latency and which market conditions are still uncovered. The rules are in QUANT_ENGINE_SHADOW_VALIDATION.md. Do not switch to `primary` until that check is operational and each calculation is approved in QUANT_ENGINE_PRODUCTION_ACCEPTANCE.md §6.

## What the engine adds to the site (once it is connected)

None of these appear while the engine is off, and the rest of each page is unchanged.

| Where | What appears |
|---|---|
| `/admin/readiness` → Analytics engines | Engine status, version and round-trip time, and the check that requests without the token are refused |
| **F&O underlying page** (`/derivatives/<symbol>`) | A **Futures analytics** panel under the futures table:<br>• contango/backwardation<br>• basis<br>• annualised cost of carry<br>• fair value and mispricing<br>• implied dividend yield<br>• roll spread and carry<br>• rollover %<br>It needs live prices from a connected broker. |
| **Market scan** (`/ai-intelligence/market-scan`) → click a top equity candidate | **Chart patterns** from the last 20 trading days, each with direction, status, date, confirmation, invalidation and target levels. The levels are hidden while `ACTIONABLE_RECOMMENDATIONS` is off. |
| **Options Agent** (`/agent`) → Conviction 80+ ideas → open a call/put card | **Advanced Greeks** per lot (vanna, charm, volga, veta, speed, zomma, colour), each with a plain-language meaning |

The engine is called with a short time limit (3–4 s), so a cold start never slows these pages. It shows "starting up" or simply leaves the extra out.

## Operations

- **Redeploy after engine changes:** run the workflow again. Each deploy is a new Cloud Run revision, and the workflow sends all traffic to it.
- **Roll back:** Console → Cloud Run → quant-engine → Revisions → Manage traffic. The next workflow run moves traffic back to the newest revision.
- **Rotate the token:**
  1. If `QUANT_ENGINE_MODE` is `primary`, first set it to `shadow` in Vercel and redeploy the app. In primary mode a 401 from the engine is an error, not a fallback, so calculations would fail during the switch. In shadow or off mode the app keeps answering from TypeScript.
  2. `openssl rand -base64 48 | tr -d '\n=' | tr '+/' '-_' | gcloud secrets versions add quant-engine-token --data-file=-`
  3. Run the deploy workflow, so the service picks up `:latest`.
  4. Update `QUANT_ENGINE_TOKEN` in Vercel and redeploy the app.

  Between steps 3 and 4, engine calls get 401 and only the shadow comparison is lost. Afterwards, restore the previous mode.
- **Turn it off:** set `QUANT_ENGINE_MODE=off` in Vercel (no engine calls). To stop all charges, delete the Cloud Run service.
- **Costs:** see `INFRASTRUCTURE_COST_MODEL.md`. The budget alert emails at 50%, 90% and 100% of $5.
- **Cold starts:** with minimum instances 0, the first request after idle waits for a container start. The router's timeout and TypeScript fallback absorb it, and the readiness check marks round trips of 1.5 s or more as degraded.
