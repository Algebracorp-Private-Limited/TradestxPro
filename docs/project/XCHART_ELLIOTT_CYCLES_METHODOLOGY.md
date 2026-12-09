# XChart Pro — Elliott waves and cycles (Phase 4.1B.09)

| Part | File |
|---|---|
| Manual tools | `lib/xchart-pro/tools/elliott.ts` |
| Automatic dominant cycle | `lib/xchart-pro/analytics/cycle.ts` |
| Tests | `tests/xchart-pro-elliott-cycles.test.ts` |

> **What these tools are, and what they are not**
> - Elliott tools draw **the user's wave count** and check it against the standard rules. A count that passes every rule is still one interpretation among several, not a detection or a forecast.
> - Cycle tools project a time spacing **chosen by the user**.
> - The one automatic tool reports a cycle only when it is statistically significant against red noise, in-sample. It does not claim the cycle will continue.
> - Automatic wave counting is not implemented. The Patterns menu entry for it points to B.18.

## 1. Elliott wave rules and measurements

All checks use anchor prices only. Every rule and ratio is unchanged by:
- price scaling and translation;
- mirroring (a downward count is the mirror of an upward one);
- time shifts.

### Impulse (anchors 0–1–2–3–4–5)

| Rule | Up impulse (mirrored for down) |
|---|---|
| Wave 2 does not retrace beyond the start of wave 1 | P2 > P0 |
| Wave 3 is not the shortest of waves 1, 3 and 5 | price lengths |
| Wave 3 travels beyond the end of wave 1 | P3 > P1 |
| Wave 4 does not enter wave 1's price territory | P4 > P1 |

- **Status:** "all impulse rules hold" only when the waves alternate and every rule passes. Otherwise the tool lists each broken rule.
- **Diagonals:** when the only broken rule is the wave 4 overlap, the status adds that overlap is allowed only in a diagonal.
- **Measurements:** wave 2 as a fraction of wave 1, wave 3 and wave 5 as multiples of wave 1, and wave 4 as a fraction of wave 3.
- **Extended wave:** the longest of waves 1, 3 and 5, reported only when it is at least 1.618× the next longest.

### Correction ABC (anchors 0–A–B–C)

Let b = |B − A| / |A − 0|, B's retracement of wave A. The thresholds are conventional:

| Classification | Condition |
|---|---|
| Zigzag | b ≤ 0.786 and C ends beyond A |
| Regular flat | 0.9 ≤ b ≤ 1.05 |
| Expanded flat | b > 1.05 and C ends beyond A |
| Running flat | b > 1.05 and C does not pass A |
| "Between zigzag and flat" | 0.786 < b < 0.9 |
| "C does not pass A" | b ≤ 0.786 and C does not pass A |

C/A, the length of C relative to A, is also shown.

### Triangle ABCDE (anchors 0–A–B–C–D–E)

- **Boundaries:** A–C and B–D, classified with the same rule as the B.08 triangle pattern:
  - converging → *contracting*;
  - diverging → *expanding*;
  - one flat side → *barrier*;
  - two sloped sides in the same direction → *other* (the boundary kind is shown).
- **Progression:** in a contracting triangle each wave is shorter than the wave two before it (C < A, D < B, E < C). In an expanding triangle each is longer.
- **E check:** E must end inside the A–C boundary.

### Combinations

| Tool | Anchors | Measured |
|---|---|---|
| Double | 0–W–X–Y | X's retracement of W, Y/W |
| Triple | 0–W–X–Y–X–Z | Each X's retracement of the preceding leg, Y/W, Z/W |

Both also report whether the structure makes net progress in W's direction. There are no hard rules beyond alternation, so these tools measure and do not classify.

### Degrees

Seven degrees are offered: supercycle, cycle, primary, intermediate, minor, minute and minuette. The setting changes only the label notation, for example:

| Degree | Waves | Letters |
|---|---|---|
| Supercycle | (I)…(V) | (A) |
| Cycle | I…V | A |
| Primary | ①…⑤ | Ⓐ |
| Intermediate | (1)…(5) | (A) |
| Minor | 1…5 | A |
| Minute | i…v | a |
| Minuette | (i)…(v) | (a) |

The notation is this application's own representation of the conventional degree hierarchy. It is validated as a style key and saved with the drawing.

## 2. Cycle tools

| Tool | Construction |
|---|---|
| Cyclic lines | Period = whole bars between the anchors (in trading bars, so session gaps are skipped). Vertical lines at anchor 1 + k·period, to the right edge, or one period when extension is off. Extend-left adds earlier cycles. At most 400 lines. |
| Time cycles | The same cycle times, joined by arcs standing on anchor 1's price. Arc height follows anchor 2's screen distance and is visual only: registry scale semantics `screen-geometry`. |
| Sine line | p(i) = mid + amp·cos(π·i/h), with mid = (pA + pB)/2, amp = (pA − pB)/2 and half period h = bars from A to B. It passes through both extremes. It is sampled in bar–price space, so it stays a price sine on log scales. |

## 3. Rendering and invariance

- Every polyline is defined in (bar, price) and drawn through the pane's scale.
- Tests invert the rendered vertices on linear, zoomed and log panes and check:
  - the impulse passes exactly through its anchors;
  - every sine vertex satisfies the formula;
  - cyclic lines sit exactly at the predicted bars.

## 4. Automatic dominant cycle

**Method.** Causal: it uses bars[0..asOf] only.
1. Take log closes over the last 512 bars (at least 96 are needed) and remove a least-squares line.
2. Apply a Hann taper and compute a normalised periodogram at whole-bar periods from 8 to window/3.
3. Fit the red-noise reference: lag-1 autocorrelation φ̂ of the residuals.
4. Simulate 199 seeded AR(1) surrogates. Each draws its own φ from N(φ̂, (1 − φ̂²)/n), so the uncertainty in φ̂ is part of the null. The surrogates are detrended and transformed exactly like the data.
5. **Statistic:** the maximum over periods of power ÷ the surrogates' mean power at that period.
6. **Null distribution:** the same maximum for each surrogate, measured against the mean of the *other* surrogates.
7. **p-value:** (1 + #exceedances) / (M + 1). Taking the maximum over periods makes this a global test across all periods.
8. **Reporting:**
   - when p ≤ 0.05, cyclic lines are drawn at the fitted troughs (least-squares sinusoid at the peak period);
   - otherwise the tool returns *unavailable* with the strongest period and its p-value.

**Causality.** The seed depends only on asOf and the window. The result is therefore reproducible and unchanged by later bars, which is tested. Both anchors are at or before asOf.

**Calibration measured during development** (300 series each, length 300, 99 surrogates):

| Series | False-positive rate |
|---|---|
| White noise | 3.0% |
| AR(1) φ = 0.5 | 5.3% |
| AR(1) φ = 0.9 | 0.7% |
| AR(1) φ = 0.97 | 0% |
| Random walk | 0.3% |

Two earlier versions were rejected because they were anti-conservative:
- fixed φ̂: up to 12%;
- surrogates compared with a mean that included themselves: up to 9.5%.

The regression test bounds false positives across φ ∈ {0, 0.5, 0.9, 1} at 14 of 120 (the 99.9% binomial upper bound for 5%).

**Power.** In tests, clear cycles (6–8% amplitude, 0.4% daily noise) are found at the exact period, with troughs near the true minima.
- Weak cycles inside a volatile random walk are often *not* significant, for example 5% amplitude with 1% daily noise.
- This is the expected cost of a calibrated test, and the tool says so instead of drawing them.
- Significance is in-sample and does not imply the cycle persists.

## 5. Counting

| Change | Tools |
|---|---|
| +8 manual drawing tools | Elliott impulse, correction, triangle, double combination, triple combination; cyclic lines, time cycles, sine line |
| +1 automatic analytical tool | Dominant cycle (significance-tested) |

Degrees are a label setting and are not counted.
