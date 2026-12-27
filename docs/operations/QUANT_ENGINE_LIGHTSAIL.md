# Hosting the quant engine on AWS Lightsail (Mumbai)

This is the owner's AWS alternative to the Cloud Run guide (`docs/project/QUANT_ENGINE_DEPLOYMENT.md`). One small Ubuntu server in **Mumbai (ap-south-1)** runs the Python quant engine in Docker, behind Caddy, which gets and renews the HTTPS certificate on its own. The site on Vercel calls it at `https://quant.tradestxpro.com`.

**Ground rules**
- You do every step in AWS, in your DNS and in Vercel. Nobody else needs access to your AWS account. Don't share AWS keys, the root password or the engine token with anyone, chat included.
- The token is created on the server and only shown when you ask for it (step 5). It goes into Vercel and nowhere else.
- Nothing on the site depends on the engine. If the server is off, the site answers from its TypeScript engines, as it does today.

**Cost.** Lightsail has a fixed monthly price per instance size, shown on the create page. On the AWS **Free plan**, the credits pay for it. Your credits and days left are on the console home page under *Cost and usage*. When the free period ends (or the credits run out), AWS stops the account's services unless you upgrade to a paid plan: decide before then. The site keeps working without the engine.

## Step 1: secure the account (about 5 minutes, once)

1. **MFA on the root user:** top-right account menu → *Security credentials* → *Assign MFA device* (an authenticator app).
2. **Budget alert:** *Billing and Cost Management* → *Budgets* → *Create budget* → *Use a template* → *Zero spend budget* (emails you as soon as anything is charged beyond the credits). Optionally add a monthly cost budget for the amount you are willing to pay later.

## Step 2: create the server (about 5 minutes)

1. Open **Lightsail**: https://lightsail.aws.amazon.com → *Create instance*.
2. **Region:** Mumbai (ap-south-1), zone A.
3. **Platform:** Linux/Unix. **Blueprint:** *OS Only* → **Ubuntu 24.04 LTS**.
4. **SSH key:** keep the default key (used by the browser SSH button).
5. **Size:** the plan with **1 GB memory** is enough for the measured workload: two workers peaked at about 520 MiB (`docs/project/INFRASTRUCTURE_COST_MODEL.md`), and the script adds 2 GB swap. Choose **2 GB** for more headroom if the credits allow, for example if the feed recorder moves here later. Check the price shown.
6. **Name:** `txp-quant`. *Create instance*.
7. **Static IP:** *Networking* (left menu) → *Create static IP* → attach it to `txp-quant`. Note the IP. A static IP is free while attached; detach and delete it if you delete the server, or it is charged.
8. **Firewall:** open the instance → *Networking* tab → *IPv4 Firewall* → *Add rule* → **HTTPS (443)**. SSH (22) and HTTP (80) are there by default; keep HTTP, Caddy needs it to get the certificate.

## Step 3: point the domain at the server (2 minutes, then a few minutes to spread)

Where the DNS for `tradestxpro.com` is managed (if the domain uses Vercel's nameservers: Vercel → *Domains* → `tradestxpro.com` → *DNS Records*), add:

| Type | Name | Value | TTL |
|---|---|---|---|
| A | `quant` | the static IP from step 2 | default |

## Step 4: install the engine (about 10 minutes, mostly the first build)

1. Lightsail → `txp-quant` → **Connect using SSH** (opens a terminal in the browser).
2. Run:
   ```bash
   curl -fsSLO https://raw.githubusercontent.com/Algebracorp-Private-Limited/TradestxPro/main/scripts/quant/lightsail-setup.sh
   ```
   ```bash
   sudo bash lightsail-setup.sh quant.tradestxpro.com
   ```
3. The script ends with **"engine healthy inside the server"** and, once DNS has spread, **"HTTPS works"**. If it says the domain isn't reachable yet, wait a few minutes and run the second command again. It is safe to repeat.
4. Check from your own computer or phone: https://quant.tradestxpro.com/v1/health should show `{"status":"ok"}`. Every other address needs the token and answers 401 without it.

What the script sets up (`scripts/quant/lightsail-setup.sh`):
- 2 GB swap, automatic Ubuntu security updates, and a host firewall that allows only SSH, HTTP and HTTPS.
- The public repository in `/opt/tradestxpro`, at the latest `main`.
- The token in `/etc/txp-quant/engine.env`, readable only by root, created once.
- Two containers that restart on their own after a reboot:
  - **engine**: built from `services/quant-engine/Dockerfile`, with no port open to the internet;
  - **caddy**: HTTPS on 443, forwarding to the engine.

The same setup was tested end to end before this guide was published: built from the repository Dockerfile, served over HTTPS through Caddy. All 25 checks of `scripts/quant/verify-engine.ts` passed. Unauthenticated requests were refused, the engine port wasn't reachable, and running it again kept the token.

## Step 5: connect the site (in Vercel)

1. In the SSH window, show the token once:
   ```bash
   sudo cat /etc/txp-quant/engine.env
   ```
   Copy only the part after `QUANT_ENGINE_TOKEN=`. Don't paste it anywhere except Vercel.
2. Vercel → Project → *Settings* → *Environment Variables*, for **Production**:

   | Variable | Value |
   |---|---|
   | `QUANT_ENGINE_URL` | `https://quant.tradestxpro.com` |
   | `QUANT_ENGINE_TOKEN` | the token, marked **Sensitive** |
   | `QUANT_ENGINE_MODE` | `shadow` |
3. Redeploy production so the variables take effect.
4. Open `/admin/readiness` → *Analytics engines*. "Python quant engine" and "Quant engine refuses unauthenticated requests" should be operational. Press **Run verification**: every check should pass.

## Step 6: shadow period

Follow **Step 4: shadow period** of `docs/project/QUANT_ENGINE_DEPLOYMENT.md` unchanged:
- apply migration 008, the shadow register, after reviewing it;
- keep `QUANT_ENGINE_MODE=shadow` for at least two weeks and ten trading sessions.

In shadow mode the site still answers from TypeScript, and the engine's results are only compared and recorded. Engine-only analytics, such as GARCH, VaR and the volatility surface, start working. Don't switch to `primary` until the readiness check "Shadow validation" is operational.

## Operations

- **Update the engine after a change on `main`:** SSH in and run `sudo bash lightsail-setup.sh quant.tradestxpro.com` again. The token is kept.
- **Logs:** `sudo docker compose -f /opt/txp-quant/compose.yaml logs --tail 100 engine` (or `caddy`).
- **Restart:** `sudo docker compose -f /opt/txp-quant/compose.yaml restart`.
- **Rotate the token:**
  1. If the mode is `primary`, first set `QUANT_ENGINE_MODE=shadow` in Vercel and redeploy.
  2. `sudo rm /etc/txp-quant/engine.env`, then run the setup script again. A new token is created.
  3. Show it (step 5), update `QUANT_ENGINE_TOKEN` in Vercel and redeploy.
- **Turn it off:** set `QUANT_ENGINE_MODE=off` in Vercel, which stops all engine calls. To stop all charges:
  - delete the instance in Lightsail;
  - delete the static IP;
  - delete any snapshots;
  - remove the `quant` DNS record.
- **Latency:** Vercel's functions run in Singapore (sin1), so every call crosses Mumbai–Singapore. The router's 3–4 s time limit and its TypeScript fallback absorb this. The readiness check marks round trips of 1.5 s or more as degraded.
- **Later:** the same server can also run the broker feed recorder as an always-on process, instead of the 5-minute cron on MilesWeb. That is a separate change.
