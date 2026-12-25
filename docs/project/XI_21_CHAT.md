# XI.21: XIntelligence chat

Owner-only page `/agent/xintelligence/chat` with API `POST /api/agent/xintelligence/chat`.

## Design

1. **Grounded answers only.** A pure parser (`lib/intelligence/xi/chat-intents.ts`) maps the question to one intent. The server (`chat-server.ts`) answers it from:
   - the recommendation archive (XI.20);
   - the XI.18 monitor;
   - market intelligence (XI.05);
   - multi-timeframe technical intelligence (XI.06);
   - options intelligence (XI.10, Greeks per lot in rupees);
   - XStrategy (XI.16);
   - XRisk (XI.17).

   Every answer names its sources. The chat never generates a recommendation, so it cannot contradict the agents. No language model writes the answers, so nothing can be invented.
2. **Same gates.**
   - Owner check through `adminHandler` and `isAdmin`.
   - With `ACTIONABLE_RECOMMENDATIONS` off, entry, stop and targets show as "restricted", and the restricted notice is added.
3. **No execution route.** Order requests ("buy… now", "place an order", "enable live trading", "start XAlgo") are refused before any data is read. Each refusal is written to `audit_logs`. The chat imports nothing from brokers, the credential vault or any order path.

## Covered conversations

- Today's or yesterday's opportunities, filtered by asset class, direction and "awaiting confirmation".
- Why a contract was selected.
- Why a recommendation changed, what caused a reversal, why an exit was suggested.
- Original recommendation against the final outcome. Untriggered ideas are never counted as trades.
- Greeks in rupees.
- Open an instrument in XChart.
- Indicators by evidence group.
- Compare or backtest strategies.
- Portfolio risk.
- Market conditions.
- Monitor status.

## Limits

- The chat answers one question at a time; follow-ups must name the instrument or recommendation ID.
- A connector for Slack, Teams or Telegram is not added. The Telegram bot keeps its own command set. `chat()` is the single function such an adapter would call, with the same gates.
