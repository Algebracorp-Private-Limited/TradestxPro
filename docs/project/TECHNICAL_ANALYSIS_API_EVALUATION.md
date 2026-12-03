# Technical-analysis API evaluation (4.1A.1.5, register DATA-010)

**Question:** should TradestXPro buy indicator calculations from an external technical-analysis API instead of computing them itself?

**Answer: no.** The in-house engines already cover the need, they are cross-validated in CI, and they compute on exactly the data the user sees. No subscription is needed or activated.

## What exists in-house

| Capability | Where | Validation |
|---|---|---|
| 121 distinct indicators | XChart SDK (TypeScript, charts) and the Python quant engine, sharing ids | TypeScript versus an independent Python implementation on 11 datasets, at default and non-default parameters; TA-Lib as a third reference for 37 indicators. CI fails on any mismatch. |
| 61 candlestick and 19 chart patterns | Python quant engine | Rule tests, plus no-look-ahead truncation tests |
| Option pricing, Greeks (including second order), IV, surface | TypeScript and Python | QuantLib 1.44 on 1,920 cases; the app's TypeScript on 2,400 |
| GARCH, VaR and ES | Python | `arch`; closed forms |

Details: `FINANCIAL_VALIDATION_REPORT.md`, `TECHNICAL_INDICATOR_INVENTORY.md`.

## Why an external API does not fit

| Criterion | External TA APIs (typical) | In-house |
|---|---|---|
| **Data it computes on** | The vendor's own market data, usually US equities, forex and crypto. Indian coverage varies. Values computed on different bars from the user's chart give different numbers. | The exact bars on the user's chart or in the scan |
| **Conventions** | Undocumented or vendor-specific: EMA seeding, Wilder versus SMA, flat-range handling | Documented per indicator and validated |
| **Latency and limits** | A network round trip per indicator, with per-minute call limits | Local, with no call limits; scans of hundreds of symbols |
| **Cost** | Per-call or tiered subscriptions | None beyond hosting |
| **Licensing** | Redistributing vendor data to app users may be restricted | No third-party data involved |
| **Failure mode** | An outage or plan change removes indicators | No external dependency; the Python engine has a TypeScript fallback (`QUANT_ENGINE_INTEGRATION.md`) |

## When to revisit

- **A required indicator family can't be implemented and validated in-house.** Examples are proprietary indicators, or ones that need data the app does not have.
- **A licensed data vendor bundles analytics computed on licensed data** (`MARKET_DATA_PROVIDER_EVALUATION.md` option B). Those values would then be compared against the in-house engine before use, as TA-Lib is today.

**The remaining gap to the 200-indicator target** is 79 indicators. The candidates listed in `TECHNICAL_INDICATOR_INVENTORY.md` are all implementable in-house.
