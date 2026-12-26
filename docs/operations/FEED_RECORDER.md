# Live feed recorder (footprint, delta and CVD from your Dhan feed)

The footprint, delta, CVD and absorption views need volume split by side at every price. Dhan's live market feed
sends **updates** (last price, last traded quantity, cumulative volume and the best bid and ask), not every trade.
The recorder listens to that feed during market hours, works out each update's traded volume and its side, and saves
one row per instrument per minute on the site. The chart's Footprint panel then builds the footprint for any bar
length (1, 3, 5, 15 or 30 minutes, or 1 hour) from those rows.

## What it is, and what it is not

- **Labelled "Broker feed", never "Trades".** Each update's traded quantity (LTQ) is matched against the change in
  cumulative volume. The matched part gets a side from the previous best bid and ask (at or above the ask: buyer; at or
  below the bid: seller; in between: the tick rule). Volume between updates that the LTQ does not account for is kept
  as **unknown side** at the update's price. The panel shows the share matched as coverage, for example "44% of
  volume matched". Unknown volume is never assigned a side.
- **No history before recording starts.** Dhan's five-year history is candles only, with no side and no
  volume at each price. The footprint exists from the first day the recorder runs.
- **Index charts show the near futures.** An index has no traded volume, so NIFTY 50 and NIFTY BANK charts show the
  nearest NIFTY and BANKNIFTY futures, with a note saying so.
- **Read only.** The recorder has no order code. It never places, changes or cancels an order.
- **Owner only.** Only the owner's account sees recorded flow. Everyone else gets a 404, and the file loader
  still works for them.

Coverage: the NIFTY and BANKNIFTY near-month futures and the NIFTY 50 stocks (52 instruments).

## How it runs

```
MilesWeb (cron every 5 min, 09:00–15:35 IST weekdays)
  node feed-recorder.mjs
    → GET  https://www.tradestxpro.com/api/feed/session   (Bearer RECORDER_TOKEN)
         returns your Dhan client id and access token from /brokers, plus the instrument list
    → wss://api-feed.dhan.co  (full packets: LTP, LTQ, volume, 5-level depth)
    → every 30 s: POST /api/feed/ingest  (completed minutes + a heartbeat)
    → raw day file ~/txp-feed/data/YYYY/YYYY-MM-DD.jsonl  (gzipped after the session)
```

- A pid lock keeps a single copy running. Cron starts it again within 5 minutes if it stops, the server restarts,
  or Dhan disconnects.
- Unsent minutes are kept in `~/txp-feed/spool.json` and sent on the next run.
- The site keeps minutes for `FLOW_KEEP_DAYS` days (default 30). The raw day files on MilesWeb are kept until you
  delete them (about 50 MB a day compressed for 52 instruments). Any day can be loaded into the Footprint panel with
  "Load file".
- The exchange-time offset of Dhan's LTT field is detected from the first 20 updates (0 or 19,800 s). If neither
  fits, receipt time is used. The applied offset is written in each day file's header.

### About the Dhan token

The recorder gets your Dhan access token from the site when it starts and keeps it **in memory only**. It is never
written to disk or logged. That token can also place orders on your account, so protect `RECORDER_TOKEN` as you
would a password:

- Anyone holding `RECORDER_TOKEN` can fetch the Dhan session.
- If it leaks, change it in Vercel and on MilesWeb, and reconnect Dhan at /brokers. Reconnecting issues a new Dhan
  token.

## Setup (owner)

1. **Dhan:** connect at `/brokers`. Live market feed access must be enabled on your Dhan account. Dhan may charge
   for the Data API; whether to subscribe is your decision.
2. **Migration 023:** apply it from `/admin/database`. It creates `flow_minutes` and `flow_recorder`.
3. **Vercel:** add `RECORDER_TOKEN`, a random string of at least 32 characters. Generate one on your own
   computer, for example with `openssl rand -hex 32`. Never paste it into a chat.
4. **MilesWeb (SSH):**

   ```bash
   mkdir -p ~/txp-feed && chmod 700 ~/txp-feed
   ```

   Copy `dist/feed-recorder.mjs` from the repository to `~/txp-feed/`, then put the same token in
   `~/txp-feed/token`:

   ```bash
   nano ~/txp-feed/token
   ```

   ```bash
   chmod 600 ~/txp-feed/token
   ```

   Find your Node 22 path, for example `/opt/alt/alt-nodejs22/root/usr/bin/node` (cPanel "Setup Node.js App" shows
   it). Then add the cron job in cPanel → Cron Jobs (times are the server's; MilesWeb servers usually run UTC):

   ```
   */5 3-10 * * 1-5 /opt/alt/alt-nodejs22/root/usr/bin/node ~/txp-feed/feed-recorder.mjs >> ~/txp-feed/recorder.log 2>&1
   ```

   The recorder checks the IST window itself (09:00–15:35, Monday to Friday), so extra runs outside it exit at once.
   Exchange holidays are not known to the recorder: on a holiday it connects, receives nothing and exits at the
   window's end.
5. **Check:** `node ~/txp-feed/feed-recorder.mjs --status` on MilesWeb. On the site, open a NIFTY 50 stock chart,
   then Footprint. On a day with recorded data the panel shows a "Broker feed" footprint; on a day without, it shows when the recorder last reported and its state.

`--force` runs outside the window, for a test.

## Updating

When `scripts/feed-recorder.ts` changes, `npm run build:recorder` rebuilds `dist/feed-recorder.mjs`. A test fails
if the committed bundle is out of date. Copy the new file to MilesWeb; the next cron run uses it.

## Files

| File | Purpose |
| --- | --- |
| `scripts/feed-recorder.ts` → `dist/feed-recorder.mjs` | The recorder (one file, no dependencies, Node 22) |
| `lib/xchart-pro/microstructure/tick-flow.ts` | Update → side and minute aggregation (`TickFlow`), row validation |
| `lib/xchart-pro/flow/footprint.ts` (`footprintFromMinutes`) | Minutes → footprint bars for any whole-minute bar length |
| `lib/feed/store.ts` | Storage, token check, instrument list, index → futures |
| `app/api/feed/session`, `app/api/feed/ingest` | Recorder endpoints (token only; 404 otherwise) |
| `app/api/chart/flow` | The panel's data (owner only) |
| `lib/migrations/023-flow-minutes.ts` | Tables `flow_minutes`, `flow_recorder` |
