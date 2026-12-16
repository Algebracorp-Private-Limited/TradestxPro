# XChart PRO: XGamma Prime methodology (B.63)

| | |
|---|---|
| **Module** | `lib/xchart-pro/gamma/prime.ts` (version `xgamma-prime-1`) |
| **UI** | `components/chart/pro/xgamma-prime-panel.tsx`. Open it from Advanced Studies → XGamma Prime (action `xgamma-prime`). |
| **Tests** | `tests/xchart-pro-xgamma-prime.test.ts` |
| **Builds on** | B.44 gamma levels (`gamma/levels.ts`), B.42 exposure (`gamma/exposure.ts`), B.62 per-contract Greeks (`gamma/chain.ts`) |

XGamma Prime is an original study built from the platform's own engines. It does not reproduce any competitor's levels, calculations or wording, and it makes no claim to match a proprietary product.

It does three things:

1. It shows the modelled B.44 levels (call wall, put wall and gamma flip) together with how far they move when the model's assumptions change.
2. It lets the user record the levels once a day as snapshots.
3. It tests the recorded levels against later daily bars, out of sample and against matched control levels, before it says anything about them.

## 1. Levels and their uncertainty

`primeLevels(chain, { sign, ivScales })` returns the B.44 `gammaLevels` result for the chosen sign scenario. It adds an uncertainty grid:

- **IV scales.** The defaults are 0.85, 1 and 1.15. For each scale, the IV of every contract is multiplied by the scale and gamma is re-priced with Black–Scholes–Merton (B.62 `contractGreeks`). At scale 1 the original chain is used unchanged, so the centre column always equals B.44.
- **Flip.** The flip is recomputed for every sign scenario (`SIGN_SCENARIOS`) at every IV scale. `flipRange` is the lowest to highest flip across the grid.
- **Walls.** Call and put walls are recomputed at every IV scale. `wallsStable` is true when they do not change.
- **Labels.** Every level is labelled as modelled from public OI and an assumed sign convention. It is not anyone's positions or orders. OI does not show who is long or short, and the sign scenarios are assumptions, not observed dealer positioning.

## 2. Snapshots

A snapshot (`LevelSnapshot`, `v: 1`) has these fields:

- `underlying`
- `expiry`
- `date` (IST session date)
- `spot`
- `callWall`
- `putWall`
- `flip`
- `regime`
- `scenario`

They are stored in the browser (`localStorage` key `txp.xpro.gammaSnapshots.v1`, up to 2000) and can be exported and imported as JSON.

`checkSnapshots` rejects files with unknown keys, wrong types or invalid dates. `upsertSnapshot` keeps one snapshot per underlying, expiry and date.

**Why recording is needed.** The platform stores only the latest option chain (`fo_contracts` holds one session) and no IV history. Past levels therefore cannot be rebuilt, and the study can only use snapshots recorded from now on. No historical levels are fabricated.

## 3. Out-of-sample level study

`levelStudy(snapshots, dailyBars, { horizon, isShare, minOos, controlShift })` uses these defaults:

| Option | Default |
|---|---|
| `horizon` | 3 sessions |
| `isShare` | 0.6 |
| `minOos` | 15 |
| `controlShift` | 5 |

**Causality.**
- Only one snapshot is used per date: the nearest expiry recorded that day.
- The outcome window is the `horizon` daily bars strictly after the snapshot's session.
- A snapshot whose window is not complete yet is counted as `pending` and left out.
- Changing bars on or before a snapshot's date cannot change its result. The test edits early bars and checks this.

**Outcome.**
- A level is *touched* when a bar's high–low range contains it.
- It *held* when that first touching bar closes back on the side the price approached from.

**Control.**
- For each event, a control level is placed at the same signed distance from spot.
- It is placed on another snapshot's window, `controlShift` events away, wrapping within the same in-sample or out-of-sample part.
- This compares the modelled level with an arbitrary level at the same distance. A hold rate that only reflects distance or volatility shows up in both.

**Split.** The first `isShare` of the usable events, in date order, are in sample. The rest are out of sample. Only the out-of-sample part is used for the verdict.

**Statistics.** The study reports touch share and hold share, with 95% Wilson intervals, for each level and its control in each part. It also reports the median next-session range (% of close) by recorded regime. This is descriptive and is not a claim that a regime causes a range.

**Verdict.**

| Verdict | Condition |
|---|---|
| `insufficient history` | No level has at least `minOos` out-of-sample touches for both the level and its control. |
| `difference out of sample` | For at least one level, the out-of-sample Wilson intervals of level and control do not overlap. |
| `no difference from control` | Otherwise. |

The study never produces a probability or a confidence score. A difference is described as a historical association in the recorded sample, not a forecast. Positive gamma is not described as bullish and negative gamma is not described as bearish.

## Tests (summary)

1. **Planted hold.** A synthetic series where price reverses at the recorded levels gives `difference out of sample`.
2. **Random walk.** A random walk gives no difference. Twenty snapshots give `insufficient history`.
3. **No look-ahead.** Editing bars before later snapshots does not change their results. With an incomplete window, a snapshot is counted as pending. Duplicate dates are ignored, and invalid options throw.
4. **Grid and menu.**
   - The grid's IV-1 flips equal B.44 for every sign scenario.
   - The walls at scale 1 match.
   - Snapshot validation rejects malformed input.
   - The menu entry is active.

All of the study data in the tests is synthetic. They are not production measurements and not backtest results on market data.

## Limits

- History starts when the user begins recording. Until enough out-of-sample touches exist, the verdict is `insufficient history`.
- Snapshots are stored per browser. Export and import them to move them between devices.
- Only daily bars are used. Switch the chart to 1D to run the study.
- End-of-day OI unless a broker session supplies a live chain.
- This is a research tool only. It is not investment advice, and it makes no claim about any participant's positions.
