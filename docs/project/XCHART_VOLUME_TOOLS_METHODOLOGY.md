# XChart Pro — Volume-based drawing tools (Phase 4.1B.11)

| Part | File |
|---|---|
| Drawing tools | `lib/xchart-pro/tools/volume.ts` |
| Profile calculation | `lib/xchart-pro/analytics/volume-profile.ts` |
| Tests | `tests/xchart-pro-volume-tools.test.ts` |

> **Data honesty**
> - The profile is an **approximation from OHLCV bars**. It is not observed volume-at-price, which needs trade-by-trade data (B.34).
> - The up/down split is by **bar direction** (close ≥ open). It is not buyer- or seller-initiated volume.
> - Both statements appear in the on-chart label.
> - When volume is missing on more than 20% of the bars (indices, derived series), the tools say so and draw nothing misleading.

## 1. Volume profile

**Rows.** The price range [lowest low, highest high] of the selected bars is split into N equal rows. N is the *Rows* setting, default 24.

**Allocation.**
- Each bar's volume is spread **uniformly over its high–low range**, and each row receives the share of the range it overlaps.
- A bar with high = low puts all its volume into the row containing its price.
- Total volume is conserved exactly. This is tested on 200 random cases.

**POC.** The row with the most volume. On a tie, the row whose centre is nearest the range midpoint wins; if still tied, the lower row.

**Value area** (default 70%).
1. Start at the POC.
2. Add the adjacent row with more volume, choosing the lower row on a tie.
3. Repeat until the block holds at least 70% of the total.
4. VAH and VAL are the block's upper and lower edges.

This single-row expansion is one of the common conventions; some platforms compare pairs of rows instead. The tests check that the value area:
- is contiguous;
- contains the POC;
- holds at least 70%;
- is unchanged when every volume is multiplied by a constant.

**Display.**
- Rows are drawn as a histogram from the range's left edge. Up volume uses the drawing colour and down volume the fill colour (grey by default).
- Rows inside the value area are drawn more opaque.
- POC, VAH and VAL are horizontal lines across the range, each with its price.

## 2. Tools

| Tool | Anchors | Bars used | Counted |
|---|---|---|---|
| Fixed range volume profile | 2 | Between the anchors | **+1 manual tool** |
| Anchored volume profile | 1 | From the anchor to the last loaded bar | Not counted: a preset of the fixed range profile |
| Anchored VWAP | 1 | From the anchor to the last loaded bar | Not counted: see below |

**Anchored VWAP.** Typical price (H + L + C)/3, weighted by volume. Bands are ± k volume-weighted standard deviations, with k the *multiplier* (default 1). This is exactly the B.05 VWAP channel calculation (`fitChannel("vwap")`) with the end anchor at the last bar. The test checks the drawn line against that channel at every bar on linear and log panes. Counting it again would be a duplicate calculation, which the counting rules forbid.

## 3. Counting

- **+1 manual drawing tool:** fixed range volume profile.
- **Not counted:** the anchored profile and anchored VWAP, which are available on the rail but reuse calculations already counted.
- **Later packages:** session and visible-range profiles (B.23) and observed volume-at-price or footprint (B.34).

## B.23 follow-on

The same `volumeProfile` routine powers the session, week and month profiles, naked POCs and value migration of XVolume Intelligence (B.23); see `XCHART_XVOLUME_METHODOLOGY.md`.
