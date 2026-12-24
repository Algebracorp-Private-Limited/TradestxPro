# XI.15: multi-AI research review and verification

The review is an option on the XIntelligence page (`/agent/xintelligence`): tick **Independent AI review**. The API exposes it too: `POST /api/agent/xintelligence` with `"review": true`. Both are owner only.

## Audit

| Area | Found | Decision |
|---|---|---|
| Providers | `ai-providers/`: Anthropic, OpenAI and Gemini adapters. Each is configured by its key and model, and nothing activates without them. Rate limits, cache, retries, cost tracking (`ai_usage`), plus a deterministic fallback. | Reused unchanged. Credentials stay in the server environment. |
| Independent answers | B.29 `runIndependent` and `compareCategorical`. Every provider gets the identical prompt, and the answers are compared, never merged. A failing provider abstains. | Reused as the review engine. |
| Grounding | `validation/grounding.ts`: every number must be in the facts; certainty and probability claims are blocked, status upgrades are blocked, and topics the facts lack are rejected. | Reused. XI adds checks for contracts, chart patterns and blocked-view concurrence. |
| Cost | `SpendCap` and `inputTokenUpperBound`. | Reused as a per-review worst-case cap. |
| XI verification | The XI.04 Verification and Master agents handle contradictions, freshness and agreement counts deterministically. | Unchanged. The AI review sits beside them and cannot alter them. |

## What the AI does

The AI performs the seven tasks in the specification:
1. Interpretation.
2. Technical reasoning.
3. Strategy comparison.
4. Independent challenge.
5. Contradiction detection.
6. Risk review.
7. Final explanation.

It ends with a verdict of concur, challenge or insufficient.

The facts it receives are the agents' computed findings and the Master decision, nothing else. The deterministic engines remain the only source of prices, indicators, levels, Greeks, P&L, valuation, sizing and risk limits.

## What the AI must not do (enforced)

An answer is rejected, and that provider abstains, if it:
- cites a number that is not in the facts;
- names a derivative contract that is not in the facts;
- names a chart pattern that is not in the facts;
- states a probability of profit or a certainty;
- upgrades a non-actionable status;
- concurs with a view that has blockers.

The Master decision, its blockers and risk vetoes are never modified (`masterUnchanged`, tested).

## Selective use (cost and latency)

| Run | AI calls |
|---|---|
| No provider configured | None. The rules-based review is shown with the limitation. |
| Blocking data issue (stale, synthetic, invalid) | None. No AI call is made on blocked data. |
| No directional agent on real data | None. |
| Neutral or mixed view | One provider: interpretation, contradictions, risk, explanation. |
| Bullish or bearish view | Independent review by up to `XI_REVIEW_MAX_PROVIDERS` (default 2). |

`XI_REVIEW_CAP_USD` (default 0.5) caps each review's worst-case cost. A provider whose price is unknown, or whose cost would cross the cap, is skipped and listed. The rules-based review is always shown.

## Environment

The review uses the existing provider variables: `AI_PROVIDERS`, plus `ANTHROPIC_API_KEY`, `OPENAI_API_KEY` and `GEMINI_API_KEY` with their `AI_MODEL_*` settings. Two optional variables are new: `XI_REVIEW_MAX_PROVIDERS` and `XI_REVIEW_CAP_USD`.

## Limitations

- No AI key exists in this development environment. The provider path is verified with scripted mock providers; live answers need `ANTHROPIC_API_KEY` (owner action).
- Comparing independent verdicts needs two or more configured providers. With one, the panel shows a single reading.
