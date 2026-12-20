// Pure and client-safe: which NSE indices have a constituent list the terminal loads, and its file name.

// NSE publishes a constituent list per index at nsearchives.nseindia.com/content/indices/ind_<file>list.csv
export const CONSTITUENT_FILES: Record<string, string> = {
  "NIFTY 50": "nifty50", "NIFTY NEXT 50": "niftynext50", "NIFTY 100": "nifty100", "NIFTY 200": "nifty200", "NIFTY 500": "nifty500",
  "NIFTY BANK": "niftybank", "NIFTY IT": "niftyit", "NIFTY AUTO": "niftyauto", "NIFTY PHARMA": "niftypharma", "NIFTY FMCG": "niftyfmcg",
  "NIFTY METAL": "niftymetal", "NIFTY REALTY": "niftyrealty", "NIFTY ENERGY": "niftyenergy", "NIFTY PSU BANK": "niftypsubank",
  "NIFTY FINANCIAL SERVICES": "niftyfinance", "NIFTY MIDCAP 100": "niftymidcap100", "NIFTY SMALLCAP 100": "niftysmallcap100",
  "NIFTY MIDCAP 50": "niftymidcap50", "NIFTY SMALLCAP 50": "niftysmallcap50", "NIFTY MEDIA": "niftymedia", "NIFTY PRIVATE BANK": "nifty_privatebank",
  "NIFTY MIDCAP 150": "niftymidcap150", "NIFTY SMALLCAP 250": "niftysmallcap250", "NIFTY HEALTHCARE INDEX": "niftyhealthcare",
  "NIFTY CONSUMER DURABLES": "niftyconsumerdurables", "NIFTY OIL & GAS": "niftyoilgas",
  // NIFTY 500 + NIFTY MICROCAP 250: the widest NSE list with an industry for each member (the market terminal's sectors).
  "NIFTY TOTAL MARKET": "niftytotalmarket_", "NIFTY MICROCAP 250": "niftymicrocap250_",
};
