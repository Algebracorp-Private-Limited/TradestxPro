# Advanced volume and exposure profiles (B.46)

B.46 adds two families of profile to existing views:
- **XVolume composite profile.** One volume profile over a chosen range of bars, with high-volume and low-volume
  nodes. It activates the **Composite Profile** quick button, which was planned until now.
- **XGamma exposure profiles.** The exposure strip (B.42–B.44) gains two profiles beside the existing one across
  spot: a **spot × IV** grid and **cumulative exposure by strike**.

Engines:
- `lib/xchart-pro/analytics/composite-profile.ts`, version `xvolume-composite-1`.
- `lib/xchart-pro/gamma/profiles.ts`, version `xgamma-profiles-1`.

## 1. Composite volume profile

**Range.** The last 20, 50, 100 or 250 bars, or all loaded bars. The quick button uses 100; the volume strip
changes it.

The visible range is not offered as a choice: the chart does not report its visible range to the terminal, and
adding that is outside this package.

**Profile.** The B.11 `volumeProfile` routine: 48 rows and a 70% value area. Each bar's volume is spread uniformly
over its high–low range. This is a **labelled approximation of volume at price** from OHLCV bars, not traded
volume at price, which needs trade prints. The calculation is the same one the B.11 fixed-range profile drawing
tool uses. B.46's new calculation is the node detection below, and the overlay itself.

**Nodes.**
1. Smooth the row volumes with a centred moving average over 2w + 1 rows (w = 2; the window is truncated at the
   ends).
2. **High-volume nodes (HVN):** local maxima of the smoothed series. A plateau counts once, at its first row.
3. **Low-volume nodes (LVN):** local minima, found as maxima of the negated series. Minima in the first or last
   row are profile tails, not nodes.
4. **Prominence:** from the node, walk each way until a strictly higher (for an LVN, lower) value or the end. Each
   side's base is the extreme value on that walk. Prominence = |node − the nearer base|. A node in the first or
   last row has one side only.
5. A node is kept when its prominence is at least 10% of the largest smoothed row.

**POC position.** (POC − range low) ÷ (range high − range low). It describes shape only.

**On the chart:**
- Rows grow leftward from the right edge of the price pane.
- The POC is drawn solid, or dashed while the last bar is still forming. Its axis label is "cPOC".
- VAH and VAL are dotted.
- HVNs are dashed orange, labelled "HVN".
- LVNs are dotted slate, labelled "LVN".
- The lines span the profile's bars.

**Causality.** The profile uses only the bars in the range, which ends at the last loaded bar. A test checks that
changing bars outside the range leaves the profile unchanged.

**What nodes are not.** They mark where bar volume concentrated or thinned in the range. They are not support or
resistance claims: no out-of-sample study of price behaviour at them has been run. The strip says so.

## 2. Exposure profiles

All three profiles use the B.42/B.43 model, with OI as a quantity of the underlying and the selected sign scenario:
- **Across spot** and **spot × IV** re-price every contract with Black-Scholes on its own IV.
- **Cumulative by strike** sums the per-strike exposure the strip shows: broker Greeks where supplied, else
  computed ones.

They are model sensitivities from public OI, never anyone's actual positions, and carry no directional meaning.

- **Across spot (B.43, unchanged):** the total at spot ±10%, with IV and time fixed.
- **Spot × IV (new):**
  - The total on a grid of 21 spot prices (±10%) × 5 IV multipliers (×0.70, ×0.85, ×1.00, ×1.15, ×1.30), each
    applied to every contract.
  - Every cell is `modelEvaluator(...).at(S, m)`; a test checks this cell by cell.
  - For each IV row, the spots where the total changes sign are found with the B.44 grid and bisection. At ×1.00
    under a signed scenario this is the B.44 gamma flip.
  - The view is a heatmap: purple for positive and slate for negative, with opacity proportional to |value|. A
    short mark shows each zero crossing, and a dotted line shows spot.
- **Cumulative by strike (new):**
  - The running sum of per-strike exposure (`greekExposure`) from the lowest strike up.
  - The midpoints between strikes where the running sum changes sign.
  - The **exposure-weighted median strike**: the first strike at which the running sum of |exposure| reaches
    half its total.

## 3. Validation

`tests/xchart-pro-advanced-profiles.test.ts` has 5 tests:
1. **Smoothing and prominence** on hand-checked series: a plateau counts once, edge peaks keep one side, and a
   flat series has one peak.
2. **Volume nodes** on an exact histogram (h = l bars). Two clusters give two HVNs with the computed prominences,
   one LVN in the gap, and the tails are excluded. The threshold and the smoothing behave as stated.
3. **The composite profile:**
   - the range spans, and equality with the B.11 profile on the same bars;
   - the prominence floor is respected;
   - the causality check;
   - refusal with too few bars or no volume.
4. **The spot × IV surface:** every cell equals the evaluator, the zeros at ×1.00 are true roots, unsigned gamma
   has no zeros, and invalid multipliers are refused.
5. **Cumulative by strike:** running sums equal `greekExposure`, and the median strike and sign changes are
   exact. The test also checks the wiring (quick button, terminal, strip controls), that the anchored OI profile
   is still planned, and this document.

**Performance (synthetic benchmark on the development container, not a production measurement):**

| Calculation | Time |
|---|---|
| Composite profile, 2,000 bars | about 0.4 ms |
| Composite profile, last 250 bars | about 0.06 ms |
| Spot × IV surface, 21 × 5 grid with zero search, 21-strike chain | about 5 ms |
| Cumulative profile | about 0.02 ms |

Each runs in a `useMemo` hook, and only while its profile is shown.

## 4. Counting

**Composite profile:** one operational analytical overlay (14 → 15). Its node detection is new. Its profile
calculation is the existing B.11 routine and is not counted again.

**Spot × IV and cumulative profiles:** new views of the existing exposure overlay, not separate tools.

**Unchanged:** indicator, strategy and detector counts. Validated studies stay at 0.

## 5. Not done, and why

- **Anchored OI profile (drawing tool, B.46 slot):** still planned. It needs OI history per contract.
  `fo_contracts` keeps only the latest session of each contract (its primary key has no date), and adding
  history needs a schema change and authorisation.
- **Exposure term structure across expiries:** needs one option-chain request per expiry. This is left for a
  later package, so that the strip does not issue several requests each time it opens.
- **Composite profile over the visible range:** needs the chart to report its visible range (see §1).
