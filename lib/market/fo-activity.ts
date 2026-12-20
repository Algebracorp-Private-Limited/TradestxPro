// Market-wide F&O activity totals from NSE's F&O bhavcopy (the fo_activity table). Pure and client-safe:
// the options activity route and the market overview's F&O pulse both total the same rows with it.

/** One fo_activity row: inst is IDF/IDO (index futures/options) or STF/STO (stock futures/options). */
export type FoActivityRow = {
  underlying: string; inst: string;
  contracts: string | number; ce_contracts: string | number; pe_contracts: string | number;
  ce_oi_qty: string | number; pe_oi_qty: string | number; premium_turnover: number;
};
export type FoTotal = { contracts: number; ce: number; pe: number; premium: number; pcrOi: number | null };

/**
 * Totals per instrument type. The put-call ratio is by open interest (put OI ÷ call OI, in units), for options
 * only, and null when there is no call open interest.
 */
export function foTotals(rows: FoActivityRow[]): Record<string, FoTotal> {
  const N = (v: string | number) => Number(v);
  const totals: Record<string, FoTotal> = {};
  for (const r of rows) {
    const t = (totals[r.inst] ??= { contracts: 0, ce: 0, pe: 0, premium: 0, pcrOi: null });
    t.contracts += N(r.contracts);
    t.ce += N(r.ce_contracts);
    t.pe += N(r.pe_contracts);
    t.premium += r.premium_turnover;
  }
  for (const inst of ["IDO", "STO"]) {
    const ce = rows.filter((r) => r.inst === inst).reduce((s, r) => s + N(r.ce_oi_qty), 0);
    const pe = rows.filter((r) => r.inst === inst).reduce((s, r) => s + N(r.pe_oi_qty), 0);
    if (totals[inst]) totals[inst].pcrOi = ce ? pe / ce : null;
  }
  return totals;
}
