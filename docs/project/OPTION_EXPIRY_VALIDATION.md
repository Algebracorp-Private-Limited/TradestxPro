# Option expiry validation (OSC-03)

## Rules
- **Listed dates only.** Expiries come only from listed contracts: the bhavcopy `XpryDt` and the broker
  master `ExpiryDate`. No expiry is generated, and no expiry weekday is assumed. The picker shows a date's
  weekday only by formatting the listed date.
- **Scheduled versus actual expiry.** The bhavcopy carries both `XpryDt` (scheduled) and `FininstrmActlXpryDt`
  (actual, e.g. moved for a holiday). In the 18 Dec 2026 file they are equal on all 41,066 option rows.
  `XpryDt` is stored. If they ever differ, the actual date must be used; this is tracked as a test to add
  when such a file is observed.
- **Expired contracts.** Contracts with expiry before today (India) are excluded from screening and ranking,
  and the count is shown ("N expired contracts excluded"). On expiry day a contract is shown with "expires
  today".
- **"Nearest" and "Next".** These are resolved **per underlying** among live expiries (for example, a weekly
  index expiry and a monthly stock expiry). The picker labels them so, and every row shows the date it
  resolved to.
- **Specific date.** The picker lists every live listed date with its weekday, the indices that expire then,
  the number of stock underlyings, and the contract count. Choosing one filters to that exact date.
- **Month-end.** `monthLast` marks the last listed expiry of a calendar month for that underlying, derived from
  the listed dates rather than a weekday rule.
- **Days to expiry.** `dte` is calendar days from today (India) to the expiry date.

## Tests
`tests/option-screener-identity.test.ts`, with synthetic contracts in a scratch database, covers:
- the expired date excluded and counted;
- per-underlying nearest and next;
- an exact date;
- expiry-day `dte = 0`;
- `monthLast`;
- picker dates;
- the sanitiser rejecting non-listed keywords and malformed dates.

## Real-session check (18 Dec 2026 file, today = 19 Dec)
- NIFTY lists 18 expiries: 22 Dec, 29 Dec, 5 Jan, 12 Jan, 19 Jan …
- "Nearest" gives NIFTY 22 Dec and stocks 29 Dec.
- Every one of the top 300 rows in each preset is a distinct (symbol, expiry, strike, type).
