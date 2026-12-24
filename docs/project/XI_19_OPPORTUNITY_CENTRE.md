# XI.19: XIntelligence — Opportunity Centre, and the XI.20 archive audit

The Centre is owner-only, at `/agent/xintelligence/centre`. It is independent of XChart and imports no chart code.

## Sources (read only; nothing is generated here)

- **Recommendations:** the immutable archive (XI.20, migration 017), last 60 days.
  - The **original action is shown exactly as recorded.**
  - The current action comes from later archive events, or from the XI.18 monitor's decision for the linked position while the recommendation is open.
- **Live monitoring:** XI.18 monitor state.
- **Watchlist:** `ai_watch_items`.
- **Performance:** archive `performance()`. Untriggered ideas are never counted as trades. Outcomes are recorded, not validated, and private.
- **Header:**
  - research date (IST);
  - market status (NSE calendar);
  - scanner status (last agent scan, monitor heartbeat);
  - last refresh;
  - AI provider status;
  - broker connectivity;
  - data freshness (latest EOD candle);
  - research mode (feature flags; live execution off).

## Layout (as specified)

- **18 navigation sections:** Overview, Today's Recommendations, Live Monitoring, Equity, Futures, Options, Commodity, Forex and Crypto Opportunities, Follow-up Recommendations, Upcoming Opportunities, Watchlist, Active Positions, Closed Positions, Recommendation Archive, Agent Performance, Agent Health and Settings. The asset sections link to that agent's live research.
- **10 summary cards:** new, bullish, bearish, under monitoring, awaiting confirmation, hold, add, partial exit, exit, invalidated.
- **Asset tabs:** All, Equity, Futures, Options, Commodity, Forex, Crypto.
- **Horizon filters:** Investment, Swing, Positional, Intraday, Scalping, Strategy.
- **The 19 table columns of the spec.** Current price is shown only when a source provides it; the archive stores no live price.
- **Row actions:** Open Full Research, Open in XChart, Technical Reasoning, Quantitative Analysis (XRisk), History (archive), Greeks / Payoff (options), Add to Watchlist, Track Position and Paper Trading. Every link goes to an existing page, and a test checks this.
- **Settings:** **SHOW AGENT RECOMMENDATIONS ON XCHART**, default **OFF**. It sets the XI.03 `recommendations` overlay for the XChart workspace. It is display only: monitoring and research never stop.
- **Colours:** white page; green bullish/profit; red bearish/loss; amber warnings; blue data and monitoring; purple AI, strategy and conviction; teal exchange and volume.

## XI.20 audit

Already merged in PR 142: append-only, unique IDs, versions, every stored field, organisation by research date, cross-day links, preserved cancelled/failed/expired/untriggered ideas, no retroactive change, corrections as new events, daily summary, chart replay, failed-scan and no-opportunity days, filters (calendar, range, asset, instrument, strategy, horizon, original, final, outcome, mode) and the expandable chronology.

**Gap filled here:** the archive page now shows the XI.18 monitoring days (monitored items, alerts, failed monitor runs).

**Remaining (needs owner approval):** a migration 018 adding the new monitor actions (REVERSAL WARNING, REDUCE, HEDGE …) as archive event kinds. Today they live in monitor state and notifications.
