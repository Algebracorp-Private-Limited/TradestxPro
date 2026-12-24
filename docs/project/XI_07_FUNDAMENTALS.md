# XI.07 — Fundamental and valuation intelligence

Owner-only, research only. Page: `/agent/xintelligence/fundamentals?symbol=`. API: `GET /api/agent/xintelligence/fundamentals?symbol=` (`adminHandler`). The XI.04 Equity agent adds the valuation scenarios as evidence. The existing Investment AI page (`/ai-intelligence/investment`) is kept and now shares the loader.

## Audit: what was reused

| Need | Existing | Use |
|---|---|---|
| Statements, ratios (growth, margins, EPS, ROE, ROCE, ROIC, D/E, interest coverage, FCF, working capital, accruals) | `fundamentals/analysis.ts` `quality` | every ratio, per period |
| Multiples (P/E, P/B, EV/EBITDA, EV/Sales, PEG, FCF and dividend yield) | `multiples` | valuation now, peers, own history |
| Two-stage DCF with bear/base/bull growth, reverse DCF | `analyzeInvestment` | the DCF method, unchanged |
| Imported statements (`txp-fundamentals` v1), point-in-time `periodsKnownAt` | `fundamentals/dataset.ts`, `store.ts` (migration 003) | data; no new table |
| Technical research | XI.06 investment profile | timing only |
| Verification | XI.04 `verify` | blocks stale or synthetic inputs |

New: the dataset accepts optional FII/DII/public holdings, a shareholding history and imported corporate announcements (validated; older datasets still load). There is still no live fundamentals or announcements feed.

## Valuation methods

| Method | Family | Applies when | Bear / base / bull |
|---|---|---|---|
| DCF (two-stage FCFF) | intrinsic | free cash flow positive | growth: base = 3-year revenue CAGR (cap 20%), bear −6 pts, bull +5 pts |
| Cash-flow capitalisation | intrinsic | FCF positive and above net debt | perpetual growth: terminal −1 / ±0 / +1 pt |
| Dividend discount (Gordon) | intrinsic | dividends in each of the last 3 years, payout 30–90% | growth: ROE × retention (capped), −2 / ±0 / +1 pt |
| P/E, P/B, EV/EBITDA vs peers | relative | at least 3 peers with a positive multiple | 25th / median / 75th percentile |
| P/E, P/B, EV/EBITDA vs own history | relative | at least 3 past period ends with a close | 25th / median / 75th percentile |

A scenario takes the median of each family, then averages the families present, so correlated methods (the DCF and cash-flow capitalisation share a cash flow; the three multiples share a market) do not outvote the others. At least 2 methods must apply; otherwise the page says the data is insufficient. The verdict compares the price with the base value: more than 15% below, within 15%, or more than 15% above. Values are research estimates, not price targets or probabilities.

## Combined with technical analysis

Fundamentals alone decide the thesis (supportive, mixed, unsupportive, insufficient). The XI.06 investment profile sets timing only: a qualified bearish setup makes timing "unfavourable" with "wait or stagger", and never changes the thesis. The thesis is invalidated only by its fundamental invalidation conditions. When verification blocks the inputs (stale or synthetic), the thesis is withheld and the figures stay visible.

## Point in time

Only statements published on or before the research date are read; announcements and shareholding after it are left out. Annual statements count as current for 15 months after publication.

## Limitations

- Statements come only from imported datasets; gaps are never estimated.
- Annual statements only; no quarterly results.
- Closes are not adjusted for splits or bonuses, which can distort historical multiples.
- Peers are the imported companies with the same industry tag.
- DCF and dividend values are sensitive to the assumptions shown.
