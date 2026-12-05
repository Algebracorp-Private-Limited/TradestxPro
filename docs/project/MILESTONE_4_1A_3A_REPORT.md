# Milestone 4.1A.3A: indicators to 200+ and remaining chart patterns (Package 2)

Date: 2026-12-05. Branch `phase-4-1a-3a-indicators`, based on `main@a321302` (PR #41).

**Verdict: IMPLEMENTED and VALIDATED in CI; NOT deployed, NOT operationally verified.** The catalogue has 202 distinct indicators, and every one matches between the two independent engines. There are 24 chart patterns, including cup and handle. Deployment of the quant engine is still blocked by the Package 1 owner actions, so nothing in this package is DEPLOYED or OPERATIONALLY VERIFIED.

## 1. Scope

| Requirement | Before | After |
|---|---|---|
| Distinct indicators, both engines (XChart TypeScript and Python quant engine) | 121 | **202** (target ≥ 200) |
| Cross-validated (TypeScript vs independent Python, every complete dataset, default and non-default parameters) | 121/121 | **202/202** |
| Chart patterns (deterministic, no look-ahead) | 19, cup and handle not implemented | **24**; `notImplemented` is empty |
| Candlestick patterns | 61 | 61 (unchanged) |

No existing indicator, pattern or calculation engine was rebuilt or replaced. The new indicators use the existing XChart streaming graph (`defineNative`), so live updates are exact by construction. They also use the existing validation pipeline.

## 2. Counting rules (no inflation)

One entry per mathematically distinct, published indicator. Excluded:

- Parameter variants and aliases.
- Single components of an indicator already in the catalogue.
- Renamed duplicates.

Candidates rejected during this package:

| Candidate | Why it was not counted |
|---|---|
| Relative Volatility Index (`rvi`) | Same formula as the existing `rvol` (Dorsey). Found by the registry's unique-name test and removed from both engines. |
| Williams Alligator | Three SMMA lines of the median price, displaced forward: a composite of the existing `smma`. |
| Special K | Needs about 800 bars of history before its first value, more than the 600-bar validation datasets, so it could not be validated. Not added. |
| CTI, inertia, APO, DX, ADXR, TRANGE, HT_* family, MAMA | Components or rescalings of existing entries (CTI = sign·√R², APO = MACD line, DX/ADXR = ADX parts, TRANGE = ATR input). |

## 3. New indicators (81)

**Trend (18)**:
- Fractal Adaptive Moving Average (`frama`)
- Ehlers Super Smoother (`supersmoother`)
- Ehlers Roofing Filter (`roofing`)
- Ehlers Decycler (`decycler`)
- Ehlers Laguerre Filter (`laguerre`)
- Sine-Weighted Moving Average (`swma`)
- Vertical Horizontal Filter (`vhf`)
- Random Walk Index (`rwi`)
- Polarized Fractal Efficiency (`pfe`)
- Elastic Volume Weighted Moving Average (`evwma`)
- Ehlers Instantaneous Trendline (`itrend`)
- Ehlers Ultimate Smoother (`ultsmoother`)
- Ehlers Gaussian Filter (`gaussian`)
- Ehlers Butterworth Filter (`butterworth`)
- Trend Detection Index (`tdi`)
- Range Action Verification Index (`ravi`)
- Trend Intensity Index (`tii`)
- Gann HiLo Activator (`hilo`)

**Momentum (22)**:
- Qstick (`qstick`)
- Intraday Momentum Index (`imi`)
- Ehlers Laguerre RSI (`laguerrersi`)
- Stochastic Momentum Index (`smi`)
- Chande Forecast Oscillator (`cfo`)
- Dynamic Momentum Index (`dymoi`)
- Psychological Line (`psy`)
- Ehlers Center of Gravity (`cog`)
- Disparity Index (`disparity`)
- Pretty Good Oscillator (`pgo`)
- Gopalakrishnan Range Index (`gapo`)
- Ehlers Cyber Cycle (`cybercycle`)
- Ehlers Bandpass Filter (`bandpass`)
- Ehlers Reflex (`reflex`)
- Ehlers Trendflex (`trendflex`)
- Ehlers Even Better Sinewave (`ebsw`)
- Double Smoothed Stochastic (`dss`)
- Trend Trigger Factor (`ttf`)
- Price Momentum Oscillator (`pmo`)
- Directional Trend Index (`dti`)
- TrendScore (`trendscore`)
- Williams Accumulation/Distribution (`williamsad`)

**Volatility (8)**:
- Volatility Ratio (`volratio`)
- Acceleration Bands (`accbands`)
- Projection Bands (`projbands`)
- Squeeze Momentum (`squeeze`)
- Market Thermometer (`thermometer`)
- SafeZone Stops (`safezone`)
- Volatility Stop (`volstop`)
- Fractal Dimension Index (`fdi`)

**Volume (8)**:
- Market Facilitation Index (`bwmfi`)
- Volume Price Confirmation Indicator (`vpci`)
- Twiggs Money Flow (`twiggs`)
- Accumulative Swing Index (`asi`)
- Volume Zone Oscillator (`vzo`)
- Price Zone Oscillator (`pzo`)
- Volume Flow Indicator (`vfi`)
- Up/Down Volume Ratio (`udvr`)

**Statistics (20)**:
- Spearman Rank Correlation (trend) (`spearman`)
- Shannon Entropy of Returns (`entropy`)
- Variance Ratio (`varratio`)
- Information Ratio (`inforatio`)
- Calmar Ratio (`calmar`)
- Omega Ratio (`omega`)
- Treynor Ratio (`treynor`)
- Up/Down Capture Ratio (`capture`)
- Coefficient of Variation (`cv`)
- Historical Value at Risk (`hvar`)
- Historical Expected Shortfall (`hes`)
- Martin Ratio (`martin`)
- Comparative Relative Strength (`relstrength`)
- Tail Ratio (`tailratio`)
- Gain-to-Pain Ratio (`gainpain`)
- Mean-Reversion Half-Life (`halflife`)
- Pain Index (`painindex`)
- Median Absolute Deviation (`mad`)
- K-Ratio (`kratio`)
- Drawdown Duration (`ddduration`)

**Structure (5)**:
- Price Gaps (`gaps`)
- TD Sequential Setup (`tdsetup`)
- Heikin-Ashi (`heikinashi`)
- Auto Fibonacci Retracement (`fibretrace`)
- Rolling Volume Profile (`vprofile`)

Catalogue by category after this package: 43 trend, 46 momentum, 26 volatility, 25 volume, 43 statistics, 19 structure.

Every definition carries:
- the formula;
- the conventions that published references leave open (seeding, start-up bars, division by zero);
- the missing-data policy;
- limitations or repaint notes where relevant.

These are listed in [TECHNICAL_INDICATOR_INVENTORY.md](TECHNICAL_INDICATOR_INVENTORY.md).

## 4. Validation evidence

| Check | Result |
|---|---|
| TypeScript vs independent Python, complete data (10 datasets plus 3 non-default parameter runs = 13 per indicator) | **202/202 match** (all 81 new indicators within 1e-9 relative; 77 of them within 1e-12) |
| TA-Lib as a third reference | CFO added (TA-Lib `TSF` shifted one bar) and matches. TA-Lib implements none of the other new indicators. Totals 26 match, 9 mismatch, 2 converges, 1 null-diff; the existing entries are unchanged and their conventions are explained in the report. |
| Missing-data policy dataset (reported separately, not part of cross-validation) | New: 66 match, 15 differ (`dss`, `dti`, `pgo`, `pmo`, `rwi`, `smi`, `twiggs`, `volratio`, `volstop` differ after the gap; `pfe`, `pzo`, `squeeze`, `thermometer`, `trendscore`, `vzo` differ in which bars have values). All are EMA/ATR-smoothed, the same class as the existing 34 differences. The cause is also the same: rows of nulls inside a series, which the TypeScript engine does not define, because charts never contain absent bars. Existing results are unchanged. |
| Streaming equivalence (TS) | Every native indicator, the 81 new ones included: incremental append and live-bar replace equal the full recalculation (`tests/xchart-catalog.test.ts`) |
| Registry | 202 entries, unique names, complete metadata, every one `cross-validated` (`tests/test_indicators.py`) |
| Contract test and engine verification (CI steps, run locally) | Client, router and engine agree; 22/22 verification checks pass; `/v1/indicators` reports 202, all cross-validated |

Full tables: [FINANCIAL_VALIDATION_REPORT.md](FINANCIAL_VALIDATION_REPORT.md) (generated from measured results).

### Validation-tool fix

`validation/compare.py` scales differences by the median magnitude of the reference series, with a floor of 1e-12. On `trend_down` and `intraday_5m`, the Trend Intensity Index (0–100) is exactly 0 on 58–77% of bars. Its median is therefore 0, and a 1.3e-11 absolute difference, coming from different summation orders, was reported as 12.7 "relative".

When the median is zero, the scale now falls back to the median of the non-zero magnitudes. This changes nothing for series whose median is non-zero, so all 121 existing results are identical. It is a correction to the measurement, not a looser tolerance: REL_TOL stays 1e-6.

## 5. Chart patterns

Added to `app/patterns/chart.py`, on the existing swing machinery:

| Pattern | Rule |
|---|---|
| Cup and handle / inverted cup and handle | Swings rim → base → rim → handle. Rims within 2 × tolerance; depth ≥ `min_depth_pct` and ≤ 50%. **Curvature test**: closes between the rims fit a parabola opening the right way with R² ≥ 0.6, a turning point in the middle half of the base, and ≥ 40% of bars in the third of the range nearest the extreme (a parabola has about 58% there, a V about 33%). Base ≥ 15 bars. The handle retraces ≤ 50% of the cup and lasts ≤ half the cup. Confirmation is a close beyond the right rim; invalidation is the handle extreme; the target is a measured move of the cup depth. |
| Rounding bottom / rounding top | The same rounded base without the handle requirement, reported when the right rim is confirmed. A cup and handle is a rounding base followed by a handle, so both are reported for one formation, at their own confirmation bars. |
| Broadening formation | Two higher highs and two lower lows with an expanding range (end width > 1.2 × start width). Bidirectional, like the rectangle: the boundary that breaks first sets the direction. |

Tests (`tests/test_patterns.py`):
- a constructed cup is detected and confirmed, with the handle retracement and curvature reported;
- a **V-shaped base with the same rims and depth is rejected**;
- the inverted cup is detected;
- the broadening formation breaks to the side that breaks first;
- truncation tests show that each cup and rounding detection exists at its detection bar, and does **not** exist one bar earlier (no look-ahead).

The existing truncation tests on three datasets still pass.

## 6. Status by requirement

| Requirement | Status | Note |
|---|---|---|
| ≥ 200 distinct indicators in both engines | VALIDATED | 202; CI cross-validation |
| Remaining chart patterns (cup and handle; additions) | VALIDATED | Rule and shape tests; no-look-ahead tests |
| Deployment and production use | BLOCKED | Quant engine not deployed (Package 1 owner actions) |
| Operational verification | NOT STARTED | After deployment |

Register entries updated (evidence and reconciliation, statuses unchanged at IN_PROGRESS): TA-002, TA-004, FV-004.

## 7. Tests run

| Suite | Result |
|---|---|
| `npm test` (TypeScript, no database) | 405 pass, 0 fail, 19 skipped (database tests) |
| `pytest` (quant engine) | 472 pass, 0 fail |
| ruff, ruff format, mypy (strict) | clean |
| `validation.compare --summary --check`, `export_openapi --check`, `gen-types --check` | pass |
| Contract test and `verify-engine` against a local engine | pass; 22/22 |

## 8. Parameter limits (review findings)

The automated review found two parameter combinations that the published bounds allowed but the formulas cannot support. Both are now enforced in both engines:

- **Variance Ratio:** `q` must be smaller than `length`. With `q` ≥ `length` the window holds no two q-bar returns.
- **Band-pass filter:** `bandwidth` must be smaller than `length` ÷ 4. Outside that range the recursion is unstable and diverges.

The Dynamic Momentum Index's `min` may not exceed `max`.

How it is enforced:
- The Python API rejects these combinations (`resolve_params`).
- Both formulas return no value for an impossible horizon or an unstable filter, and treat a reversed DMI range as swapped, so the engines agree even when called directly.
- Tests cover this in both engines.

After the review, every new indicator was also run in both engines at its minimum and at its maximum parameters: 162 combinations on the `volatile` dataset.

Five indicators need two bars by definition, but published a minimum length of 1. At length 1 a deviation from a 1-bar average is zero, so only rounding noise is left. Their minimum is now 2: TII, Disparity, PGO, Squeeze (a one-bar regression is undefined), and VPCI (both lengths).

After that change, all 162 combinations agree. Calmar and Martin at 1,000,000 periods per year agree value by value to within 6e-16, although their values reach 1e305.

### Unchanged prices (review findings 4–6, and a sweep)

The same noise appeared at lengths of 2 or more whenever closes stayed unchanged. A price such as 100.1 has no exact binary form, so running sums leave residue of about 1e-14 where the exact spread is 0. Several indicators then divided that residue by itself and reported a full-strength reading. For example, TII read 0 or 100 instead of 50, and Reflex and Trendflex swung between −1 and +1.

Codex reported TII, K-ratio, and Reflex/Trendflex. We then ran every indicator, in both engines, on constant prices at 100.1 and 37.7, and compared the results with 128. Sums of 128 are exact, so that level shows each indicator's true degenerate value. The sweep found the same defect in indicators that existed before this package: Bollinger %B, CCI, z-score, skewness, kurtosis and R². It also found it in HiLo.

A second sweep used decimal prices with flat runs between moves. It found two more defects:
- **Volume profile:** the rounded typical price of a flat bar falls a hair below the window low. Its bin index was −1, so Python raised an error and TypeScript silently dropped that bar's volume. The index is now clamped.
- **DYMOI:** the engines chose different RSI lengths on flat runs.

The fix is one rule, shared by both engines: a spread smaller than 1e-9 of its price scale counts as zero (`FLAT_TOL` and `negligible()` in `lib/ta/indicators.ts` and in `formulas.py`). Real price moves are at least six orders of magnitude larger, so results on the validation datasets are unchanged (202 of 202 still match). With this rule each indicator's documented degenerate value now holds:

| Value on unchanged prices | Indicators |
|---|---|
| No value | %B, z-score, skewness, kurtosis, R², K-ratio, HiLo |
| 0 | CCI, Reflex, Trendflex |
| 50 | TII, DYMOI |
| The price itself | Volume profile POC |

Tests in both engines pin these values, and the volume-profile test fails without the clamp.

### Non-positive prices (review finding 7)

A close of 0 made returns infinite. Entropy then failed with a 500. PMO answered 200, but because ∞ serialises as null it was blank for the rest of the series. A sweep found seven other outputs that went infinite and nine cross-engine disagreements on such a series.

Indicators are defined on positive prices, so the boundary now refuses these requests with a 400 `invalid_request` that names the column and the bar:
- open, high, low, close or benchmark ≤ 0;
- volume < 0 (a volume of 0 is valid).

The candlestick and chart-pattern endpoints apply the same check. The TypeScript router enforces the same rule, so both engines refuse the same requests. Missing bars (`null`) still follow the missing-data policy. Entropy also returns no value for a window that is not finite, as a defence in depth.

### Unstable smoothing (review finding 8)

PMO's custom smoothing uses α = 2/n. At n = 1, α = 2 puts a pole at −1. On closes alternating within 1%, PMO reached about ±5 million in both engines. The minimum of `first` and `second` is now 2. The signal line uses the standard 2/(n + 1), so 1 stays valid there.

A stability sweep then ran every indicator at each parameter's minimum, and at all minimums together, on alternating and random-walk prices. It flagged any output that keeps growing. After this change, nothing is flagged.

## 9. Performance note

Most new Python formulas are vectorised or O(n·window). On 20,000 bars, all 81 together take about 7 s. The slowest is Tail Ratio, at about 1 s, because it sorts per window. Spearman was vectorised in this package (2.07 s → 0.04 s). Further work (per-window percentile sorts, Fibonacci levels in one pass) belongs to Package 5 (routing, caching and performance).

## 10. Next

Package 3 (4.1A.3B): statistics, econometrics, volatility models and regimes. Package 1 owner actions remain outstanding (Google Cloud project or alternative host, repository and Vercel variables, migration 008); deployment of everything above depends on them.
