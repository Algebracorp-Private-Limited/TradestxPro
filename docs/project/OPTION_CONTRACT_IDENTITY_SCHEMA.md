# Option contract identity schema (OSC-01)

## Canonical id

```
<EXCHANGE>:OPT:<SYMBOL>:<YYYY-MM-DD>:<STRIKE>:<CE|PE>      e.g. NFO:OPT:NIFTY:2026-12-22:25800:CE
<EXCHANGE>:FUT:<SYMBOL>:<YYYY-MM-DD>                        e.g. NFO:FUT:RELIANCE:2026-12-29
```

- **Builder:** `optionContractId()` in `lib/intelligence/instruments/master.ts`. It is the one builder used by
  `contractInstrument` (broker master) and the option screener (bhavcopy).
- **Parser:** `parseInstrumentId()` in the same file.
- **`SYMBOL`:** the NSE ticker (`TckrSymb` in the F&O bhavcopy).
- **`YYYY-MM-DD`:** the listed expiry date.
- **`STRIKE`:** the listed strike as a plain number (`2450.5`, not `2450.50`).

## Where identity is enforced

| Store | Key | Enforcement |
|---|---|---|
| `fo_contracts` (newest NSE session) | `(underlying, expiry, strike, opt)` | Primary key (existing). On ingestion `dedupeFoContracts` counts and logs source collisions instead of dropping them silently. |
| `derivative_contracts` (ICICI security master) | `(exchange, token)` | Primary key (existing). |
| `derivative_contracts` | `(exchange, underlying, expiry, strike, option_type)` | Unique index `NULLS NOT DISTINCT`, in **migration 014, not applied**: needs owner approval for production. The sync now removes and counts identity collisions (`counts.identityCollisions`) before inserting, and skips a conflict on either key. |
| Screener API rows | `id` | Each row carries its canonical id; ties sort on the id. |
| Screener UI | `id` | The row key is the id, and the cell shows the expiry date next to the strike. |

## Cross-source symbol mapping

ICICI short names for index derivatives map to NSE tickers in `INDEX_SYMBOLS` (`lib/instrument-map.ts`).

The real files of 18–19 Dec 2026 were compared:
- 224 underlyings on each side;
- one mismatch: ICICI `NIF150` was mapped to `NIFTYFPI150`, while NSE uses `NIFTYFPI`. This is now fixed.

**Open item:** 122 bhavcopy contracts, mostly far-dated BANKNIFTY strikes, are not in that day's broker
master (the files are a day apart). They stay visible in the EOD screener. The chain for those strikes
depends on the broker master.

## Verified against real public files (not committed)

| Check | NSE F&O bhavcopy 18 Dec 2026 | ICICI master 19 Dec 2026 |
|---|---|---|
| Rows (options) | 41,066 (26,057 traded or with OI) | 93,445 |
| Identity collisions | 0 | 0 |
| Duplicate instrument ids / tokens | 0 | 0 |
| Underlyings on both NFO and BFO | – | 0 |
