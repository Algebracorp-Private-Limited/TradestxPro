# XI.03 Universal XChart architecture and optional XIntelligence overlays

Status as of this PR. This document reports what exists and what it depends on. It does not mark anything complete
just because a page or menu exists. The per-function evidence for the chart itself is on the owner-only page
`/admin/chart-reference` (B.93). That page records a browser audit of every indicator, pattern, drawing tool and menu.

## 1. One charting engine

There is one chart engine, `components/chart/engine.ts`, used by the full workspace `/charts` (`chart-terminal.tsx`).
No second engine exists, and this PR adds none. TradeVision and OptionVision are already layers inside the full
workspace (B.28: `useChartTradeVision`, `useChartOptionVision`, toggled from the AI Analysis and Options menus).
Their own pages (`/ai-intelligence/tradevision`, the option workspace) keep their payoff and scenario views. Those
are payoff diagrams, not price charts.

### Where XChart is reached from

| Area in the programme | Page in the app | Link to full XChart |
|---|---|---|
| Market | `/markets`, `/markets/indices`, `/markets/indices/[key]`, `/markets/movers`, `/markets/heatmap`, `/markets/watch`, `/dashboard` | Yes (index and stock rows, heatmap tiles, ticker strips, index chart) |
| Equity | `/instrument/[exchange]/[symbol]`, `/ai-intelligence/equity` | Yes |
| Futures | `/derivatives/[underlying]` | Yes (underlying chart) |
| Options | `/options`, `/options/screener` | Yes (underlying and per-contract charts) |
| Commodity | none | No page. Commodity data is not supplied by any source yet (XI.02 matrix). |
| Forex | none | No page. Currency-derivative data is not supplied by any source yet (XI.02 matrix). |
| Crypto | `/charts?symbol=DELTA:…` | The full chart works with Delta Exchange public data. There is no separate crypto page. |
| Screeners | `/screener`, `/options/screener` | Yes |
| AI Intelligence | `/ai-intelligence/*` | Equity yes. Others show payoffs or R curves, not price charts. |
| Investment AI | `/ai-intelligence/investment` | No price chart on the page. |
| Strategy AI | `/ai-intelligence/strategy` | Payoff diagrams only. |
| Portfolio workspace | `/ai-intelligence/workspace` | Payoff and risk views only. |
| Options Agent (XIntelligence) | `/agent` | **New:** "XChart →" on every research row (workspace `agent:options`). |
| Equity Agent | Equity AI agent tab | **New:** "Open in full XChart" under the stock chart (workspace `agent:equity`). |
| XAlgo | none | Stage 5, not built. |
| Chat SDK research results | none | Stage 4, not built. |

Compact charts without a link are not price charts of one instrument. They are the expiry payoff (`fo-detail`,
`strategy-builder`, `trade-math`, `tradevision`), the cumulative R curve (`monitor`) and OI by strike
(`chain-intelligence`). They have no full-XChart equivalent, so no link was added.

### Context carried into full XChart

| Item | Carried | How |
|---|---|---|
| Instrument, exchange, contract, strike, expiry | Yes | The chart symbol: `NSE:<stock>`, `NSEIDX:`/`BSEIDX:<index>`, `NFO:`/`BFO:<contract token>` (the token identifies strike and expiry). |
| Timeframe | Yes | `tf` |
| Drawings | Yes, when signed in and synced | Drawings are kept per symbol in the browser and synced to the server for signed-in users (B.16, `lib/xchart-pro/sync.ts`) where migration 010 is applied. The chart header shows "Drawings synced" or "Saved in this browser". |
| Indicator configuration | Partly | Saved charts and templates restore it. A plain link opens the user's last layout. |
| Workspace | **New** | `ws` (overlay preferences are kept per workspace). |
| Active strategy, research context, recommendation ID | Recommendation ID: yes (XI.20) | `rec=<id>` from the archive's XChart evidence link; with `replayAt` it opens replay at the recommendation time. Strategy and research context: not yet. |

## 2. Optional XIntelligence overlays

The owner sees an **XIntelligence overlays** button on the full chart. It is rendered only when the owner-only API
`/api/agent/chart-overlays` answers. That API requires admin access and the `ACTIONABLE_RECOMMENDATIONS` flag, like
every agent API. Everyone else gets a 404 and sees nothing.

- **The 15 toggles from the programme are all OFF by default.** "Clean chart" turns them all off at once.
- **Preferences are kept per user and per workspace.** They are stored in `agent_settings.settings.state.chartOverlays[ws]`
  on the agent owner's account. There is no new table and no migration.
- **They are display only.** The route never starts a scan, a monitor tick or a Claude call. The scanner, monitor and
  cron never read the preferences (a test checks this). The agent runs from the scheduler whether or not a chart is open.
- **They are hidden during chart replay**, because positions after the replay cursor would leak the future.
- **Nothing is drawn without a real source.** The table below lists each overlay's source.

| Overlay | Source | Notes |
|---|---|---|
| XIntelligence recommendations | Last scan: rows with a qualified idea (conviction 80+) | Shown as a note with the scan time. |
| Entry markers | Agent positions: entry time and price | On the underlying chart the marker sits by the bar, because a premium is not on the index price scale. |
| Exit markers | Closed positions: exit time and price | Green or red by result. |
| Stop-loss levels | Open positions | The premium stop is drawn on the contract chart; the underlying stop on the underlying chart. |
| Target levels | Target 1 and target 2 | Contract chart only. |
| Trailing stops | A stop that has moved from the initial stop | Contract chart only. |
| Partial-exit markers | Target 1 hit | The time of the hit is not recorded, so this is a note, not a time marker. |
| Reversal warnings | Monitor rule alerts at warning or exit level | |
| Follow-up recommendations | Monitor advice: trail, book partial, exit | |
| Historical recommendations | **Archive (XI.20)** | Markers at each original recommendation; the opened one's original levels. Without migration 017 it says so. |
| Recorded positions (actual) | Positions recorded in the Options Agent | These are not broker-confirmed fills, and the label says so. |
| Simulated executions | Paper-trading fills for the instrument | Needs migration 007. Otherwise the panel says it is unavailable. |
| Profit and loss regions | Entry to last price | Contract chart only. |
| AI technical reasoning | The scan's rule summary and Claude's verdict | |
| Recommendation history | **Archive (XI.20)** | Markers at each later decision, by version. |

Colours: sky blue for data (entries), green and red for profit and loss, amber for warnings and trailing, purple for AI
and model output.

## 3. Remaining work

- XI.20: the immutable recommendation archive. It enables the historical and history overlays and links to a
  recommendation ID.
- Indicator configuration in plain links (today it comes through saved charts and templates).
- Drawings across devices on production: needs migration 010 to be applied there (owner approval).
- Commodity and forex pages, once a source supplies the data (see XI.02).
