# Equity Agent (private)

An admin-only stock agent on **Equity AI → My Equity Agent (private)**. Other users see the Equity AI page unchanged.
It looks for stocks to **buy and hold about 3 months**. A **12-month** hold is used only when conviction is **90 or more**.
It never places orders.

## What it does

| Tab | What you get |
|---|---|
| **Analyse a stock** | Search any NSE stock, or browse an index or a NIFTY 500 sector. The analysis shows:<br>• a verdict (rules + Claude) and a conviction score<br>• a 12-month chart with the 50/200-day averages, buy zone, stop-loss, targets and 52-week high<br>• the plan: buy zone, stop, T1, T2, share count from your sizing, investment and maximum loss<br>• odds from volatility and a P&L table for price moves<br>• each metric explained, with that stock's own numbers<br>• how to use the plan, including taxes and charges<br>• Claude's read of the latest results and news, with source links |
| **My stocks** | Log what you bought (or "I bought this" from an analysis). Every 15 minutes in market hours the agent re-checks each holding. It alerts on:<br>• stop-loss hit<br>• T1 hit: book part and move the stop to the buy price<br>• raise the stop: after +1R to break-even, after +2R under the 50-DMA or 2.5 ATR below the high<br>• T2 hit<br>• a close below the 200-DMA or under the 50-DMA<br>• lagging the NIFTY by 10+ points<br>• no progress after 30 days<br>• the holding period ending (warning 10 trading days before) |
| **Scan & alerts** | A daily scan of chosen indices, sectors and stocks, with Start, Stop, Pause until a date, and a run time. Also position sizing and Telegram toggles. |
| **Stock basics** | A primer on everything the agent looks at: trend, relative strength, fundamentals, the plan, scores, taxes, charges and risks. |

## How a recommendation is made

1. **Price analysis** from NSE daily bars (plus your broker's live price when connected). It scores the stock 0–100:
   - trend: 25
   - momentum and relative strength vs NIFTY: 25
   - nearness to the 52-week high: 15
   - volume accumulation: 10
   - risk (volatility, drawdown, over-extension): 25
2. **BUY** needs all of these:
   - a score of 65 or more
   - price above the 200-DMA
   - beating the NIFTY over 6 months
   - at least ₹2 Cr traded a day

   Otherwise the stock is WATCH or AVOID.
3. **Plan.** The stop goes under recent support, 6–12% below entry. T1 = 2R and T2 = 3.5R (5R for 12 months). Shares = capital × risk % ÷ (entry − stop), capped at the maximum % per stock.
4. **Claude** (`lib/agent/equity/research.ts`) works in two steps:
   - It web-searches the latest quarterly results, balance sheet, valuation, shareholding, news and risks. The brief and its sources are cached for 24 hours per stock.
   - It reads that brief with the price analysis and gives BUY, WAIT or AVOID with a confidence level and its own levels.

   The code enforces the house rules: 12 months only at confidence ≥ 90, and inconsistent levels are downgraded to WAIT.
5. **Conviction** = ½ technical score + ½ Claude's confidence when it says BUY. This is a strength-and-agreement score, **not a win probability**. A 12-month hold also requires conviction ≥ 90.

## Daily scan

The scan runs once a day at your chosen time (default 09:45 IST, weekdays), driven by the same cron-job.org job as the Options Agent (`/api/cron/agent`). No new job is needed.

1. Your selection is narrowed to stocks above a rising long-term trend with enough liquidity, using the screener snapshot.
2. Those stocks get the full scoring.
3. Claude reviews the top BUY setups. "Max a day" sets how many (default 3; each takes about 1–2 minutes).
4. Telegram gets:
   - ideas at or above your minimum conviction (each stock at most once a week)
   - a summary of the scan

"Scan now" on the page runs the price pass at once. Claude's reviews then continue in the background.

## Telegram

The Equity Agent uses the same bot and chat as the Options Agent, so alerts arrive in the same chat. After deploying this update, press **Connect Telegram commands (webhook)** once on `/agent` → Alerts & setup to add the new commands to the bot menu.

```
/stock RELIANCE                         full analysis (add "fresh" to redo the research)
/stockbuy RELIANCE @1450 qty 10         log a buy (optional: sl 1340  t1 1650  t2 1800  12m)
/stocks                                 holdings with P&L and advice
/stocksell 4 1520                       log the sale of #4 (price optional = last price)
/stocksl 4 1400                         change the stop-loss of #4
/stockscan  |  /stockscan TCS INFY      scan now
/stockscan on  |  /stockscan off        start / stop the daily scan
/stockpause 10dec  |  /stockresume      pause the daily scan until a date
```

## Costs

- The price analysis is free.
- A Claude analysis with web search costs roughly ₹10–25 per stock on `claude-opus-5-5`. Research is cached for 24 hours, so repeating the same stock that day costs only the verdict step.
- The daily scan costs at most "max a day" × that.
- Turn Claude off on the Analyse tab, or in the scan settings, for price-only results.

## Files

| Path | Role |
|---|---|
| `lib/agent/equity/engine.ts` | Metrics, score, plan, sizing, odds (pure, tested) |
| `lib/agent/equity/explain.ts` | Plain-language explanations of every metric and the plan (pure, tested) |
| `lib/agent/equity/rules.ts` | Holding monitor rules (pure, tested) |
| `lib/agent/equity/research.ts` | Claude web research + structured verdict |
| `lib/agent/equity/service.ts` | Analysis, holdings, monitor, daily scan, settings, scheduler |
| `lib/agent/equity/bot.ts`, `parse.ts` | Telegram commands |
| `app/api/agent/equity/*` | Admin-only APIs (everyone else gets 404) |
| `components/agent/equity-*.tsx` | The page |
| `tests/equity-agent.test.ts` | Unit tests |

Data tables: `agent_stock_positions` and `agent_stock_research`. Settings are stored under `equity` / `equityState` in `agent_settings`.

For your own decisions only; not investment advice.
