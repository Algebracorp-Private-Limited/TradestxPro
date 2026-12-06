# Quant engine application integration report (4.1A.4.5–4.8, 4.12)

Date: 2026-12-06. Package 6 (4.1A.4B).

**Status:** INTEGRATED and VALIDATED in CI and against a locally started engine. **Not DEPLOYED**: the engine is still undeployed, pending the Package 1 hosting decision.

**Rules followed:**
- Every integration is additive.
- Existing features (stock selection, multi-stock analysis, explanations, checklists, archive, charts, gates, chain analytics, Options Agent, contract comparison, Strategy AI, futures) are unchanged when the engine is off.
- No displayed value changes until the owner approves a calculation for primary mode.
- No new calculation engine was written. TypeScript and the existing Python engine stay the only two, and the router chooses between them.

## 1. Equity / Investment AI (4.5)

**`lib/intelligence/equity/quant-evidence.ts`** collects engine evidence beside the existing setup. It does not replace it.

| Evidence | Engine call | Content |
|---|---|---|
| Chart patterns | `patterns.chart` (existing `patternEvidence`) | recent forming and confirmed patterns with confirmation, invalidation and target |
| Statistical trend | `stats.regression` | log close on time over 120 sessions, HAC errors: annualised slope %, t, p, R² |
| Volatility and regime | `regime.statistical` | rv20 and rv60, percentile, level and direction, GARCH next and long-run, Markov state and probability, sessions since change point |
| Risk | `risk.var` | historical and parametric VaR and ES (95%, 1 day, last 500 returns) |
| Relative strength | local TypeScript | 60-session return vs NIFTY 50 |

**Bounds:**
- Each item is cached by data version.
- The whole collection is bounded at 4 s.
- An item the engine cannot provide is `available: false` with the reason, never estimated.

**Where it is used:**
- **Equity AI route.** The evidence is returned (`quant`), archived with the analysis and passed to the explanation prompt (`equity.explain` v2).
- **Equity AI page.** Shown in the *Quant evidence* card.
- **Regime engine.** Statistical evidence feeds the regime only when `regime.statistical` is approved for primary. Until then the classification is exactly as before.

## 2. Options and futures (4.6)

### Conventions

**`lib/options/conventions.ts`** is now the single source for:
- the risk-free rate (6.5%);
- calendar days per year (365);
- trading days per year (252);
- the NSE expiry time (15:30 IST);
- time to expiry.

It replaced the literals in 15 modules. The fixed verification fixtures in `lib/quant/verify.ts` keep their own inputs on purpose. This resolves finding **F-3** of the ownership matrix. All values were already equal, so nothing displayed changed.

### Strategy AI engine risk

**`lib/intelligence/strategy/engine-risk.ts`** and **`GET /api/intelligence/strategy/risk`** load on demand when a user opens a strategy. Legs are rebuilt on the server from the strategy id and are never taken from the request.

The panel shows:
- all 14 position Greeks, including the higher-order ones (vanna, volga, charm, speed, zomma, colour, veta, ultima, epsilon), with their units;
- delta-cash and gamma-cash;
- full-revaluation scenarios: spot −5…+5%, vol ±3 points, 0/1/3 days forward;
- the worst and best case.

**Access:** behind `RESEARCH` and the scenario rate limit. Entitlement is passed to the router.

### Agreement with TypeScript (local engine, `scripts/quant/contract-test.ts`)

| Check | Difference |
|---|---|
| Net delta | 0 |
| +2% full repricing | 1e-10 |

### Already integrated in Package 5

Chain pricing, contract advanced Greeks and futures analytics were already integrated. They now use the shared conventions.

### Open findings: owner decision needed (no displayed value changed)

- **F-1 (beta convention)**
  - **Recommendation:** the Equity Agent uses `betaCorr(…, 252)`.
  - **Effect:** stock betas on the Equity Agent change slightly.
- **F-2(b) (standard-deviation estimator)**
  - **Recommendation:** the sample form everywhere.
  - **Effect:** the 20-day realised volatility on the regime view changes by about 2.6%.

## 3. TradeVision analytical contract (4.7)

### Contract revision 1.1 (`lib/intelligence/tradevision/spec.ts`)

**New kinds and roles:**
- `series` element: precomputed indicator output on the main pane or its own pane, ≤2,000 points, ascending times inside the window, main-pane values inside the price band;
- level roles `confirmation` and `statistical`;
- zone role `pattern`.

**Provenance:** optional on every element, required on series. It records the engine, validation state and computation time.

**`Analytics` block, validated by `validateAnalytics`:**
- regime;
- volatility;
- risk;
- statistical trend;
- Greeks;
- payoff;
- the list of items that were unavailable, with reasons.

### Engine output in the contract (`quant-elements.ts`)

- Up to three engine chart patterns become markers plus confirmation, invalidation and target lines.
- They are anchored only on bars that are drawn.

### Rendering (`render.ts`)

- The renderer consumes every element kind: levels, zones, markers, registry indicators and series.
- The TradeVision page and the browser test share it.
- `tests/xchart-sdk-browser.test.ts` draws a spec with all kinds on the real XChart engine.

### Security

- Nothing in a spec is evaluated as code.
- Indicator ids must exist in the registry.
- AI-proposed levels must be prices already in the computed facts.

## 4. XChart indicator contract (4.8)

**Source:** `lib/xchart-sdk/indicators/contract.ts` builds the contract from the registry definitions themselves, so it cannot drift.

**Committed output:** `docs/project/xchart-indicator-contract.json`, checked in CI with `--check`.

**Each entry records:**
- id, name, category, description;
- parameters with bounds;
- inputs, outputs and output types;
- pane (overlay or separate);
- scale (price, bounded or unbounded, with range and levels);
- warm-up;
- TypeScript, Python, streaming and incremental availability;
- cross-engine validation status;
- XChart rendering support.

**Totals:**

| Measure | Count |
|---|---|
| Indicators | 203 |
| Implemented in Python | 202, all cross-validated "match" |
| TypeScript-only | 1 (`volume`) |
| Renderable | 203 |
| Overlays | 63 |
| Separate pane | 140 |

XChart remains the renderer. The engine only calculates.

## 5. Integration test coverage (4.12)

| Scenario | Where tested |
|---|---|
| TS-only (engine off) | `quant-router.test.ts` (off: nothing sent), `quant-integration-failures.test.ts`, `equity-quant-evidence.test.ts` |
| Shadow mode | `quant-router.test.ts`, `quant-shadow.test.ts` (agreement, mismatch, engine failure), `quant-cache.test.ts` (batch shadow) |
| Primary mode | `quant-router.test.ts` (auth headers, transient fallback, rejected input is an error), `quant-cache.test.ts` (policy) |
| Service unavailable | `quant-integration-failures.test.ts` (503, both modes) |
| Authentication failure | `quant-integration-failures.test.ts` (401; token never echoed) |
| Invalid response | `quant-integration-failures.test.ts` (wrong shape, non-JSON) |
| Discrepancy | `quant-shadow.test.ts`, `quant-router.test.ts` (shadow mismatches logged; implied-volatility values compared) |
| Timeout | `quant-integration-failures.test.ts` (feature budget), `equity-quant-evidence.test.ts` |
| Circuit breaker and recovery | `quant-integration-failures.test.ts` (paused, no calls), `quant-router.test.ts` (opens after 3, closes after 60 s) |
| Cache invalidation | `quant-cache.test.ts` (by instrument, by data version, LRU) |
| Stale data | `quant-cache.test.ts` (live results expire, labelled cached), `intelligence-core.test.ts` (freshness classes) |
| Missing data | `quant-integration-failures.test.ts` (no IV, short series), `quant-router.test.ts` (missing columns rejected) |
| Unauthorised user | `quant-integration-failures.test.ts` (unentitled, withdrawn), `app-browser.test.ts` (signed-out redirects, 3 browsers) |
| Broker isolation | `quant-cache.test.ts` (broker-derived results per user, never shared) |
| User-facing rendering | `xchart-sdk-browser.test.ts` (TradeVision spec through XChart), `app-browser.test.ts` |

**Not yet covered:**
- **Signed-in browser journeys** (Package 7, 5.7). These need a test account against a deployed database.
- **The deployed engine itself**, which needs Package 1.

## 6. Status summary

| Requirement | Status |
|---|---|
| 4.5 Equity / Investment AI | INTEGRATED (VALIDATED locally) → DEPLOYED blocked by Package 1 |
| 4.6 Options and futures | INTEGRATED (VALIDATED locally); F-1 and F-2(b) await the owner |
| 4.7 TradeVision contract | INTEGRATED (VALIDATED in browser) |
| 4.8 XChart contract | VALIDATED (CI check) |
| 4.12 Integration tests | VALIDATED (CI), except signed-in journeys and the deployed engine |
