# XChart multi-AI microstructure analysis (Phase 4.1B B.49)

Status: implemented and tested. It uses the shared B.29 consensus engine, which is the shared layer planned for Phase 4.1G-O. No provider is activated by this package. Only providers the server environment already configures take part, and DeepSeek, Grok and Mistral still have no adapter.

## What it does

The Footprint panel (B.36) now has a **Multi-AI** view. After the user loads their own trades CSV or a TradestXPro recording, they can click **Send summary to configured AI providers**. The steps are:

1. **The browser builds a compact summary** with `lib/intelligence/microstructure/payload.ts`. It holds per-bar aggregates of the last 240 bars or fewer:
   - bar times and OHLC;
   - bid, ask and unknown-side volume;
   - the running-delta range and the point of control;
   - stacked-imbalance counts and the event count;
   - whether each bar is final.

   No individual trade, price-level cell or order-book snapshot is sent.
2. **The server re-checks every bar** in `POST /api/intelligence/microstructure`:
   - all values are finite;
   - bars are in time order without overlap;
   - `volume = bid + ask + unknown`;
   - prices lie inside the bar range;
   - the delta range contains the bar delta.

   A tampered or malformed summary is refused.
3. **The server recomputes the facts itself** (`microstructureFacts`, version `xmicro-facts-1`). It uses completed bars only and excludes forming bars, which it counts. The facts are:
   - delta and delta % of known-side volume;
   - known-side share;
   - per-IST-session delta and CVD high and low (CVD resets each session);
   - a causal delta z-score per bar (the 20 previous bars only);
   - divergent bars (an up bar with negative delta, or a down bar with positive delta);
   - stacked-imbalance bars;
   - at most 12 notable bars, each with an evidence id: `summary`, `session-YYYY-MM-DD` or `bar-N`.

   All numbers are rounded to 2 dp so a model can quote them exactly.
4. **Every configured provider independently reads the identical rendered prompt** (`xchart.microstructure@1`). The SHA-256 hash of that prompt is shown. Each answer has:
   - a reading: `buy-side`, `sell-side`, `two-sided` or `insufficient`;
   - a grounded summary;
   - at most four observations;
   - the fact ids it rests on.

   There is no confidence or probability field.
5. **Each answer must pass these checks or the member abstains:**
   - the schema;
   - cited ids exist;
   - every number is in the facts (B.29 grounding);
   - no forbidden certainty or probability claims;
   - no **participant-identity claims**. The terms checked are institutions, smart money, whales, big players, operators, insiders, dealer positioning, market makers buying or selling, spoofing, icebergs, manipulation, and FII/DII. A directly negated mention ("does not identify institutions") is allowed, because aggressor-side data carries no participant identity.
6. **Readings are counted, not merged.** The result is unanimous, majority (with the dissent named), split, single or none. A **deterministic rule reading** is shown beside the AI readings and is never counted as an AI opinion. Its rule: delta % ≥ +10 is buy-side, ≤ −10 is sell-side, anything between is two-sided, and the reading is insufficient below 50% known side.

## Governance

| Rule | How it is met |
|---|---|
| Identical validated snapshot | Every member gets the same rendered message; its hash is returned and stored. |
| AI interprets, does not invent | The server computes all values. Ungrounded numbers make the member abstain. |
| Preserve disagreement | The B.29 `compareCategorical` counts answers; the dissent is named; nothing is averaged. |
| No arbitrary confidence | The schema has no confidence or probability field. |
| No participant claims | `participantClaims` rejects the answer, and the prompt explains why. |
| Approximation disclosed | The snapshot basis is flagged in the facts, the grounding limitations, the prompt and the UI. |
| Paid providers | Nothing is activated. The roster shows each provider as configured, not configured, or no adapter. |
| Data rights | The UI warns that a data provider's terms may limit sharing derived data, and the facts say the data is user-supplied and unverified. |
| Abuse limits | MARKET_ANALYTICS flag, RESEARCH gate, the shared `consensus` rate limit (4 per window), a 200 kB body cap and a 240-bar cap. |
| Audit | `ai_analyses` stores kind `microstructure`, the snapshot hash, versions, and each member's reading, status and reason. |
| No code execution | Answers are text only, and nothing a model writes is executed. |

## Limits

- The reading describes past aggressor balance in the user's file. It is not a forecast or a trade signal.
- The order-book reading (Depth of Market → Analysis) was added in B.50; see `XCHART_MICROSTRUCTURE_ACCEPTANCE.md`.
- Provider answers vary by model and over time. Tests use scripted providers only, and no real provider answer was recorded for this package.

## Tests

`tests/xchart-pro-microstructure-ai.test.ts` has 7 tests:

- the payload holds aggregates only and passes validation;
- tampered bars are refused and the instrument text is sanitised;
- facts are recomputed on the server, are causal, use final bars only, and the rule reading follows its thresholds;
- the grounding envelope and schema have no confidence field;
- the checks catch unknown ids, ungrounded numbers and participant claims;
- consensus gives every member the identical hash, a split is preserved, and a failure abstains;
- the route is gated, and the UI sends only on an explicit click with a disclosure.
