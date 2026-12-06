// Derivatives conventions shared by every options and futures calculation in the app (4.1A.4.6).
// One place, so the option chain, Options Agent, contract analysis, Strategy AI, TradeVision scenarios,
// futures analytics and the Python engine requests all use the same numbers.
//
//   Risk-free rate   6.5% a year, continuously compounded (a stated assumption; see CALCULATION_OWNERSHIP_MATRIX F-3)
//   Time to expiry   calendar days to 15:30 IST (10:00 UTC) on the expiry date, divided by 365
//   Volatility       annualised decimals; implied volatility in % only where labelled "Pct"
//   σ-day            IV / √252 (one trading day's move), the market convention for expected moves (F-6)

export const RISK_FREE_RATE = 0.065;
export const CALENDAR_DAYS_PER_YEAR = 365;
export const TRADING_DAYS_PER_YEAR = 252;
/** NSE expiry instant: 15:30 IST = 10:00 UTC. */
export const EXPIRY_TIME_UTC = "10:00:00Z";

const DAY_MS = 86_400_000;
/** Calendar days to expiry (may be negative after expiry). */
export const daysToExpiryAt = (expiry: string, now: Date) => (Date.parse(`${expiry}T${EXPIRY_TIME_UTC}`) - now.getTime()) / DAY_MS;
/** Years to expiry (never negative). */
export const yearsToExpiryAt = (expiry: string, now: Date) => Math.max(0, daysToExpiryAt(expiry, now) / CALENDAR_DAYS_PER_YEAR);
