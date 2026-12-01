// Parsing for the Equity Agent's Telegram commands. Pure; unit tested.

import { ParseError } from "../commands.ts";

export const num = (s: string | undefined, what: string) => {
  const v = Number(String(s ?? "").replace(/[#₹@,]/g, ""));
  if (!s || !Number.isFinite(v)) throw new ParseError(`Give ${what}`);
  return v;
};

export function parseStockBuy(text: string) {
  const toks = text.trim().split(/\s+/).slice(1);
  const symbol = (toks.shift() ?? "").toUpperCase().replace(/^NSE:/, "");
  if (!/^[A-Z0-9&-]{1,20}$/.test(symbol)) throw new ParseError("Usage: /stockbuy RELIANCE @1450 qty 10 [sl 1340] [t1 1650] [t2 1800] [12m]");
  const out: { symbol: string; price: number | null; qty: number | null; sl: number | null; t1: number | null; t2: number | null; horizon: "3m" | "12m" } =
    { symbol, price: null, qty: null, sl: null, t1: null, t2: null, horizon: "3m" };
  for (let i = 0; i < toks.length; i++) {
    const t = toks[i].toLowerCase();
    const next = () => num(toks[++i], `a number after ${t}`);
    if (t === "qty" || t === "q") out.qty = next();
    else if (/^x\d+$/.test(t)) out.qty = Number(t.slice(1));
    else if (t === "sl") out.sl = next();
    else if (t === "t1") out.t1 = next();
    else if (t === "t2") out.t2 = next();
    else if (t === "12m" || t === "1y" || t === "long") out.horizon = "12m";
    else if (t === "3m") out.horizon = "3m";
    else if (t.startsWith("@")) out.price = num(t, "the buy price");
    else if (/^[\d.,₹]+$/.test(t)) {
      if (out.price === null) out.price = num(t, "the buy price");
      else if (out.qty === null) out.qty = num(t, "the quantity");
    } else throw new ParseError(`Didn't understand "${toks[i]}". Usage: /stockbuy RELIANCE @1450 qty 10`);
  }
  if (!out.qty || !Number.isInteger(out.qty) || out.qty <= 0) throw new ParseError("Give the number of shares, e.g. qty 10");
  return out;
}
