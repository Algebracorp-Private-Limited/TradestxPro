// Index lists for pickers, grouped as NSE does: broad market and sectoral. Keys match the
// constituent files in lib/constituents.ts (checked in tests/index-groups.test.ts).

export const BROAD_INDICES = [
  "NIFTY 50", "NIFTY NEXT 50", "NIFTY 100", "NIFTY 200", "NIFTY 500", "NIFTY MIDCAP 50", "NIFTY MIDCAP 100",
  "NIFTY MIDCAP 150", "NIFTY SMALLCAP 50", "NIFTY SMALLCAP 100", "NIFTY SMALLCAP 250", "SENSEX",
];

export const SECTORAL_INDICES = [
  "NIFTY BANK", "NIFTY PRIVATE BANK", "NIFTY PSU BANK", "NIFTY FINANCIAL SERVICES", "NIFTY IT", "NIFTY AUTO", "NIFTY PHARMA",
  "NIFTY HEALTHCARE INDEX", "NIFTY FMCG", "NIFTY CONSUMER DURABLES", "NIFTY METAL", "NIFTY ENERGY", "NIFTY OIL & GAS",
  "NIFTY REALTY", "NIFTY MEDIA",
];

/** Short display names: "NIFTY HEALTHCARE INDEX" -> "Nifty Healthcare". */
export const indexLabel = (k: string) =>
  k === "SENSEX" ? "BSE SENSEX" : k.replace(/ INDEX$/, "").toLowerCase().replace(/\b[a-z]/g, (c) => c.toUpperCase()).replace(/\bFmcg\b/, "FMCG").replace(/\bIt\b/, "IT").replace(/\bPsu\b/, "PSU");
