# Broker regression and owner-operated verification (4.1A.4.11)

Date: 2026-12-06.

**Automated status: VALIDATED in CI** (`tests/broker-regression.test.ts`, `tests/angel-market.test.ts`, `tests/dhan-auth.test.ts`, `tests/brokers.test.ts`).

**Live status: BLOCKED.** It needs the owner's own broker accounts. This environment cannot reach broker APIs, and must not hold credentials.

## 1. What the automated tests prove

| Fix | Regression test |
|---|---|
| **PR #35**: Angel One logs in directly with client ID, PIN and TOTP (`loginByPassword`), not the publisher redirect | Catalogue is form mode, with fields `apiKey` and `clientCode` (stored, encrypted) and `pin` and `totp` (never stored). The request body is normalised (upper-case client ID, digits-only PIN and TOTP). A missing field is named without echoing any value. The login path is exact. |
| **PR #37**: Angel One supplies quotes, option Greeks and depth; multi-broker fallback | Quote and Greek parsing, ≤50-token deduplicated batches, expiry and time formats (`angel-market.test.ts`). Angel One is in the quote order (Dhan, Angel One, ICICI) and the chart-history order. |
| **PR #38**: a refused data request no longer logs the user out | A 401/403 on a data endpoint keeps the session when the profile call still answers. The refusal is reported for that data only, with Angel One's reason. A failed or unreachable profile check means the session has expired. |
| All seven brokers | ICICI, Dhan, Kotak, Angel One, Zerodha, Upstox and FYERS are catalogued. No field whose name looks like a PIN, TOTP, OTP or password is ever stored. |

The pure parts of the Angel One login and refusal handling now live in `lib/brokers/angel-format.ts`. That lets them be tested without network access or server-only imports. Behaviour is unchanged.

## 2. Owner-operated verification

**Rules:**
- Do this yourself, in the production site, with your own accounts.
- Never paste passwords, PINs, TOTP codes, API secrets or tokens into chat, a PR, an issue or a log.
- Record only the outcome columns below.

**For each broker you hold an account with:**

1. **Brokers page → Connect.** Enter the fields the form asks for. Expected: the card shows **Connected** with your name or client ID.
2. **Quotes.** Open the option chain for NIFTY during market hours. Expected: LTP, OI and volume appear, and the source badge names the broker.
3. **Greeks.** Angel One only: Chain Intelligence shows IV and delta for listed strikes.
4. **Charts.** Open a contract chart. Expected: candles load. If the first broker refuses, the next connected broker serves them.
5. **Refusal handling.** If a card shows a warning, read it. It should name the refused data kind and keep the connection Connected.
6. **Expiry.** The next morning (session expiry), the card shows **Expired**, and reconnecting works.

**Where to look when something fails** (read-only; shows messages, not credentials):

```sql
SELECT broker, status, last_error, updated_at FROM broker_connections WHERE user_id = <your id>;
```

## 3. Result log (owner fills in)

| Date | Broker | Connect | Quotes | Greeks | Charts | Refusal kept session | Expiry → reconnect | Notes (no secrets) |
|---|---|---|---|---|---|---|---|---|
| | ICICI | | | n/a | | n/a | | |
| | Dhan | | | n/a | | n/a | | |
| | Kotak | | | n/a | | n/a | | |
| | Angel One | | | | | | | |
| | Zerodha | | | n/a | | n/a | | |
| | Upstox | | | n/a | | n/a | | |
| | FYERS | | | n/a | | n/a | | |
