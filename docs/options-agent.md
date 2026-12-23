# Options Agent (admin only)

A private option-buying assistant at **`/agent`**. Only emails listed in `ADMIN_EMAILS` see it. Everyone else gets "not found", and the agent's APIs return 404 to them.

What it does:

- **Analyse.** Reads the live option chain from your connected broker (ICICI Breeze or Dhan, the same connection as the Options page). It scores OI, change in OI, PCR, max pain, IV and Greeks, plus spot trend (EMA/RSI/VWAP), and builds a buy plan with entry zone, stop loss, two targets, a spot invalidation level and a time exit. Claude then reviews the plan (TAKE / WAIT / AVOID).
- **Trade math.** For each pick it shows a payoff chart (P&L now, at your exit time and at expiry) and two breakevens (at expiry, and at your exit time after decay). It also shows max loss per lot, the four Greeks explained for that trade, where the profit comes from (delta, gamma, theta, vega), and scenario and IV tables.
- **Monitor.** Log "I bought" (on the page or from Telegram). Every minute in market hours it checks the position:
  - stop loss, spot invalidation and targets (Target 1 → book half and move the stop to cost)
  - a trailing stop
  - the intraday square-off at 15:10, or the positional pre-expiry exit
  - stagnation (time decay), IV crush, OI walls unwinding, PCR shifts and trend flips
  - it asks Claude when a warning or exit fires (at most once every 10 minutes per position)
- **Two lists.** Index options (NIFTY, BANKNIFTY, …) and every F&O stock grouped by sector (the NSE industry from the NIFTY 500 file). Click any symbol to analyse it, or quick-scan a whole sector (rules only, no Claude cost) and open the strongest results.
- **Auto-scan.** Every 15 minutes (09:30–15:00 IST) it scans your selection: any mix of indices, whole sectors and single stocks (up to 120 symbols). Large selections are processed 6 symbols per minute, so a 40-stock sector takes about 7 minutes. Claude reviews only signals, strongest first, up to "Max Claude reviews per scan" (default 5). An unchanged signal isn't resent within an hour, and no new intraday entries are suggested after 14:30.
- **Start / Stop / Pause until a date.** Stopped or paused means no scans and no Claude cost. A pause runs through the chosen date and resumes automatically the next day. Open positions are always monitored.
- **Conviction and alerts.** Each signal gets a conviction score (0–100): the rule-engine strength blended with Claude's confidence. Telegram sends new intraday and/or positional trade ideas only at or above your threshold (default 85). Conviction is **not** a win probability: an option buy rarely has better than ~50% model odds because of time decay, so at 90+ expect very few alerts. For open positions you choose exits (on by default), warnings and confirmations separately.
- **Telegram.** Alerts, plus commands:
  - Trades: `/bought NIFTY 25900 CE @70 qty 75`, `/positions`, `/exit 3 82.5`, `/sl 3 65`, `/target 3 95 120`, `/ask 3`, `/undo`
  - Analysis and scans: `/analyse NIFTY [pos]`, `/scan`, `/scan NIFTY RELIANCE`, `/scan sector Automobile`
  - Scan control: `/scan on` / `/scan off`, `/pause 10dec`, `/resume`
  - Selection and alerts: `/sectors`, `/watch` (or `/watch NIFTY,TCS`, `/watch +sector Automobile`, `/watch -sector Automobile`), `/alerts 85`, `/every 30`
  - Other: `/status`, `/help`

It never places orders.


## Research tiers and Agent health (XI.01)

Every analysed instrument is shown after a scan, in one of four tiers, with its reason and what is still missing:

- **Qualified**: conviction 80+ with a priced contract or defined-risk strategy.
- **Awaiting confirmation**: a rule signal below 80, or a Claude WAIT.
- **Developing**: |bias| 15–21.
- **Rejected**: data or broker error, no edge, no liquid contract, past the cutoff, or a Claude AVOID.

The thresholds are separate and none was lowered: research is always visible, qualification is conviction 80, and
Telegram uses your own alert threshold. A rules-only signal needs |bias| ≥ 71 to reach 80, so most scans have research
but no qualified idea. The **Agent health** tab shows the scheduler heartbeat, last and next scan, instruments
selected, analysed and rejected (with reasons), broker connectivity, the AI model, market-data freshness, position
monitoring, and any action you need to take. See `docs/project/XI_01_PLATFORM_AUDIT.md`.

## Conviction 80+ ideas after each scan

After every scan the **Last scan** card, and a separate Telegram message, list the ideas that reached conviction 80:

- **Calls to buy (bullish)** and **Puts to buy (bearish)**: the contract the agent picked for each underlying with a clear bias, with premium, stop loss, targets, underlying stop, breakeven, maximum loss and model odds.
- **Bullish and bearish strategies**: defined-risk, multi-leg, single-expiry structures, such as bull call or bear put debit spreads, bull put or bear call credit spreads, butterflies and ratio backspreads with limited loss. They are ranked by the app's strategy engine (`lib/intelligence/strategy`) on the side the underlying favours, with only the best variant of each structure. Each shows its legs, net debit or credit, maximum profit and loss, breakevens, reward:risk and estimated costs.
- **Greeks in rupees**, for every idea, per lot:
  - **delta**: profit or loss for a 1% rise or fall in the underlying;
  - **gamma**: the extra profit or loss on a 1% move, and how much delta shifts;
  - **theta**: rupees per day and over the holding period;
  - **vega**: rupees per 1-point change in implied volatility.
  - Four situations are also shown: +1% today, −1% today, flat for the holding period, and IV −2 points. These come from today's Greeks: a guide, not an exact repricing.
- **Claude's analysis.** The single-option pick uses Claude's existing review. For strategies, Claude reviews those at 80 or above within the scan's Claude budget, with repeat reviews cached. It returns TAKE, WAIT or AVOID with a confidence; the analysis; one sentence per Greek on its rupee effect; risks; and an exit plan.
  - A TAKE averages the rule conviction with Claude's confidence.
  - WAIT or AVOID removes the strategy from the list.

**How conviction is calculated**

- A strategy's conviction is 60% the underlying's directional conviction and 40% the strategy's rank score (view fit, reward:risk, liquidity, breakeven reach, volatility fit).
- The contract's conviction is unchanged.
- In both cases it is the strength of the setup, **not** a probability of profit.

**Limits**

- Naked (undefined-risk) selling is never suggested.
- Required margin for short legs is not shown, and stock options are physically settled.
- Like every agent output, this is admin-only and needs the `ACTIONABLE_RECOMMENDATIONS` flag.

## One-time setup

### 1. Environment variables (Vercel → Project → Settings → Environment Variables)

| Variable | Value |
|---|---|
| `ADMIN_EMAILS` | Your login email (already used for the admin pages) |
| `ANTHROPIC_API_KEY` | Already set if AI Intelligence works |
| `CRON_SECRET` | Any long random string (e.g. from a password generator) |
| `TELEGRAM_BOT_TOKEN` | From Telegram: message **@BotFather**, send `/newbot` |
| `TELEGRAM_WEBHOOK_SECRET` | Another long random string (letters, digits, `_` and `-` only) |
| `TELEGRAM_CHAT_ID` | Fill in at step 3 |
| `AGENT_OWNER_EMAIL` | Optional; defaults to the first `ADMIN_EMAILS` entry |

Redeploy after changing variables. The database tables (`agent_positions`, `agent_alerts`, `agent_settings`) are created automatically on first use.

### 2. Broker

Connect **ICICI Direct** (or Dhan) on the **Brokers** page. It's the same connection the Options page uses, so no separate app or key is needed. The broker session expires daily, so log in once each trading morning. The agent says "No live option prices" when the session has expired.

### 3. Telegram

1. Open **/agent → Alerts & setup** and click **Connect Telegram commands (webhook)**.
2. Send `/start` to your bot. While `TELEGRAM_CHAT_ID` is empty, the bot replies with your chat ID.
3. Add `TELEGRAM_CHAT_ID=<that number>` in Vercel and redeploy.
4. Click **Send test message**. From now on the bot answers **only** that chat.

### 4. Scheduler (cron-job.org, free)

The Vercel Hobby plan only runs crons once a day, so an external scheduler calls the agent every minute:

1. Create a free account at **cron-job.org** → **Create cronjob**.
2. **URL:** `https://<your-site>/api/cron/agent`
3. **Schedule:** custom, every minute, **Monday–Friday**, hours **9–15**, time zone **Asia/Kolkata**. The agent ignores calls outside 09:15–15:32 IST anyway.
4. **Advanced → Headers:** add `Authorization` = `Bearer <your CRON_SECRET>`.
5. Save, then **Test run**: the response should be `{"ok":true,"note":"started"}` (or `"market closed (…)"` outside market hours; weekends come from the NSE trading calendar). Every authorised call records a heartbeat, so within a minute "Scheduler: x min ago" on `/agent` turns green and **Agent health** shows it, even outside market hours.

The endpoint answers immediately and does the work in the background (up to 5 minutes), so cron-job.org's 30-second timeout never cuts a run short. The same job also drives the [Equity Agent](equity-agent.md). It refuses calls without the secret, and each agent holds a lock so overlapping calls never double-send alerts.

## Costs

Vercel (Hobby), cron-job.org, Telegram and Breeze cost nothing extra. Claude is pay-per-use: about ₹3–5 per review on `claude-opus-5-5`.
- Scans ask Claude only when the rules find a signal, at most "Max Claude reviews per scan" times (default 5, so at most about ₹20 a scan), and reuse a review while the setup is unchanged.
- Stop or pause scans on days you're not trading: no scans means no Claude cost.
- Position alerts ask Claude at most once per scheduler run.
- Set `AGENT_MODEL=claude-sonnet-5-5` to roughly halve the cost.

## How it's built

| Path | What |
|---|---|
| `lib/agent/engine.ts` | Chain metrics, technicals, bias score, contract choice, plan (pure, tested) |
| `lib/agent/payoff.ts` | Trade math: breakevens, curves, scenarios, Greeks explanations (pure, tested) |
| `lib/agent/rules.ts` | Exit / trail / warning rules for open positions (pure, tested) |
| `lib/agent/commands.ts` | Telegram `/bought` parser (pure, tested) |
| `lib/agent/service.ts` | Live data (`getOptionChain`, `getBars`), analysis, monitoring, scan, alerts, scheduler |
| `lib/agent/llm.ts` | Claude review: structured JSON, server-side refusal fallback |
| `lib/agent/bot.ts` | Telegram commands and webhook registration |
| `lib/agent/store.ts` | Positions, alerts, settings (`agent_*` tables in `lib/schema.ts`) |
| `app/(terminal)/agent`, `components/agent/*` | The admin page |
| `app/api/agent/*`, `app/api/cron/agent` | APIs (admin-only), Telegram webhook, scheduler |

Tests: `tests/agent.test.ts` (`npm test`).

## Contract analyser: any call or put, bought or sold

On **Analyse**, the option chain lists every strike with two extra columns per side:

| Column | Meaning |
|---|---|
| **Win% B/S** | Model chance of profit at expiry for a buyer / seller at the last price (lognormal at the contract's IV). It is a guide, not a track record. |
| **Conv B/S** | Rule-engine conviction (0–100) for buying / selling that contract, from the bias score (`lib/agent/contract.ts` `verdictFor`). |

**Opening a contract:** click any premium (LTP) to pick the contract, then **Buy → analysis** or **Sell → analysis**. That opens `/agent/contract?symbol=…&expiry=…&strike=…&right=CE|PE&side=BUY|SELL&style=…`.

### What the page shows

**Recommendation (rule engine)**
- A verdict: FAVOURABLE, NEUTRAL or UNFAVOURABLE.
- The conviction score and the model chance of profit.
- The reasons, the bias breakdown and the risks. For a sale, the risks include unlimited loss on a sold call and that margin is needed.

**Entry, stop loss and targets**
- **Buy:** the same method as the engine's own plan. For the engine's pick the levels are identical (tested).
- **Sell:** you receive the premium; the targets are 50% and 75% of it kept; the stop is the premium after an adverse ATR- or OI-wall-sized move, clamped between 1.3× and 2× the premium received.
- Both sides show the underlying level at which to exit.

**Greeks in rupees** (per lot), signed for the side. A seller earns theta and is short gamma and vega.

**P&L chart, scenarios and IV table**, from the seller's or buyer's side. A sold call's maximum loss shows as *Unlimited*; a sold put's is strike minus premium.

**Ask Claude for a review** (on request; one Claude call)
- Claude gives TAKE, WAIT or AVOID with a confidence, optional adjusted levels, how the Greeks help or hurt, risks, an invalidation and a better alternative.
- The server recomputes everything before asking, so no numbers come from the browser.
- Levels that are out of order for the side (for a sale: target 2 ≤ target 1 < entry < stop) downgrade a TAKE to WAIT.

The page is admin-only and follows the `ACTIONABLE_RECOMMENDATIONS` flag, like the rest of the agent. It never places orders. Margin for a sale is set by the exchange and your broker, and is not computed here.
