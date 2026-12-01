// Parsing for Telegram trade commands, e.g. "/bought NIFTY 25900 CE @70 qty 75". Pure; unit tested.
// Expiry and lot size are resolved later against the real contract list (lib/agent/service.ts).

export class ParseError extends Error {}

export type BoughtCmd = {
  symbol: string;
  strike: number;
  right: "CE" | "PE";
  entryPrice?: number;
  qty?: number;
  lots?: number;
  expiry?: string; // YYYY-MM-DD as typed (snapped to a real expiry later)
  style: "intraday" | "positional";
  stopLoss?: number;
  target1?: number;
  target2?: number;
  underlyingStop?: number;
};

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const num = (s: string) => {
  const v = Number(s.replace(/,/g, "").replace(/^[@₹]/, ""));
  if (!Number.isFinite(v)) throw new ParseError(`'${s}' is not a number`);
  return v;
};
const iso = (y: number, m: number, d: number) => `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;

export function parseExpiry(s: string, today: string): string {
  const t = s.toLowerCase().trim();
  let m: RegExpMatchArray | null;
  if ((m = t.match(/^(\d{4})-(\d{2})-(\d{2})$/))) return iso(+m[1], +m[2], +m[3]);
  if ((m = t.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/))) return iso(+m[3], +m[2], +m[1]);
  if ((m = t.match(/^(\d{1,2})[-/]?([a-z]{3}|\d{1,2})(?:[-/]?(\d{2,4}))?$/))) {
    const day = +m[1];
    const mon = /^\d+$/.test(m[2]) ? +m[2] : MONTHS.indexOf(m[2]) + 1;
    if (mon < 1 || mon > 12 || day < 1 || day > 31) throw new ParseError(`Can't read expiry '${s}'`);
    if (m[3]) return iso(m[3].length === 2 ? 2000 + +m[3] : +m[3], mon, day);
    const y = +today.slice(0, 4);
    const d = iso(y, mon, day);
    return d >= today ? d : iso(y + 1, mon, day);
  }
  throw new ParseError(`Can't read expiry '${s}'. Use 2026-12-01, 01-12 or 1dec`);
}

const KW: Record<string, keyof BoughtCmd> = {
  sl: "stopLoss", stop: "stopLoss", t1: "target1", target: "target1", tgt: "target1", t2: "target2",
  spot: "underlyingStop", us: "underlyingStop", qty: "qty", q: "qty", price: "entryPrice", at: "entryPrice", "@": "entryPrice",
};

export function parseBought(text: string, today: string): BoughtCmd {
  let toks = text.replace(/@/g, " @ ").split(/\s+/).filter(Boolean);
  if (toks[0]?.startsWith("/")) toks = toks.slice(1);
  if (!toks.length) throw new ParseError("Usage: /bought NIFTY 25900 CE @70 qty 75");
  const out: Partial<BoughtCmd> & { style: BoughtCmd["style"] } = { symbol: toks[0].toUpperCase(), style: "intraday" };
  const bare: number[] = [];
  for (let i = 1; i < toks.length; i++) {
    const t = toks[i].toLowerCase();
    const nxt = toks[i + 1];
    let m: RegExpMatchArray | null;
    if (["ce", "pe", "call", "put"].includes(t)) out.right = t === "ce" || t === "call" ? "CE" : "PE";
    else if ((m = t.match(/^(\d+(?:\.\d+)?)(ce|pe)$/))) [out.strike, out.right] = [+m[1], m[2].toUpperCase() as "CE" | "PE"];
    else if (["pos", "positional", "swing", "btst"].includes(t)) out.style = "positional";
    else if (["intraday", "intra", "mis"].includes(t)) out.style = "intraday";
    else if (t === "exp" || t === "expiry") {
      if (!nxt) throw new ParseError("exp needs a date");
      out.expiry = parseExpiry(nxt, today);
      i++;
    } else if (t === "lot" || t === "lots") {
      if (nxt && /^\d+$/.test(nxt)) [out.lots, i] = [+nxt, i + 1];
      else if (bare.length) out.lots = bare.pop();
      else throw new ParseError("How many lots? e.g. 2 lots");
    } else if ((m = t.match(/^(\d+)lots?$/))) out.lots = +m[1];
    else if ((m = t.match(/^x(\d+)$/))) out.qty = +m[1];
    else if (t in KW) {
      if (!nxt) throw new ParseError(`'${t}' needs a value`);
      (out as Record<string, unknown>)[KW[t]] = num(nxt);
      i++;
    } else if (/^[@₹]?[\d,]+(\.\d+)?$/.test(t)) bare.push(num(t));
    else if (/^\d{1,2}[a-z]{3}(\d{2,4})?$|^\d{4}-\d{2}-\d{2}$/.test(t)) out.expiry = parseExpiry(t, today);
    else throw new ParseError(`Didn't understand '${toks[i]}'. Send /help for examples.`);
  }
  // Unlabelled numbers in order: strike, price, qty.
  for (const f of ["strike", "entryPrice", "qty"] as const) if (out[f] === undefined && bare.length) out[f] = bare.shift();
  if (bare.length) throw new ParseError(`Extra numbers ${bare.join(", ")}: label them (sl / t1 / t2 / qty / @price)`);
  if (!out.right) throw new ParseError("Say CE or PE");
  if (out.strike === undefined) throw new ParseError("Missing strike");
  if (out.qty !== undefined) out.qty = Math.round(out.qty);
  return out as BoughtCmd;
}
