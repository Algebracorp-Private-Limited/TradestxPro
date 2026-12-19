# Option screener: "duplicate contracts" root-cause report (OSC-01)

Owner report: "duplicate contracts appear in the screener table". This was traced through the real data
flow before any change was made. Real public files were used:

- the NSE F&O UDiFF bhavcopy for 18 Dec 2026 (`BhavCopy_NSE_FO_0_0_0_20261218_F_0000.csv`, 41,735 rows);
- the ICICI public security master downloaded on 19 Dec 2026.

The files were analysed in a scratch area and are not committed.

## Data flow

```
NSE F&O bhavcopy ──parseFoContracts (lib/eod-parse.ts)──► fo_contracts (PK underlying, expiry, strike, opt; newest session only)
                                                         │
                                          runOptionScreener (lib/option-screener.ts) ──► POST /api/options/screener ──► OptionScreener table
ICICI security master ──mapContract (lib/instrument-map.ts)──► derivative_contracts (PK exchange, token) ──► Options page chain / underlyings
```

## What was checked (each stage)

| Stage | Check | Result |
|---|---|---|
| Source file | Rows sharing (symbol, scheduled expiry, strike, type) | **0** |
| Source file | Duplicate `FinInstrmId` | **0** |
| Source file | `XpryDt` (scheduled) ≠ `FininstrmActlXpryDt` (actual) | **0 rows** in this file |
| Source file | Segments / sources / sessions | one: FO / NSE / F1 |
| Parser | Option rows → contracts kept (traded or with OI) | 41,066 → 26,057 |
| Table | `fo_contracts` primary key | The key is the contract identity, so the table cannot hold duplicates. `ON CONFLICT DO NOTHING` would silently drop a collision (none occur in the real file). |
| API | Rows returned | 1:1 with table rows; no merging or joins that multiply rows (the two CTEs join one-to-one on (underlying, expiry)). |
| UI | Accumulation across requests | None: each run replaces the rows. |
| Broker master | Same (exchange, underlying, expiry, strike, type) with different tokens | **0** (93,445 option contracts) |
| Broker master | Same underlying on both NFO and BFO | 0 |

## Root cause (confirmed)

The rows are **different contracts that look identical**: the same underlying, strike and type in
**different expiries**.

- Each row's main line was `NIFTY 25800 CE`. The expiry appeared only in small muted text under it.
- Several presets have no expiry filter: Long/Short build-up, Short covering, Long unwinding, Top
  premium gainers and High IV.
- NIFTY alone has **18 listed expiries** in this session.

In the top 300 rows across all expiries, **120 rows (40%) share their main line** with another row:

- `NIFTY 26000 CE` ×3
- `NIFTY 25800 CE` ×2
- `NIFTY 25700 PE` ×2
- and others.

The React row key concatenated fields without separators. It did not collide in this data, but it is not
a canonical identity.

## Related defects found while tracing (confirmed)

1. **Index symbol mismatch.** `lib/instrument-map.ts` maps ICICI `NIF150` to `NIFTYFPI150`, but NSE's ticker
   is `NIFTYFPI`. The screener's link to that option chain (`/options?u=NIFTYFPI`) therefore finds no
   contracts. 1,157 master rows are affected.
2. **"Nearest" hides the date.** The screener's expiry field offers only "Nearest" / "Next". These resolve per
   underlying (NIFTY weekly 22 Dec, stock monthly 29 Dec), but no date is shown.
3. **Expired contracts are not excluded.** `fo_contracts` holds the newest session. If that session is
   behind today, contracts whose expiry has already passed are still ranked "nearest". There was no expired
   or expires-today state.
4. **Truncation before filtering.** The SQL takes the top 20,000 rows by contracts, then filters and sorts in
   memory. The real session has 26,057 contracts, so OI-based sorts and the total count can miss about 6,000
   contracts. This belongs to OSC-05 and is fixed in WP1 PR 3.
5. **Silent collision drop.** `ON CONFLICT DO NOTHING` on insert would hide a real source collision instead of
   reporting it.
6. **122 contracts unmatched** between the bhavcopy and the broker master (mostly far-dated BANKNIFTY strikes).
   This does not cause duplicates; it is reported in `OPTION_CONTRACT_IDENTITY_SCHEMA.md`.

## Correction (WP1 PR 1)

The fix is not a frontend de-duplication. The rows are real and distinct, so nothing is hidden.

- Every row carries a canonical id built with the shared builder in `lib/intelligence/instruments/master.ts`:
  `NFO:OPT:<SYMBOL>:<YYYY-MM-DD>:<STRIKE>:<CE|PE>`. The row key is that id.
- The contract cell shows the **actual expiry date** next to the strike, plus the days to expiry and, where
  derivable, whether it is the last listed expiry of its month. There is also a separate, sortable Expiry
  column.
- The expiry filter lists the **actual listed dates** from the data, with contract counts. "Nearest" and
  "Next" remain, labelled "per underlying", and each row shows the date it resolved to.
- Expired contracts (expiry before today in India) are excluded from ranking and results, and the number
  excluded is reported.
- The NSE `NIFTYFPI` symbol is used.
- Source collisions are counted and logged rather than silently dropped.
- An identity uniqueness index for `derivative_contracts` is provided as a migration. It is **not applied**
  and needs owner approval for production.
