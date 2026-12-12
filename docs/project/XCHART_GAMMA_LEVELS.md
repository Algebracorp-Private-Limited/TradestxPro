# XGamma: Gamma flip, walls and regimes (B.44)

B.44 adds modelled gamma levels to the exposure strip (B.42 and B.43) for one expiry:
- the call and put walls;
- the gamma flip, with an uncertainty band;
- a regime label.

Every level is **modelled** from public open interest under the stated assumptions. None is anyone's actual
position. A level is not a prediction: no study of how prices behave around these levels has been run. Positive
or negative modelled gamma carries no directional meaning.

## 1. Definitions

- **Call wall / put wall:**
  - The strike with the largest call (or put) gamma exposure Γ·OI·S²·1% (B.42).
  - Walls do not depend on the sign scenario.
  - The strikes with the largest observed call and put OI are shown beside them, because the two definitions
    can differ.
- **Gamma flip:**
  - A spot price at which the *total* gamma exposure under a stated **sign scenario** changes sign.
  - Each contract's gamma is re-priced at hypothetical spot prices (its own IV, same time to expiry), using
    `modelEvaluator` in `lib/xchart-pro/gamma/exposure.ts`.
  - The search is a 241-point grid over spot ±15%. Each sign change is refined by bisection.
  - The primary flip is the crossing nearest to spot; every crossing in range is listed.
  - Unsigned exposure is positive at every spot, so it has no flip. The strip asks for a scenario.
  - The "short all options" scenario is negative everywhere, so it has no flip either.
- **Uncertainty:**
  - The flip is re-computed with every contract's IV scaled by (1 ± 0.15). The band is the range of the three
    flips.
  - The flip under every other signed scenario is shown too.
  - A wide band, or a flip that appears only under one scenario, is not a robust level.
- **Regime:** the sign of the scenario's total at the current spot.
  - **positive modelled gamma:** in the model, the assumed opposite side would hedge by trading against price
    moves.
  - **negative modelled gamma:** in the model, the assumed opposite side would hedge by trading with price moves.
  - **near the flip:** spot is inside the band, or within 0.5% of the flip, so the sign at spot is not robust.
  - **not defined:** the unsigned view.
  - Each regime describes the model of one hypothetical side, not observed behaviour or direction.

The result fills the B.03.9 `GammaLevels` contract (flip, callWall, putWall, method). Walls and the flip do not
depend on the quoted spot, only on the chain. Spot only selects the nearest crossing and the regime.

## 2. In the app

- **The strip:** with the exposure strip on **GEX**, it shows:
  - the walls (share of call/put exposure, distance from spot) and the largest observed OI strikes;
  - the flip with its band, the crossing count and the flip under each scenario;
  - the regime and its explanation.
- **The chart:**
  - dashed lines for the walls and a solid line for the flip, each labelled "(modelled)" or "(scenario)";
  - a light band for the flip's uncertainty.
  - Colours are purple and slate only.
- **Pin levels as drawings:** this strip button, and the **Gamma exposure level** tool in the drawing rail's Gamma
  Exposure group, add the levels as ordinary horizontal-line drawings. They are undoable, and each label carries
  the chain date. Pinned lines do not update.
  - Without a loaded chain, the tool opens the strip and asks to be chosen again.

## 3. Validation

All tests are in `tests/xchart-pro-gamma-levels.test.ts` (5 tests).

- **Root finder:** the roots of x²−4 and sin are found to 1e-8; a function with no root gives none; a root
  exactly on a grid point is found.
- **Walls:**
  - equal the largest call/put exposure strikes, under every scenario;
  - share and distance are as defined;
  - the observed OI maxima are as defined.
- **Flip:**
  - the scenario's total is 0 at the flip (relative to its scale, within 1e-9) and changes sign across it;
  - under "opposite side short calls, long puts", the total is positive below the flip and negative above it;
  - the mirrored scenario gives the same flip with the opposite regime;
  - unsigned and short-all have no flip;
  - every signed scenario is reported.
- **Uncertainty:**
  - the band contains the flip and both IV-shifted flips, and has positive width;
  - moving the quoted spot onto the flip keeps the flip and reads "near the flip";
  - no spot, or an expired chain, gives "unavailable".
- **Labels and wiring:**
  - regime texts, the method and the reasons contain no dealer or directional wording, under every scenario and
    at three spot prices;
  - pinned drawings are horizontal lines labelled modelled, with the chain date;
  - the tool, the strip section and the pin button are wired;
  - the colours are non-directional.

**Performance (synthetic benchmark, not a production measurement):** on a 42-contract synthetic chain, about
12 ms per scenario. That covers 4 flip searches and 241 re-pricings of every contract per search. It runs once per
chain or setting change.

## 4. Limits

- One expiry at a time.
- Levels use the current chain only. Historical level snapshots and an out-of-sample study of price behaviour
  near the levels are not implemented, so no claim is made that prices react to them.
- The sticky-strike re-pricing holds each contract's IV fixed as spot moves. A real volatility surface would move
  the flip.
- The gamma-confluence automatic tools (B.04, B.05, B.06) still do not receive a chain, so they stay unavailable.

## 5. Counts

Operational analytical overlays go from 12 to 13: the gamma-levels overlay (walls, flip with its band, regime).

- The sign scenarios and the pin action are not counted separately; the pinned drawings are the same levels.
- No other count changes.
