# XChart PRO: XPortfolio Risk Manager methodology (B.65)

| | |
|---|---|
| **Module** | `lib/xchart-pro/risk/portfolio.ts` (version `xportfolio-risk-1`) |
| **UI** | `components/chart/pro/xportfolio-risk-panel.tsx`. Open it from the bottom panel → Portfolio Risk (action `portfolio-risk`) or Trade Journal (`trade-journal`), or from the Portfolio Risk layout preset. |
| **Tests** | `tests/xchart-pro-xportfolio-risk.test.ts` |
| **Reference** | `services/quant-engine/validation/xportfolio_risk.py` writes `tests/fixtures/xportfolio-risk-reference.json` |

XPortfolio Risk Manager is an original, **monitoring-only** risk view.

- It never places, changes or blocks an order.
- Limits are shown as breaches inside the panel.
- It does not use a broker connection.

## Positions

- **Paper account.** Positions come from the user's paper account (`GET /api/intelligence/paper`), when paper trading is enabled. This can be switched off in the panel.
- **Manual holdings.** The user can also add NSE equity holdings by hand (symbol and signed quantity). These are stored in this browser only (`txp.xpro.portfolioManual.v1`) and validated on load.
- **Instruments:**

| Instrument | Exposure | Returns |
|---|---|---|
| Equity `NSE:X` | quantity × mark | its own daily closes |
| Future `FUT:U:date` | quantity × futures mark | the underlying's daily closes (basis changes ignored) |
| Option `OPT:…` | listed with its market value | not used: options are non-linear and are left out of the return-based figures (their Greeks are in XGamma Institutional, B.64) |

Positions without a current price, or with fewer than 31 daily closes, are listed with the reason and left out. The value left out is shown.

## Definitions

These are the quant engine's own definitions (`app/derivatives/risk.py`, `var_es`). Losses are shown as positive rupees, and every figure is for a one-day horizon.

- **Returns.** Simple close-to-close returns r_i,t over the last `window` sessions (60, 120, 250 or 500) that all included positions have in common. Dates are IST session dates.
- **Exposure.** e_i = quantity × mark, with longs positive and shorts negative.
  - Gross is Σ|e|, net is Σe.
  - Concentration is the largest |e_i| ÷ gross, and the effective number of positions is 1 ÷ Σ share².
- **Daily P&L.** P&L_t = Σ_i e_i · r_i,t. This replays the sample's moves on today's positions (historical simulation).
- **Historical VaR and ES.** VaR = −q_α of the P&L, using the linear-interpolation empirical quantile (NumPy's default). ES = −mean(P&L ≤ q_α). This is computed for α = 5% and 1% (95% and 99%).
- **Parametric normal VaR and ES.** VaR = −(μ + σ·z_α) and ES = −(μ − σ·φ(z_α)/α), with σ the sample standard deviation (ddof 1).
  - z_α comes from an inverse normal: Acklam's approximation refined by Halley steps on the platform's double-precision normal CDF (`lib/options/bs.ts`).
- **Covariance and correlation.** Sample covariance (ddof 1) of the daily returns.
  - **Risk contribution (Euler):** e_i·(Σe)_i ÷ eᵀΣe. The contributions add up to 100%, and a hedge can be negative.
  - **Diversification:** the actual P&L σ is shown beside two reference cases: the σ if every correlation were +1 (|Σ e_i σ_i|; long and short legs then offset fully, so it can be smaller) and if every correlation were 0 (√Σ(e_i σ_i)²). The three most correlated pairs are listed.
- **Stress tests.**
  - Every included price moves ±5% or ±10% (linear: net × shock).
  - The worst day in the sample is replayed.
  - The P&L moves two daily standard deviations against the portfolio.

These figures describe the past sample. They are not forecasts, and not probabilities of loss.

## Limits

The user can set limits, stored in this browser (`txp.xpro.riskLimits.v1`) and validated:

- gross exposure (₹);
- largest position share (%);
- historical 1-day VaR 95% (₹);
- loss if every price falls 10% (₹);
- correlation between two positions (ρ).

`checkLimits` reports a **breach** at or above a limit, and **near limit** at 90% of it. Nothing else happens: no order is blocked, changed or placed.

## Trade journal

`journalSummary` describes the latest 100 paper fills returned by the paper account:

- the number of fills and of closing fills (fills that realised P&L);
- wins and losses among the closing fills;
- realised P&L and costs;
- the average winning and losing close;
- totals by instrument.

These are counts of past simulated fills, not a hit rate, a probability or a forecast.

## Reference check

The fixture is built from four seeded synthetic assets: correlated log-normal closes over 320 sessions, one stress day, and one asset with missing sessions. The book is long/short.

The Python reference computes:

- historical and parametric VaR and ES with the engine's `var_es`, on P&L as a fraction of gross, scaled back to rupees;
- the sample covariance, correlations and Euler contributions with NumPy.

The TypeScript module reproduces them to a relative error below 1e-9. All test data is synthetic, not production measurements.

## Tests (summary)

1. **Agreement with the engine.** VaR, ES, P&L σ, contributions, correlations and the worst day match the engine and NumPy reference. Contributions sum to 1, and the most correlated pair is found.
2. **Helpers.** The NumPy-style quantile and the inverse normal are correct.
3. **Exclusions and history.**
   - Options, positions without a price, and positions with too little history are excluded with reasons, and the excluded value is reported.
   - Exclusions do not change the figures.
   - Truncated history uses only bars up to the cut.
   - Too little common history, no positions, too many positions and a bad window are refused.
4. **Limits and menus.** Breach and near states are correct, the uniform stress is linear in net exposure, limit input is validated, and paper instruments map to holdings. The notes say monitoring only and not forecasts. The Portfolio Risk tab and layout preset are active.
5. **Journal.** Closing fills, wins, losses, totals and per-instrument figures are correct. The Trade Journal tab is active.

## Limits of the method

- One-day horizon only. No √h scaling is offered, because volatility clustering makes it understate risk.
- Historical figures are bounded by the window's worst days. A calm window understates tail risk.
- Futures ignore basis, and options are excluded from the return-based figures.
- Paper positions use end-of-day marks. The paper account does not simulate margin.
- This is a research tool only, not investment advice.
