# XChart Pro — Manual pattern drawing tools (Phase 4.1B.08)

This document covers the six manual pattern tools:
- Code: `lib/xchart-pro/tools/patterns.ts`.
- Alerts: `lib/xchart-pro/alerts.ts` (`evaluatePatternAlert`).
- Tests: `tests/xchart-pro-patterns.test.ts`.

> **What these tools are, and what they are not**
> - They draw **the user's anchors** and **measure** them: leg ratios in price and time, whether the legs alternate, and how the ratios compare with conventional definitions.
> - A label such as "ratios within the Gartley definition" is a **geometric classification** of what was drawn.
> - It is not an automatic detection, a trading signal, a target that will be reached, or a probability.
> - Automatic chart-pattern and harmonic detection belong to B.18.

## 1. Conventions

- **Ratio of legs:** |b − a| / |d − c|, the same in price and time. It is unchanged by price translation, price scaling, mirroring (bullish ↔ bearish) and time shifts. The tests check this on 300 random patterns.
- **Alternation:** each anchor must be a turning point, so consecutive legs change direction. When they don't, the tool says so and classifies nothing.
- **Tolerance:** the style key `tolerance` (0–0.5, default 0.05) widens each published range relative to its value.
  - It is a drawing setting, validated by the engine and saved with the drawing.
  - A 1e-9 floor keeps point ratios (such as 0.618) robust to floating-point rounding.
- **Bar–price lines:** the neckline and triangle boundaries are straight lines in (bar index, price).
  - They are sampled through the pane's price scale, so they keep their meaning on zoom and on log scales.
  - The alerts evaluate the same formula, so they fire exactly where the line is drawn.

## 2. Harmonic ratio definitions (XABCD)

The ratios measured are:
- AB/XA: B's retracement of XA.
- BC/AB: C's retracement of AB.
- CD/BC: CD's extension of BC.
- AD/XA: D relative to XA (below 1 a retracement, above 1 an extension).

| Definition | AB/XA | BC/AB | CD/BC | AD/XA |
|---|---|---|---|---|
| Gartley | 0.618 | 0.382–0.886 | 1.13–1.618 | 0.786 |
| Bat | 0.382–0.5 | 0.382–0.886 | 1.618–2.618 | 0.886 |
| Butterfly | 0.786 | 0.382–0.886 | 1.618–2.24 | 1.27–1.618 |
| Crab | 0.382–0.618 | 0.382–0.886 | 2.24–3.618 | 1.618 |
| Deep Crab | 0.886 | 0.382–0.886 | 2.0–3.618 | 1.618 |

These are the conventional numbers from the harmonic-pattern literature. They are summarised as numeric ranges, and no explanatory text is reproduced.

- **CD/BC is not independent:** it follows from the other three ratios. The tests therefore grid-search each definition's AB, BC and AD ranges, and confirm two things:
  - every definition is internally consistent: some constructions land inside its own CD range;
  - each such construction is classified as that definition.
- **Overlap:** several definitions can match at once (for example Crab and Deep Crab near 0.886). The tool then lists all of them.

## 3. Other patterns

| Tool | Anchors | Measured | Definition compared |
|---|---|---|---|
| Cypher | X, A, B, C, D | AB/XA, XC/XA, D's retracement of XC; C must lie beyond A | AB 0.382–0.618, XC 1.272–1.414, D 0.786 of XC |
| ABCD | A, B, C, D | BC/AB, CD/BC, CD/AB in price and in time | BC 0.382–0.886, CD/BC 1.13–2.618. "AB = CD" when CD/AB ≈ 1, 1.272 or 1.618 |
| Three drives | X, 1, A, 2, B, 3 | Corrections as retracements of the prior drive, drives as extensions of the prior correction, successive extremes, time ratio (longest ÷ shortest drive) | Corrections 0.618–0.786, drives 1.272–1.618 |
| Head and shoulders | start, LS, neck 1, head, neck 2, RS, end | Top or inverse, height, shoulder asymmetry, time symmetry, neckline slope, measured move | See below |
| Triangle | A, B, C, D | Upper and lower boundaries, kind, apex | See below |

**Head and shoulders.**
- **Top:** the head is above both shoulders, and both shoulders are above both neckline points. **Inverse** mirrors this. Anything else is labelled *invalid*, with the reason.
- **Height:** the head's distance from the neckline at the head's bar.
- **Measured move:** the neckline at the end anchor, minus the height for a top or plus it for an inverse. It is drawn as "Measured move (convention)": a textbook construction, not a forecast.
- **Shoulder asymmetry:** the difference between the shoulders' distances from the neckline, divided by the height (0 = symmetric).
- **Time symmetry:** bars from head to RS ÷ bars from LS to head.

**Triangle.**
- **Boundaries:** the upper boundary joins the pair (A, C) or (B, D) with the higher mean price, and the lower boundary the other pair.
- **Flat side:** a side is flat when it moves less than 10% of the opening height over the pattern's span.

| Kind | Rule |
|---|---|
| Expanding | The boundaries diverge |
| Ascending | Flat top, sloped bottom |
| Descending | Flat bottom, sloped top |
| Rising wedge | Both boundaries rise |
| Falling wedge | Both boundaries fall |
| Symmetrical | Otherwise |

- **Apex:** where the boundaries meet (converging only). With extension on, the boundaries are drawn to the apex.
- **Verification:** the apex is checked by bisection in the tests.

## 4. Alerts

| Tool | Events |
|---|---|
| Head and shoulders | `cross-up` / `cross-down`: closes crossing the neckline |
| Triangle | `breakout`: closes through the upper boundary. `breakdown`: closes through the lower one |

Both are evaluated only within the drawn span: anchor to anchor, or to the apex or right edge when extended.

## 5. Counting

| Change | Detail |
|---|---|
| +6 manual drawing tools | XABCD, Cypher, ABCD, three drives, head and shoulders, triangle pattern |
| Not counted as tools | The five harmonic definitions: XABCD classification options, not separate tools |
| Not counted at all | Tolerance presets and colours |
| Automatic analytical tools | None added (automatic detection is B.18) |
