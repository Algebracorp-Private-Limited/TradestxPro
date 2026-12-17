# XFreeze — analytical snapshots (B.66)

XFreeze is an original TradeStxPro feature. It does not reproduce any competitor's freeze behaviour, which is not publicly documented (competitive audit entry 24).

## Purpose

XFreeze records exactly what a chart showed at a moment, so the analysis can be reopened later and checked. A snapshot cannot be changed after it is taken. It also distinguishes "the chart was like this" from "the data has since been revised".

## What is frozen

A frozen bundle (`lib/xchart-pro/freeze/xfreeze.ts`, engine `xfreeze-1`) contains:

| Part | Content |
|---|---|
| Snapshot | The B.03.11 `FrozenSnapshot` contract (`lib/xchart-pro/contracts/snapshot.ts`): instrument, as-of time (last bar), timeframe, chart type, drawings (deep copy), indicator ids and parameters, and the market-data reference (source, first and last bar, bar count, FNV-1a checksum). |
| Bars | The observed bars the chart showed, copied as loaded and never generated, up to 5,000. In replay, the bars end at the replay cursor, so no later bar enters the snapshot. |
| Chart settings | For price-based chart types (Renko, Kagi, Point & Figure, Line Break, Range bars), the validated type settings (brick, box or range size, method, source). These are hashed, so a reopened chart rebuilds the same bricks or columns. |
| Studies | For each active indicator: its outputs computed on the same series the chart draws (the stored candles for time-based types; the derived bars, with no intraday context, for price-based types, where indicators that need volume or session time are recorded as hidden, as on the chart), with a SHA-256 digest of each full output series (values rounded to 12 significant digits), the last value and the last 20 values. |
| Context | Data source, instrument name, delay label, intraday flag, replay flag, and the names of other modules that were switched on. |
| Meta | Label and note. These are editable and are not part of the hash. |

Modules other than indicators (XVolume, XFrame, XSmart Zones, OptionVision and others) are recorded by name only. Their outputs are not frozen, and XFreeze does not claim they can be reproduced. Indicator colours and styles are also not frozen.

## Hash and immutability

- **Canonical form.** The bundle (excluding `hash`, `id` and `meta`) is serialised as JSON with sorted keys, no undefined members, and non-finite numbers written as `null`.
- **Hash and id.** The canonical form is hashed with SHA-256 (Web Crypto). The id is the first 16 hex characters of the hash.
- **Immutable in memory.** The bundle is deep-frozen with `Object.freeze`, so an assignment to it throws in strict mode.
- **Immutable in the store.** The store refuses a different bundle under an existing id.
- **Relabelling.** Relabelling replaces only `meta`, so the hash is unchanged.

## Reopening (verification)

`verifyBundle` checks the following and reports each result separately:

1. **Structure.** Schema and version, a hash in the right format, the id derived from the hash, finite bar values, and the bar limit.
2. **Content hash.** The SHA-256 of the canonical form equals the stored hash.
3. **Bar checksum.** The bar checksum equals the snapshot's market-data reference.
4. **Contract.** The B.03.11 snapshot contract is valid (frozen flag, as-of time equal to the last referenced bar, and so on).
5. **Indicator outputs.** Every indicator is recomputed from the stored bars with the stored parameters and compared with the frozen digest. The result is "reproduced", "differs" (with the largest absolute difference in the last 20 values) or "missing".

A change to any bar, parameter or stored value fails the hash check. If a later build of an indicator changes its maths, the hash check still passes and the indicator check reports "differs", which shows the change.

Imported files go through the same checks. A file whose hash or bar checksum does not match its content is rejected.

## Comparison with the live chart

`compareWithLive` works only when the instrument, exchange and timeframe match. It reports:

- **Bar matches.** Frozen bars still present in the live history, bars no longer returned, and revised bars with the fields that differ (`o`, `h`, `l`, `c`, `v`).
- **New bars and price change.** The number of live bars after the as-of time, and the change from the frozen close to the live close.
- **Indicator values at the as-of time.** Each indicator is recomputed on live bars only up to the as-of time, which is causal: no bar after the freeze is used. If the source has not revised anything, the values equal the frozen ones exactly. If a difference appears, the source revised or adjusted its data (for example for a corporate action); the snapshot itself has not changed.
- **Chart-state changes.** Indicators added and removed (by id and parameters), and drawings added, removed and changed (by id and canonical content).

## Storage and sharing

- **Browser storage.** Snapshots are kept in the browser (`localStorage`, key `txp.xpro.freeze.v1`): at most 20 snapshots and about 4 million characters. A save that would exceed either limit is refused with a message; nothing is dropped silently.
- **Server storage.** Keeping snapshots on the server would need a database migration and authorisation, and is not part of this package.
- **Export.** Export writes a single snapshot as JSON. The file contains the source's bars, so check the data provider's terms before sharing it. Holding a data subscription does not imply redistribution rights.

## Interface

XFreeze can be opened in three ways: the quick toolbar's **XFreeze** button, **Screenshot & export → XFreeze snapshots**, or the `xfreeze` workspace action. The panel provides:

- **Freeze now:** a label, a note, and a summary of what will be frozen. Modules that will be recorded by name only are listed.
- **Snapshot list:** open, export or delete each snapshot.
- **Open snapshot.** The view has a dashed slate border and a FROZEN badge, so it is visually distinct from live data. It shows:
  - the verification badges;
  - a chart drawn from the stored bars;
  - a frozen, live and difference value for each indicator output;
  - the live comparison;
  - the full SHA-256;
  - label and note editing.

## Tests

`tests/xchart-pro-xfreeze.test.ts` covers:

- **Canonical form and hash.** The SHA-256 test vector, and that the canonical form is independent of key order.
- **Determinism and immutability.** Freezing is deterministic and deeply immutable, and the frozen drawings are isolated from later edits.
- **Reopening.** A reopened snapshot reproduces every indicator output, and SMA(20) is checked independently against the mean of the last 20 closes.
- **Price-based charts.** On a Renko chart, studies equal a computation on the derived bars with the frozen settings, not on the candles; volume indicators are recorded as hidden; and the brick size is part of the hash.
- **Tampering.** A changed bar, value, parameter, digest or id is detected. Relabelling keeps the hash.
- **Replay and causality.** A snapshot taken in replay contains no later bars, and the live comparison is causal: values match exactly when the data is unrevised.
- **Revisions and state.** A revised bar is reported with its fields, and indicator and drawing differences are reported. Another instrument is not compared.
- **Limits and validation.** Store limits and idempotence, rejection of malformed input, bars out of order and empty charts, unknown indicators (recorded with an error), and truncation above 5,000 bars.

## Limits

- Only indicators are reproduced. Other module outputs are recorded by name only.
- When the chart had more than 5,000 bars, the indicators are computed on the 5,000 that were kept. For studies with a long memory (EMA warm-up, for example), these values can differ slightly from the live chart's values on the longer history. The panel states how many bars were dropped.
- Snapshots are per browser until exported. There is no server sync.
