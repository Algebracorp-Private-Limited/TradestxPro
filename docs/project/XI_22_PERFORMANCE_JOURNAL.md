# XI.22: Agent performance and research journal

Owner-only page `/agent/xintelligence/journal` with API `GET/POST /api/agent/xintelligence/journal`. No new table: the owner's proposal reviews are stored in `agent_settings.settings.xiJournal`.

## Categories, never combined

`metrics()` refuses to mix categories or units, so a total cannot quietly add one kind of result to another.

| Category | Source |
|---|---|
| Historical backtesting | XStrategy, on demand. Backtests are not stored with live results. |
| Forward testing | Each archived recommendation replayed on sessions after its research date. See the rules below. |
| Paper trading | `paper_fills` realised P&L, in rupees. |
| Owner-recorded | Closed archive recommendations with `execution = owner_recorded`. These are not broker-verified. |
| Verified execution | `execution = verified`. Empty until XAlgo broker reconciliation (XI.23). |

**Forward-test rules:**
- Entry on the first later session that reaches the entry price, within 5 sessions.
- If one session reaches both the stop and the target, the stop counts.
- A gap through the stop exits at the open.
- Otherwise the trade closes at the horizon (swing 10, positional 20, 3m 63, 12m 252 sessions).
- Assumed costs 0.03% and slippage 0.02% per side.

## Tracked

- **Funnel:** instruments screened, qualified, watchlist, triggered, never triggered, invalidated, open and closed.
- **Per category:** trades, win rate, expectancy, realised P&L, profit factor, maximum drawdown, average holding period, MAE, MFE, costs, slippage, directional accuracy and net profitability.
- **Forward tests broken down** by strategy, asset class and market regime. The regime is classified on bars before the research date only.
- **Open forward tests and their unrealised P&L,** plus every recommendation that could not be replayed, with the reason.
- **A journal of why each idea worked or failed:** the exit and the last recorded reason.

## Adaptive improvement

`proposals()` flags:
- strategies with negative forward expectancy;
- regimes in which ideas lost;
- costs above 30% of gross profit;
- stops hit on the first session;
- options ideas where the direction was right but the contract lost.

Below **30 closed outcomes** in a group, nothing is proposed. Every proposal lists the gates before any change: a versioned rule change, a historical test on other data, independent validation and owner approval. The owner can mark a proposal under evaluation, accepted for testing or rejected, and each review is audited. **A review never changes a live rule.**

## Limits

- Option contracts keep only their latest session, so options recommendations cannot be replayed. Their direction is scored on the underlying.
- Unrealised P&L of owner-recorded positions is not shown here; it is on the agent pages.
- Outcomes are research results, not validated performance, and they are private.
