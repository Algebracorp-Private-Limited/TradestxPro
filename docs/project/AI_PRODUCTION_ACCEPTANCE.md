# AI production acceptance (4.1A.4.10)

Date: 2026-12-06. **Status: IMPLEMENTED (harness, grounding checks); acceptance BLOCKED.** No paid run has been made. A run needs an agreed sample and spending cap from the owner. Mocked calls are not acceptance and none are reported as such here.

## 1. The earlier failure, rechecked

On 2026-11-30, `ai_usage` recorded 10 Claude calls for option-contract explanations. 9 were rejected after being billed (`invalid-output`, USD 0.43 in total).

**Root cause (PR #19):** the structured-output schema had its length limits removed before it was sent. The model therefore wrote answers that were too long, and the validator rejected them.

**Since then:**
- the limits are in the schema the model receives;
- length-only violations are trimmed deterministically and accepted, instead of being discarded and paid for again (`client.ts`, `repairLengths`).

**Regression test:** `tests/ai-acceptance.test.ts` replays that pattern. With 1 accepted and 9 schema rejections, the summary reports:
- acceptance 10%;
- USD 0.423 wasted;
- the verdict **FAIL**.

So the same production pattern cannot pass acceptance unnoticed.

**What is not yet known:** the acceptance rate on the current prompt versions. No production calls have been made since the fix and the grounding changes. That figure must be measured, not assumed.

## 2. What is measured

`lib/intelligence/ai-providers/acceptance.ts` `summarize()` works on real `ai_usage` rows, one per provider attempt. It reports per provider, model, prompt id and prompt version:

| Metric | Source |
|---|---|
| attempts, accepted, repaired (accepted after trimming), rejected, provider errors | `outcome`, `error` |
| rejection reasons, classified as schema, grounding:numbers, grounding:certainty, grounding:status, grounding:topic, unparseable, provider-error, other, plus 5 sample messages | `error` text written by `client.ts` |
| input and output tokens; cost; wasted cost (rejected after billing); calls with unknown price | `input_tokens`, `output_tokens`, `cost_usd` |
| latency p50, p95, max | `latency_ms` |
| fallback served (deterministic text shown instead), with reasons; cache hits | `provider = 'fallback' / 'cache'` rows |

Schema validation and grounding validation are therefore reported separately.

### Thresholds

`THRESHOLDS` sets the bar for a pass:
- at least 20 paid attempts;
- acceptance at least 90%;
- fallback no more than 10% of served requests (accepted provider answers, cache hits and fallbacks);
- p95 latency no more than 30 s per group.

These are proposed values for the owner to confirm.

## 3. How to measure

### Production usage (read-only, free)

```bash
node --experimental-strip-types scripts/ai/acceptance.ts report --database-url <url> --days 14 --out ai-acceptance.json
```

### Paid sample (only after agreement)

```bash
node --experimental-strip-types scripts/ai/acceptance.ts run --database-url <url> --symbols TCS,INFY,... --max-usd <cap> --confirm-paid --out ai-run.json
```

The paid run:
- builds each equity setup from the database's end-of-day bars, exactly as the Equity AI page does;
- sends one call per symbol to the first configured provider, with no retries and no cache;
- passes every answer through the same schema and grounding checks as production.

**The cap is hard:**
- Before each call, the worst case is reserved: an upper bound on the input plus the prompt's full output allowance, at the model's price. The input bound is the UTF-8 byte count of the whole request (system prompt, rendered facts and the response schema, which some providers append to the prompt) plus 2,000 tokens for provider scaffolding. A token never covers less than one byte, so this is a ceiling, not an estimate (corrected 2026-12-06; the first version divided characters by 3 and left out the schema).
- The call is not made if that would cross `--max-usd`.
- A model without a known price is never called.
- An attempt whose actual cost is unknown is charged at its worst case.

A cloud budget alert is not a cap. This check stops spending before it happens.

### Proposal for the owner to approve

Before any paid run, the owner should approve:
- **Sample:** 25 NIFTY 50 symbols, swing horizon, 1 call each, on the current production model.
- **Cap:** the owner's figure. At the configured price for `claude-opus-5-5` (USD 4 in / 20 out per million tokens), each call reserves about USD 0.05 (measured on a synthetic setup: input bound 5,498 tokens plus 1,500 output tokens), so 25 calls reserve about USD 1.30 and fit under USD 1.50. Actual spend is lower: the reservation is replaced by the measured cost after each call.

Nothing runs until the owner agrees both the sample and the cap.

## 4. Grounding (4.1A.4.9) applied to every prompt

**Deterministic calculations run first.** Each of the four prompts receives the verified facts plus a `grounding` envelope (`withGrounding`):
- instrument metadata;
- data freshness (freshness, as-of, source);
- provenance (engines and versions, including the prompt version);
- limitations (common and prompt-specific);
- risk constraints, or an explicit "not applicable" with the reason.

| Prompt | Version | Risk constraints given |
|---|---|---|
| equity.explain | 2 | sized quantity, planned risk, capital used, binding limit |
| options.contract | 2 | lot size, computed buy and sell status |
| investment.explain | 2 | not applicable (no position sized) |
| tradevision.annotate | 2 | not applicable (no position sized) |

**Answers are checked by `checkGrounded`.** An answer is rejected, and the deterministic fallback shown instead, when it:
- **cites a number** that is not in the facts (existing check);
- **makes a certainty or probability claim** (existing check);
- **upgrades a non-actionable status into a call to act.** For example, "strong buy" when the computed status is NO TRADE, AVOID, INSUFFICIENT DATA, WAIT or WATCHLIST.
- **discusses something absent from the facts:**
  - margin requirements;
  - probability of profit or win rate;
  - financial-statement figures;
  - historical returns;
  - specific Greek values.

**Tests:** `tests/ai-grounding.test.ts`.

### Limits of these checks

The topic checks use patterns. A paraphrase may slip past them, and an unusual wording of an allowed topic may be rejected. Rejections are visible in `ai_usage.error` as `grounding:topic` so their rate can be measured and the patterns tuned.

## 5. Status

| Item | Status |
|---|---|
| Grounding envelope and checks on all four prompts | IMPLEMENTED (tested) |
| Acceptance summary, classification, verdict, spending cap | IMPLEMENTED (tested) |
| Acceptance on the current prompt versions | **BLOCKED**: needs the agreed sample and cap, or 14 days of production usage after deployment |
