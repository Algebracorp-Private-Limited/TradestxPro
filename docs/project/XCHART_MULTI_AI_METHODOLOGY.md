# XChart Multi-AI Intelligence — methodology (B.29)

Phase 4.1B package B.29 (cross-reference 4.1G-O). Spec §3.4 asks for independent analysis by several configured AI
providers on identical validated market snapshots, with disagreement preserved, AI interpreting deterministic
calculations rather than inventing values, and no paid provider activated without authorisation. B.03.13 asks that
AI drawings be validated declarative objects that cite their source evidence.

## 1. What already existed and what is new

| Existing (reused, not duplicated) | New in B.29 |
|---|---|
| `AIClient` (`lib/intelligence/ai-providers/client.ts`): rate limits, cache, retries, schema validation, caller checks, usage recording. It tries providers as a **fallback chain**: the first valid answer wins. | `lib/intelligence/ai-providers/consensus.ts`: the shared consensus engine. `runIndependent` gives each provider its own single-provider client, so every provider answers; `compareCategorical` counts answers; `consensusRoster` lists candidate providers. |
| `providerStatus` / `buildProviders` (`config.ts`): a provider is configured only with its key (and model where required). | `consensusMembers` builds one client per provider that `buildProviders` already configures. Nothing else can join. |
| Grounding (`validation/grounding.ts`): numbers in text must be in the facts; forbidden certainty and probability phrases. | `lib/intelligence/tradevision/consensus.ts`: chart prompt `xchart.consensus@1`, snapshot builder, evidence-id check, drawing grounding, drawing agreement. |
| Validated TradeVision spec and its route (`/api/intelligence/tradevision`). | `consensus=1` on the **same route** (no new route), behind the research gate and a new `consensus` rate limit (4 per minute per user). |
| B.03.13 AI drawing contract (`lib/xchart-pro/contracts/ai-drawing.ts`): declarative actions, code rejected, evidence required, no future evidence. | Accepted model proposals are converted by `aiActionToDrawing`; the user adds them as ordinary editable drawings. |

## 2. One snapshot, independent answers

1. The route builds the TradeVision spec from the deterministic engines and validates it with `validateChartSpec`, as
   it already did for B.28. Plan levels are withheld when actionable output is off, as before.
2. `consensusFacts(spec)` produces the snapshot: instrument, window, every element (series points omitted, ids
   kept), analytics, setup status, and the grounding envelope (freshness, provenance, limitations).
3. The prompt is rendered **once**. Every member receives that exact text and the same system instructions; the
   result carries `snapshotHash`, the SHA-256 of that text, so anyone can check that all readings came from one input.
4. Members run in parallel. No member sees another member's answer, and the prompt tells each it is one of several
   independent analysts.
5. Each answer goes through the same JSON schema, the same evidence-id check (every cited element id must exist) and
   the same numerical grounding check. An answer that fails, times out or is rate-limited makes that provider
   **abstain**, with the reason. The deterministic fallback is never counted as an AI reading.

## 3. Comparison, not merger

Each answer has a `reading` (`bullish`, `bearish`, `neutral` or `insufficient`): an interpretation of the computed
evidence, not a forecast. There is no confidence, probability or score field in the schema or the output (a test
checks the output for those words).

| Answering providers | Result |
|---|---|
| 0 | `none`: no AI reading to compare |
| 1 | `single`: one reading; consensus needs at least two |
| ≥2, all the same | `unanimous` |
| ≥2, one reading held by more than half | `majority`, with the dissenting providers named |
| otherwise | `split`, no majority |

Every provider's reading, summary and evidence ids are shown side by side. Counts are counts: providers are not
weighted and readings are not averaged.

## 4. AI drawings (B.03.13)

A provider may propose up to 4 actions from the subset that a TradeVision snapshot can anchor:

| Action | May cite elements with role | Prices |
|---|---|---|
| `draw-support-zone` | support, demand | low and high must each equal (±0.2%) a price of a cited element; high > low |
| `draw-resistance-zone` | resistance, supply | as above |
| `draw-entry` | entry | low = high = the cited plan element's price |
| `draw-stop` | stop, stop-area, invalidation | as above |
| `draw-target` | target | as above |

Entry, stop and target can only be drawn when the snapshot holds plan elements, that is, when actionable output is
enabled. The other seven B.03.13 actions are listed in `ACTIONS_NOT_OFFERED` with the reason: no validated pivot pair
(trendline, Fibonacci), no forecast engine output (forecast), not in this snapshot (volume and OI zones), or needs
data or an engine not yet built (liquidity: B.40; gamma: B.42). A test checks that every B.03.13 action is either
offered or listed.

An accepted proposal is converted by `aiActionToDrawing`: it rejects code-like content, needs evidence, and refuses
evidence after the last bar. The drawing's text starts `AI · <provider> · <cited element ids>`, so the drawing names
its source. Zones start at the earliest cited zone's start, or at the window start, and end at the last bar.
Overlapping proposals of the same action from different providers are grouped as "proposed by k of n". Nothing is
drawn until the user clicks **Add**; added drawings are ordinary drawings (editable, removable, undoable).

## 5. Providers and authorisation

| Provider (spec §3.4) | Status in this build |
|---|---|
| Claude | Adapter exists; takes part when `ANTHROPIC_API_KEY` is set (already used in production) |
| OpenAI, Gemini | Adapters exist; take part only when the key **and** the model variable are set and listed in `AI_PROVIDERS` |
| DeepSeek, Grok, Mistral | No adapter. Adding one, and enabling any paid provider, needs authorisation |

`AI_DISABLED=1` removes every member. With the current configuration a deployment that has only Claude configured
shows one reading, labelled `single`. That is the honest result until a second provider is authorised and configured.

## 6. Terminal

**AI Analysis → Multi-AI Consensus** (also in the right panel) opens a strip for NSE equities on the daily
timeframe with a time-based chart type, the same availability as TradeVision. It is hidden during replay before the
last bar. **Ask each configured AI** sends one request per symbol and horizon. The strip shows the agreement line,
one card per provider (model, cached or not, reading or abstention reason, summary, evidence ids, accepted drawings,
the number of rejected drawings with reasons on hover), the drawing agreement groups, the provider roster with the
reasons others are not taking part, the snapshot hash and the prompt version.

Each request is recorded through `recordAnalysis` (snapshot hash, prompt, agreement, and per-provider status, reading
and drawing counts). Token usage and cost go through the existing `ai_usage` recording for each provider.

## 7. Counts

B.29 adds no indicator, strategy, detector, manual drawing tool, automatic tool or operational overlay. AI drawings
are produced through the existing B.03.13 contract into existing drawing types.

## 8. Limitations

- With one configured provider, the feature produces a single reading, not a consensus.
- Readings interpret the engine's levels and zones only; the model sees no raw bars, news or order flow.
- The grounding check matches numbers and phrases. It cannot judge whether an interpretation is sensible.
- The point-and-ask AI drawing tool, saved research history and AI research reports remain planned (4.1G-O).
- Live provider calls were not exercised in CI; tests use scripted providers.
