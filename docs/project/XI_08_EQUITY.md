# XI.08 — Equity intelligence agent

Owner-only, research only. Page: `/agent/xintelligence/equity?symbol=`. API: `GET /api/agent/xintelligence/equity?symbol=` (`adminHandler`). Universe-wide opportunity boards stay on the XI.05 market page; this page researches one stock across every horizon.

## Reused, not rebuilt

| Part | Engine |
|---|---|
| Entry trigger, entry zone, stop, targets, trailing, time exit, sizing, costs | `equity/setup.ts` `analyzeEquity`, once per horizon on the shared bars and regime (`ctx.equitySetupFor`) |
| Directional confirmation (at least five independent groups) | XI.06 profile of the horizon |
| Long-term thesis, valuation scenarios, invalidation | XI.07 valuation and `combineWithTechnical` |
| Sector leadership | XI.04 Sector agent |
| Structure, breakouts and breakdowns, trend continuation, support and resistance, volume, demand and supply, accumulation and distribution, BOS / CHoCH | XI.06 swing-profile readings of the daily frame |
| Monitoring status | XI.20 recommendation archive |
| Verification | XI.04 `verify` (market data and statements checked separately) |

## Horizons

| Horizon | Engine horizon | Profile | Qualifies when |
|---|---|---|---|
| Long-term investment | — | investment (timing only) | the XI.07 thesis is supportive |
| Medium-term investment | short-term-investment | investment | engine plan and profile qualify long |
| Swing | swing | swing | engine plan and profile qualify long |
| Positional | positional | positional (needs a broker for 1 h) | engine plan and profile qualify long |
| Intraday | intraday | intraday (needs a broker) | engine plan and profile qualify long |
| Scalping | scalping | scalping (needs a broker) | engine plan and profile qualify long |

A plan without a qualified profile is "Watch". A profile qualifying the opposite direction makes it "Not qualified". Cash equities are researched long only (no overnight retail short selling); bearish views go to futures and options. Blocked data never qualifies. Entry, stop and targets are shown only when actionable research is enabled (`TXP_FLAG_ACTIONABLE_RECOMMENDATIONS`).

Each card shows the thesis, entry trigger and zone, stop or thesis invalidation, targets or valuation scenarios, holding period, risk per share, reward-to-risk, quantity, capital, planned loss at the stop and costs, supporting and contradicting evidence, unmet conditions, a link to the full research report and Open in XChart (overlays stay off by default).

## Limitations

- Intraday, scalping and positional profiles need a connected broker; without one they are insufficient.
- Relative strength is the stock's return minus NIFTY 50's over 1 and 3 months, from end-of-day closes.
- Monitoring status reflects archived recommendations; the page itself records nothing.
