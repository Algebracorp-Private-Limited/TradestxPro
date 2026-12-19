"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { Info } from "./info";
import { UnderlyingFinder } from "./underlying-finder";
import { chartHref, contractChartHref, underlyingChartSymbol } from "@/lib/options/chart-links";

/** Contracts per page; totals are exact (server-side screening, OSC-05). */
const PAGE = 100;

type Filters = {
  kind?: "all" | "index" | "stock"; opt?: "all" | "CE" | "PE"; expiry?: string; moneyness?: "all" | "itm" | "atm" | "otm";
  buildup?: "all" | "long" | "short" | "cover" | "unwind"; underlying?: string; minContracts?: number; minOiLots?: number;
  minPremium?: number; maxPremium?: number; minChgPct?: number; maxChgPct?: number; minOiChgPct?: number; minIv?: number; maxIv?: number;
};
type Sort = "contracts" | "oi" | "oiChg" | "oiChgPct" | "chgPct" | "iv" | "turnover" | "expiry";
type Row = {
  /** Canonical contract id, e.g. NFO:OPT:NIFTY:2026-12-22:25800:CE. */
  id: string; dte: number; expiryRank: number; monthLast: boolean; token?: string | null;
  underlying: string; kind: "index" | "stock"; expiry: string; strike: number; opt: "CE" | "PE"; close: number; chgPct: number | null; spot: number | null;
  moneyness: string | null; oiLots: number; oiChgLots: number; oiChgPct: number | null; contracts: number; turnover: number; iv: number | null; buildup: string | null; lot: number;
};

const PRESETS: { id: string; name: string; filters: Filters; sort: Sort; dir?: "asc" | "desc"; help: string }[] = [
  { id: "active", name: "Most active contracts", filters: { expiry: "near" }, sort: "contracts", help: "Highest number of contracts traded in the nearest expiry." },
  { id: "active-ce", name: "Most active calls", filters: { opt: "CE", expiry: "near" }, sort: "contracts", help: "Call options with the most contracts traded." },
  { id: "active-pe", name: "Most active puts", filters: { opt: "PE", expiry: "near" }, sort: "contracts", help: "Put options with the most contracts traded." },
  { id: "long", name: "Long build-up", filters: { buildup: "long", minContracts: 500 }, sort: "oiChg", help: "Premium up and open interest up: fresh buying." },
  { id: "short", name: "Short build-up", filters: { buildup: "short", minContracts: 500 }, sort: "oiChg", help: "Premium down and open interest up: fresh writing (selling)." },
  { id: "cover", name: "Short covering", filters: { buildup: "cover", minContracts: 500 }, sort: "chgPct", help: "Premium up and open interest down: sellers closing positions." },
  { id: "unwind", name: "Long unwinding", filters: { buildup: "unwind", minContracts: 500 }, sort: "oiChg", dir: "asc", help: "Premium down and open interest down: buyers exiting." },
  { id: "oi-add", name: "Highest OI addition", filters: { expiry: "near" }, sort: "oiChg", help: "Strikes where the most new positions were opened. Big call OI often marks resistance, big put OI support." },
  { id: "gainers", name: "Top premium gainers", filters: { minContracts: 1000, minPremium: 2 }, sort: "chgPct", help: "Largest % rise in option price among liquid contracts." },
  { id: "high-iv", name: "High implied volatility", filters: { minContracts: 500, moneyness: "atm" }, sort: "iv", help: "At-the-money options priced for the biggest moves." },
  { id: "cheap-otm", name: "Liquid OTM under ₹20", filters: { moneyness: "otm", maxPremium: 20, minContracts: 2000, expiry: "near" }, sort: "contracts", help: "Low-premium out-of-the-money contracts with high activity." },
];

type ExpiryOpt = { expiry: string; contracts: number; underlyings: number; indices: string[] };
/** "22 Dec 2026" (dates are calendar dates, formatted in UTC so they never shift). */
const fd = (iso: string, year = true) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-IN", { day: "2-digit", month: "short", ...(year ? { year: "numeric" } : {}), timeZone: "UTC" });
const wd = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-IN", { weekday: "short", timeZone: "UTC" });
const dteText = (d: number) => (d === 0 ? "expires today" : d === 1 ? "1 day" : `${d} days`);
/** Picker label for a listed expiry: the date, its weekday, which indices and how many contracts. */
export function expiryLabel(e: ExpiryOpt): string {
  const idx = e.indices.length ? `${e.indices.slice(0, 3).join(", ")}${e.indices.length > 3 ? ` +${e.indices.length - 3}` : ""}` : "";
  const stocks = e.underlyings - e.indices.length;
  const who = [idx, stocks > 0 ? `${stocks} stock${stocks === 1 ? "" : "s"}` : ""].filter(Boolean).join(" · ");
  return `${wd(e.expiry)} ${fd(e.expiry)} — ${who} (${e.contracts.toLocaleString("en-IN")} contracts)`;
}

const f2 = (v: number | null) => (v === null || !Number.isFinite(v) ? "—" : v.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
const n0 = (v: number | null) => (v === null || !Number.isFinite(v) ? "—" : Math.round(v).toLocaleString("en-IN"));
const cr = (v: number) => (v >= 1e7 ? `₹${(v / 1e7).toFixed(2)} Cr` : v >= 1e5 ? `₹${(v / 1e5).toFixed(2)} L` : `₹${Math.round(v).toLocaleString("en-IN")}`);
const tone = (v: number | null) => (v === null ? "text-muted" : v > 0 ? "text-up" : v < 0 ? "text-down" : "text-soft");
const BU: Record<string, string> = { "Long build-up": "text-up", "Short covering": "text-up", "Short build-up": "text-down", "Long unwinding": "text-down" };

const COLS: { k: Sort | null; label: string; info?: string }[] = [
  { k: null, label: "Contract" },
  { k: "expiry", label: "Expiry", info: "The contract's listed expiry date and the calendar days left. \"Month-end\" marks the last listed expiry of that month for the underlying." },
  { k: null, label: "Price" },
  { k: "chgPct", label: "% Chg" },
  { k: "contracts", label: "Contracts", info: "Number of contracts traded in the session." },
  { k: "oi", label: "OI (lots)", info: "Open interest in lots at the close." },
  { k: "oiChg", label: "OI chg (lots)", info: "Change in open interest versus the previous session." },
  { k: "oiChgPct", label: "OI chg %" },
  { k: "iv", label: "IV %", info: "Implied volatility from the closing price (Black-Scholes, 6.5% rate)." },
  { k: "turnover", label: "Premium traded", info: "Contracts × lot size × price." },
  { k: null, label: "Signal", info: "Price and OI together: long build-up (↑↑), short build-up (↓↑), short covering (↑↓), long unwinding (↓↓)." },
];

export function OptionScreener() {
  const [preset, setPreset] = useState(PRESETS[0].id);
  const [filters, setFilters] = useState<Filters>(PRESETS[0].filters);
  const [sort, setSort] = useState<Sort>(PRESETS[0].sort);
  const [dir, setDir] = useState<"asc" | "desc">("desc");
  const [showForm, setShowForm] = useState(false);
  const [offset, setOffset] = useState(0);
  const [st, setSt] = useState<{ status: "loading" | "ready" | "error"; rows: Row[]; total: number; offset: number; asOf: string | null; expiries: ExpiryOpt[]; expiredExcluded: number; error?: string }>({ status: "loading", rows: [], total: 0, offset: 0, asOf: null, expiries: [], expiredExcluded: 0 });

  const run = useCallback(async (f: Filters, s: Sort, d: "asc" | "desc", off: number) => {
    setSt((x) => ({ ...x, status: "loading" }));
    try {
      const r = await fetch("/api/options/screener", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ filters: f, sort: s, dir: d, limit: PAGE, offset: off }) });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error);
      setSt({ status: "ready", rows: j.rows, total: j.total, offset: j.offset ?? off, asOf: j.asOf, expiries: j.expiries ?? [], expiredExcluded: j.expiredExcluded ?? 0 });
    } catch (e) {
      setSt((x) => ({ ...x, status: "error", error: (e as Error).message || "Option screener failed." }));
    }
  }, []);

  useEffect(() => {
    const t = setTimeout(() => run(filters, sort, dir, offset), 200);
    return () => clearTimeout(t);
  }, [filters, sort, dir, offset, run]);

  const applyPreset = (id: string) => {
    const p = PRESETS.find((x) => x.id === id);
    if (!p) return;
    setPreset(id);
    setOffset(0);
    setFilters(p.filters);
    setSort(p.sort);
    setDir(p.dir ?? "desc");
  };
  const set = (patch: Partial<Filters>) => {
    setPreset("");
    setOffset(0);
    setFilters((f) => ({ ...f, ...patch }));
  };
  const numIn = (k: keyof Filters, label: string, placeholder = "") => (
    <label className="text-xs text-muted">
      {label}
      <input
        type="number" inputMode="decimal" placeholder={placeholder}
        value={(filters[k] as number | undefined) ?? ""}
        onChange={(e) => set({ [k]: e.target.value === "" ? undefined : Number(e.target.value) } as Partial<Filters>)}
        className="mt-1 block w-full rounded-lg border border-line bg-ink px-2 py-1.5 text-sm text-white"
      />
    </label>
  );
  const sel = <K extends keyof Filters>(k: K, label: string, opts: [string, string][]) => (
    <label className="text-xs text-muted">
      {label}
      <select value={(filters[k] as string | undefined) ?? "all"} onChange={(e) => set({ [k]: e.target.value } as Partial<Filters>)} className="mt-1 block w-full rounded-lg border border-line bg-ink px-2 py-1.5 text-sm text-white">
        {opts.map(([v, t]) => <option key={v} value={v}>{t}</option>)}
      </select>
    </label>
  );
  const p = PRESETS.find((x) => x.id === preset);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-line bg-panel px-3 py-2.5">
        <label className="flex items-center gap-2 text-xs text-muted">
          Preset
          <select value={preset} onChange={(e) => applyPreset(e.target.value)} className="rounded-lg border border-line bg-ink px-2 py-1.5 text-sm text-soft">
            <option value="">Custom</option>
            {PRESETS.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
          </select>
        </label>
        <div className="flex min-w-0 items-center gap-2 text-xs text-muted">
          Underlying
          <div className="w-48 min-w-0 max-w-[60vw]">
            <UnderlyingFinder compact allowAll exchanges={["NFO"]} current={filters.underlying ?? null}
              onPick={(u) => set({
                underlying: u?.symbol,
                // A specific listed date may not exist for the newly chosen underlying.
                ...(filters.expiry && /^\d{4}-/.test(filters.expiry) ? { expiry: "all" } : {}),
                // An index/stock type filter must not hide the chosen underlying.
                ...(u && filters.kind && filters.kind !== "all" && filters.kind !== u.kind ? { kind: "all" as const } : {}),
              })} />
          </div>
          {filters.underlying && (
            <Link href={`/options?u=${encodeURIComponent(filters.underlying)}`} className="shrink-0 text-accent hover:underline" aria-label={`Open the option chain for ${filters.underlying}`}>Open chain →</Link>
          )}
        </div>
        <label className="flex w-full min-w-0 items-center gap-2 text-xs text-muted sm:w-auto">
          Expiry
          <select value={filters.expiry ?? "all"} onChange={(e) => set({ expiry: e.target.value })} aria-label="Expiry"
            className="min-w-0 flex-1 rounded-lg sm:max-w-[22rem] sm:flex-none border border-line bg-ink px-2 py-1.5 text-sm text-soft">
            <option value="all">All listed expiries</option>
            <option value="near">Nearest — each underlying&apos;s own</option>
            <option value="next">Next — each underlying&apos;s own</option>
            {filters.expiry && /^\d{4}-/.test(filters.expiry) && !st.expiries.some((e) => e.expiry === filters.expiry) && <option value={filters.expiry}>{fd(filters.expiry)}</option>}
            {st.expiries.length > 0 && (
              <optgroup label="Listed expiry dates">
                {st.expiries.map((e) => <option key={e.expiry} value={e.expiry}>{expiryLabel(e)}</option>)}
              </optgroup>
            )}
          </select>
        </label>
        <button onClick={() => setShowForm((s) => !s)} className="ml-auto rounded-lg bg-white px-3 py-1.5 text-sm font-semibold text-slate-950 hover:bg-slate-200">
          {showForm ? "Hide filters" : "＋ Build / edit filters"}
        </button>
      </div>
      {p && <p className="text-xs text-muted">{p.help}</p>}

      {showForm && (
        <section aria-label="Filters" className="grid gap-3 rounded-2xl border border-line bg-panel p-4 sm:grid-cols-3 lg:grid-cols-6">
          {sel("kind", "Underlying type", [["all", "All"], ["index", "Index options"], ["stock", "Stock options"]])}
          {sel("opt", "Call / Put", [["all", "Both"], ["CE", "Calls"], ["PE", "Puts"]])}
          {sel("moneyness", "Moneyness", [["all", "All"], ["itm", "In the money"], ["atm", "At the money"], ["otm", "Out of the money"]])}
          {sel("buildup", "OI signal", [["all", "Any"], ["long", "Long build-up"], ["short", "Short build-up"], ["cover", "Short covering"], ["unwind", "Long unwinding"]])}
          {numIn("minContracts", "Min contracts")}
          {numIn("minOiLots", "Min OI (lots)")}
          {numIn("minPremium", "Min price ₹")}
          {numIn("maxPremium", "Max price ₹")}
          {numIn("minChgPct", "Min % change")}
          {numIn("maxChgPct", "Max % change")}
          {numIn("minOiChgPct", "Min OI change %")}
          {numIn("minIv", "Min IV %")}
          {numIn("maxIv", "Max IV %")}
          <div className="flex items-end">
            <button onClick={() => { setPreset(""); setFilters({}); }} className="text-xs text-accent hover:underline">Clear all filters</button>
          </div>
        </section>
      )}

      <section className="min-w-0 overflow-hidden rounded-2xl border border-line bg-panel">
        <div className="flex flex-wrap items-center gap-3 border-b border-line px-4 py-3">
          <h2 className="font-semibold">{p?.name ?? "Custom option screen"}</h2>
          <p className="text-xs text-muted">
            {st.status === "loading" ? "Scanning…" : `${st.total.toLocaleString("en-IN")} contracts`}
            {st.total > st.rows.length && st.rows.length > 0 && ` · showing ${(st.offset + 1).toLocaleString("en-IN")}–${(st.offset + st.rows.length).toLocaleString("en-IN")}`}
            {st.asOf ? ` · NSE F&O end of day, session ${fd(st.asOf)}` : ""}
            {st.expiredExcluded > 0 && ` · ${st.expiredExcluded.toLocaleString("en-IN")} expired contracts excluded`}
          </p>
        </div>
        {st.status === "error" ? (
          <p role="alert" className="p-6 text-sm text-rose-300">{st.error}</p>
        ) : st.status === "ready" && !st.asOf ? (
          <p className="p-8 text-center text-sm text-muted">Option contract data loads with the nightly NSE F&amp;O update. Check back after 8:15 pm IST.</p>
        ) : st.status === "ready" && !st.rows.length ? (
          <p className="p-8 text-center text-sm text-muted">No contracts match these filters. Try loosening one.</p>
        ) : (
          <div className="max-h-[70vh] overflow-auto">
            <table className="w-full min-w-[1080px] text-sm">
              <thead className="sticky top-0 z-10 bg-panel text-xs text-muted">
                <tr>
                  {COLS.map((c) => (
                    <th key={c.label} className={`px-3 py-2 font-medium ${c.label === "Contract" ? "text-left" : "text-right"}`}>
                      {c.k ? (
                        <button onClick={() => { setPreset(""); setOffset(0); if (sort === c.k) setDir((d) => (d === "desc" ? "asc" : "desc")); else { setSort(c.k!); setDir("desc"); } }} className="hover:text-white">
                          {c.label}{sort === c.k ? (dir === "desc" ? " ↓" : " ↑") : ""}
                        </button>
                      ) : c.label}
                      {c.info && <Info term={c.label} text={c.info} place="bottom" />}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className={st.status === "loading" ? "opacity-50" : ""}>
                {st.rows.map((r) => (
                  <tr key={r.id} data-contract-id={r.id} className="border-t border-line hover:bg-white/[0.03]">
                    <td className="px-3 py-2">
                      <Link href={`/options?u=${encodeURIComponent(r.underlying)}&expiry=${r.expiry}`} className="font-medium hover:text-accent">
                        {r.underlying} <span className="text-soft">{fd(r.expiry, false)}</span> {r.strike} <span className={r.opt === "CE" ? "text-up" : "text-down"}>{r.opt}</span>
                      </Link>
                      <Link href={`/ai-intelligence/option-chain?u=${encodeURIComponent(r.underlying)}`} className="ml-2 text-[10px] text-accent hover:underline" aria-label={`Chain Intelligence for ${r.underlying}`}>AI</Link>
                      <span className="block text-[11px] text-muted">
                        {r.moneyness ?? "—"}{r.spot ? ` · spot ${f2(r.spot)}` : ""} · lot {r.lot}
                        {" · "}<Link href={chartHref(underlyingChartSymbol(r.underlying))} className="text-accent hover:underline" aria-label={`Chart of ${r.underlying}`}>📈 {r.kind === "index" ? "index" : "stock"}</Link>
                        {contractChartHref("NFO", r.token) && <>{" · "}<Link href={contractChartHref("NFO", r.token)!} className="text-accent hover:underline" title="Contract candles come from your connected broker" aria-label={`Chart of ${r.underlying} ${r.expiry} ${r.strike} ${r.opt}`}>contract</Link></>}
                      </span>
                    </td>
                    <td className="whitespace-nowrap px-3 py-2 text-right">
                      <span className="font-medium">{fd(r.expiry)}</span>
                      <span className={`block text-[11px] ${r.dte === 0 ? "text-gold" : "text-muted"}`}>{wd(r.expiry)} · {dteText(r.dte)}{r.monthLast ? " · month-end" : ""}</span>
                    </td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums">{f2(r.close)}</td>
                    <td className={`px-3 py-2 text-right font-mono tabular-nums ${tone(r.chgPct)}`}>{r.chgPct === null ? "—" : `${r.chgPct > 0 ? "+" : ""}${r.chgPct.toFixed(1)}%`}</td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums">{n0(r.contracts)}</td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums">{n0(r.oiLots)}</td>
                    <td className={`px-3 py-2 text-right font-mono tabular-nums ${tone(r.oiChgLots)}`}>{r.oiChgLots > 0 ? "+" : ""}{n0(r.oiChgLots)}</td>
                    <td className={`px-3 py-2 text-right font-mono tabular-nums ${tone(r.oiChgPct)}`}>{r.oiChgPct === null ? "—" : `${r.oiChgPct > 0 ? "+" : ""}${r.oiChgPct.toFixed(0)}%`}</td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums">{r.iv === null ? "—" : r.iv.toFixed(1)}</td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums">{cr(r.turnover)}</td>
                    <td className={`px-3 py-2 text-right text-xs ${r.buildup ? BU[r.buildup] : "text-muted"}`}>{r.buildup ?? "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {st.total > PAGE && st.rows.length > 0 && (
          <nav aria-label="Pages" className="flex items-center justify-end gap-2 border-t border-line px-4 py-2 text-xs text-muted">
            <span>Page {Math.floor(st.offset / PAGE) + 1} of {Math.ceil(st.total / PAGE).toLocaleString("en-IN")}</span>
            <button type="button" disabled={st.offset === 0 || st.status === "loading"} onClick={() => setOffset(Math.max(0, st.offset - PAGE))}
              className="rounded-md border border-line px-2 py-1 hover:bg-white/5 disabled:opacity-40">← Previous</button>
            <button type="button" disabled={st.offset + PAGE >= st.total || st.status === "loading"} onClick={() => setOffset(st.offset + PAGE)}
              className="rounded-md border border-line px-2 py-1 hover:bg-white/5 disabled:opacity-40">Next →</button>
          </nav>
        )}
      </section>
      <p className="text-[11px] text-muted">Research tool only — not investment advice. Live chain and greeks are on the Options page.</p>
    </div>
  );
}
