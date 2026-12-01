"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { AnalyseResult, ClaudePick, ChainTableRow } from "@/lib/agent/service";
import type { StoredPosition, AlertRow, AgentSettings } from "@/lib/agent/store";
import type { Plan } from "@/lib/agent/engine";
import { TradeMathCard, rupee } from "./trade-math";

type LlmError = { error: string };
type Tab = "analyse" | "positions" | "alerts";
type SettingsView = Pick<AgentSettings, "scan" | "telegram" | "monitor"> & {
  status: { claude: boolean; model: string; telegram: boolean; telegramBotOnly: boolean; webhookSecret: boolean; cronSecret: boolean; isOwner: boolean; ownerEmail: string | null; youEmail: string; lastCron: { at: number; note: string } | null; lastScanAt: number | null; nextScan: string | null };
};

async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const r = await fetch(url, { ...init, headers: { "Content-Type": "application/json", ...(init?.headers ?? {}) } });
  const d = await r.json().catch(() => ({ ok: false, error: r.statusText }));
  if (!r.ok || d.ok === false) throw new Error(d.error || d.description || r.statusText);
  return d as T;
}
const post = <T,>(url: string, body: unknown, method = "POST") => api<T>(url, { method, body: JSON.stringify(body) });

const fmt = (v: number | null | undefined, d = 2) => (v === null || v === undefined ? "–" : v.toLocaleString("en-IN", { maximumFractionDigits: d }));
const big = (v: number | null | undefined) => {
  if (v === null || v === undefined) return "–";
  const a = Math.abs(v);
  return a >= 1e7 ? `${(v / 1e7).toFixed(2)}Cr` : a >= 1e5 ? `${(v / 1e5).toFixed(2)}L` : a >= 1e3 ? `${(v / 1e3).toFixed(1)}K` : fmt(v, 0);
};
const tone = (v: number | null | undefined) => (!v ? "" : v > 0 ? "text-up" : "text-down");
const isErr = (x: unknown): x is LlmError => Boolean(x && typeof x === "object" && "error" in x);
const minsAgo = (ms: number) => Math.max(0, Math.round((Date.now() - ms) / 60_000));

const VERDICT: Record<string, string> = {
  BUY: "bg-up/15 text-up", TAKE: "bg-up/15 text-up", HOLD: "bg-up/15 text-up",
  WAIT: "bg-gold/15 text-gold", TRAIL_SL: "bg-gold/15 text-gold", BOOK_PARTIAL: "bg-gold/15 text-gold",
  AVOID: "bg-down/15 text-down", EXIT: "bg-down/15 text-down", ERROR: "bg-down/15 text-down",
};
const Badge = ({ v }: { v: string }) => <span className={`rounded-md px-2 py-0.5 text-xs font-bold ${VERDICT[v] ?? "bg-white/10"}`}>{v.replace("_", " ")}</span>;
const Card = ({ children, className = "" }: { children: React.ReactNode; className?: string }) => <section className={`rounded-2xl border border-line bg-panel p-5 ${className}`}>{children}</section>;
const Lv = ({ label, value, cls = "" }: { label: string; value: React.ReactNode; cls?: string }) => (
  <div className="rounded-lg border border-line bg-ink px-3 py-2"><p className="text-[11px] uppercase tracking-wide text-muted">{label}</p><p className={`font-mono font-semibold ${cls}`}>{value}</p></div>
);
const input = "w-full rounded-lg border border-line bg-ink px-3 py-2 text-sm outline-none focus:border-accent";
const btn = "rounded-lg border border-line px-3 py-1.5 text-sm hover:border-accent disabled:opacity-50";
const primary = "rounded-lg bg-accent px-4 py-2 text-sm font-semibold text-ink hover:opacity-90 disabled:opacity-50";

type Prefill = { symbol: string; expiry: string; strike: number; right: "CE" | "PE"; style: string; entryPrice: number | null; stopLoss: number | null; target1: number | null; target2: number | null; underlyingStop: number | null; lot: number | null };

export function AgentApp() {
  const [tab, setTab] = useState<Tab>("analyse");
  const [settings, setSettings] = useState<SettingsView | null>(null);
  const [prefill, setPrefill] = useState<Prefill | null>(null);
  const loadSettings = useCallback(() => api<SettingsView>("/api/agent/settings").then(setSettings).catch(() => {}), []);
  useEffect(() => {
    loadSettings();
    const t = setInterval(loadSettings, 60_000);
    return () => clearInterval(t);
  }, [loadSettings]);

  const st = settings?.status;
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Options Agent</h1>
          <p className="mt-1 text-sm text-muted">Private to admins. Option-chain analysis, recommendations with trade math, position monitoring and Telegram alerts. It never places orders.</p>
        </div>
        {st && (
          <div className="flex flex-wrap gap-2 text-xs">
            <span className={`rounded-full border px-2 py-0.5 ${st.claude ? "border-up text-up" : "border-gold text-gold"}`}>{st.claude ? `Claude: ${st.model}` : "Claude off (no key)"}</span>
            <span className={`rounded-full border px-2 py-0.5 ${st.telegram ? "border-up text-up" : "border-line text-muted"}`}>{st.telegram ? "Telegram on" : "Telegram off"}</span>
            <span className={`rounded-full border px-2 py-0.5 ${st.lastCron && minsAgo(st.lastCron.at) < 5 ? "border-up text-up" : "border-line text-muted"}`}>Scheduler: {st.lastCron ? `${minsAgo(st.lastCron.at)} min ago` : "never ran"}</span>
            {settings?.scan.enabled && st.nextScan && <span className="rounded-full border border-line px-2 py-0.5 text-muted">Next scan {st.nextScan}</span>}
          </div>
        )}
      </div>
      <nav className="flex gap-1 border-b border-line" role="tablist">
        {(["analyse", "positions", "alerts"] as Tab[]).map((t) => (
          <button key={t} role="tab" aria-selected={tab === t} onClick={() => setTab(t)} className={`-mb-px border-b-2 px-3 py-2 text-sm capitalize ${tab === t ? "border-accent text-soft" : "border-transparent text-muted hover:text-soft"}`}>
            {t === "alerts" ? "Alerts & setup" : t}
          </button>
        ))}
      </nav>
      <div hidden={tab !== "analyse"}><AnalyseTab onBought={(p) => { setPrefill(p); setTab("positions"); }} /></div>
      <div hidden={tab !== "positions"}><PositionsTab prefill={prefill} active={tab === "positions"} /></div>
      <div hidden={tab !== "alerts"}><AlertsTab settings={settings} onSaved={setSettings} reload={loadSettings} /></div>
    </div>
  );
}

// ================================================================== Analyse
function AnalyseTab({ onBought }: { onBought: (p: Prefill) => void }) {
  const [symbol, setSymbol] = useState("NIFTY");
  const [style, setStyle] = useState<"intraday" | "positional">("intraday");
  const [expiry, setExpiry] = useState("");
  const [expiries, setExpiries] = useState<string[]>([]);
  const [useLlm, setUseLlm] = useState(true);
  const [notify, setNotify] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [res, setRes] = useState<AnalyseResult | null>(null);
  const [unders, setUnders] = useState<{ indices: { underlying: string }[]; stocks: { underlying: string; name: string }[] } | null>(null);
  const [idx, setIdx] = useState("");
  const [members, setMembers] = useState<{ stocks: { symbol: string; name: string }[]; withoutOptions: number } | null>(null);

  useEffect(() => { api<NonNullable<typeof unders>>("/api/options/underlyings").then(setUnders).catch(() => {}); }, []);
  useEffect(() => {
    if (idx) api<NonNullable<typeof members>>(`/api/options/underlyings?index=${encodeURIComponent(idx)}`).then(setMembers).catch(() => setMembers(null));
  }, [idx]);

  const run = async (sym = symbol, withLlm = useLlm) => {
    setBusy(true);
    setErr("");
    const q = new URLSearchParams({ symbol: sym.trim().toUpperCase(), style, llm: withLlm ? "1" : "0", notify: notify ? "1" : "0" });
    if (expiry) q.set("expiry", expiry);
    try {
      const r = await api<AnalyseResult>(`/api/agent/analyse?${q}`);
      setRes(r);
      setExpiries(r.meta.expiries);
    } catch (e) {
      setErr((e as Error).message);
    }
    setBusy(false);
  };

  const plan = res?.plan;
  const claude = res?.claude;
  const pick = claude && !isErr(claude) ? claude : null;
  const [mathTab, setMathTab] = useState<"claude" | "rules">("claude");
  const showClaudeMath = Boolean(pick?.tradeMath) && (mathTab === "claude" || !plan?.tradeMath);

  return (
    <div className="space-y-5">
      <Card>
        <div className="grid items-end gap-3 sm:grid-cols-2 lg:grid-cols-[1fr_1fr_10rem_10rem_auto]">
          <label className="text-xs text-muted">Underlying
            <input className={input} list="agent-unders" value={symbol} onChange={(e) => setSymbol(e.target.value)} onKeyDown={(e) => e.key === "Enter" && run()} />
            <datalist id="agent-unders">{unders?.indices.map((u) => <option key={u.underlying} value={u.underlying} />)}{unders?.stocks.map((u) => <option key={u.underlying} value={u.underlying}>{u.name}</option>)}</datalist>
          </label>
          <label className="text-xs text-muted">Pick from an index&apos;s F&amp;O stocks
            <select className={input} value={idx} onChange={(e) => { setMembers(null); setIdx(e.target.value); }}>
              <option value="">Choose index…</option>
              {unders?.indices.map((u) => <option key={u.underlying} value={u.underlying}>{u.underlying}</option>)}
            </select>
          </label>
          <label className="text-xs text-muted">Style
            <select className={input} value={style} onChange={(e) => { setStyle(e.target.value as typeof style); setExpiry(""); }}>
              <option value="intraday">Intraday</option><option value="positional">Positional (1–5 days)</option>
            </select>
          </label>
          <label className="text-xs text-muted">Expiry
            <select className={input} value={expiry} onChange={(e) => setExpiry(e.target.value)}>
              <option value="">Auto (by style)</option>
              {expiries.map((e) => <option key={e}>{e}</option>)}
            </select>
          </label>
          <button className={primary} disabled={busy} onClick={() => run()}>{busy ? "Working…" : "Analyse"}</button>
        </div>
        <div className="mt-3 flex flex-wrap gap-4 text-sm">
          <label className="flex items-center gap-2"><input type="checkbox" checked={useLlm} onChange={(e) => setUseLlm(e.target.checked)} /> Claude review</label>
          <label className="flex items-center gap-2"><input type="checkbox" checked={notify} onChange={(e) => setNotify(e.target.checked)} /> Send BUY signals to Telegram</label>
          <button className={btn} disabled={busy} onClick={() => run(symbol, false)}>Option chain only (fast)</button>
        </div>
        {members && (
          <div className="mt-4">
            <p className="mb-2 text-xs text-muted">{idx}: {members.stocks.length} stocks have options · {members.withoutOptions} are cash-only (no options). Click one to analyse.</p>
            <div className="flex max-h-32 flex-wrap gap-1.5 overflow-y-auto">
              {members.stocks.map((s) => (
                <button key={s.symbol} title={s.name} className={`${btn} px-2 py-1 text-xs`} onClick={() => { setSymbol(s.symbol); setExpiry(""); run(s.symbol); }}>{s.symbol}</button>
              ))}
            </div>
          </div>
        )}
      </Card>

      {busy && <Card><p className="text-sm text-muted">Fetching the live option chain from your broker{useLlm ? " and asking Claude (can take 20–60 s)" : ""}…</p></Card>}
      {err && <Card><p role="alert" className="text-sm text-down">{err}</p></Card>}

      {plan && res && !busy && (
        <>
          <div className="grid gap-4 lg:grid-cols-2">
            <RuleCard plan={plan} onBought={() => plan.contract && onBought({ symbol: plan.symbol, expiry: plan.expiry, strike: plan.contract.strike, right: plan.contract.right, style: plan.style, entryPrice: plan.contract.ltp, stopLoss: plan.stopLoss ?? null, target1: plan.target1 ?? null, target2: plan.target2 ?? null, underlyingStop: plan.underlyingStop ?? null, lot: res.meta.lotSize })} meta={res.meta} />
            <ClaudeCard claude={claude ?? null} onBought={(c) => onBought({ symbol: plan.symbol, expiry: plan.expiry, strike: c.strike!, right: c.option_type as "CE" | "PE", style: plan.style, entryPrice: c.tradeMath?.premium ?? c.entry_high, stopLoss: c.stop_loss, target1: c.target1, target2: c.target2, underlyingStop: c.underlying_stop, lot: res.meta.lotSize })} />
          </div>
          {(pick?.tradeMath || plan.tradeMath) && (
            <div className="space-y-2">
              {pick?.tradeMath && plan.tradeMath && (
                <div className="flex gap-2">
                  <button className={`${btn} ${mathTab === "claude" ? "border-accent text-accent" : ""}`} onClick={() => setMathTab("claude")}>Claude&apos;s pick</button>
                  <button className={`${btn} ${mathTab === "rules" ? "border-accent text-accent" : ""}`} onClick={() => setMathTab("rules")}>Rule-engine pick</button>
                </div>
              )}
              {showClaudeMath && pick?.tradeMath ? (
                <TradeMathCard tm={pick.tradeMath} title="Trade math · Claude's pick" extra={pick.greeks_view?.length ? <div><h4 className="mb-1 text-sm font-semibold">Claude on the Greeks</h4><ul className="list-disc space-y-1 pl-5 text-sm">{pick.greeks_view.map((g) => <li key={g}>{g}</li>)}</ul></div> : null} />
              ) : plan.tradeMath ? <TradeMathCard tm={plan.tradeMath} title="Trade math · Rule-engine pick" /> : null}
            </div>
          )}
          <MetricsCard plan={plan} />
          <ChainTable rows={res.chain} spot={plan.metrics.spot} />
        </>
      )}
    </div>
  );
}

function RuleCard({ plan, onBought, meta }: { plan: Plan; onBought: () => void; meta: AnalyseResult["meta"] }) {
  const c = plan.contract;
  return (
    <Card className="space-y-3">
      <h3 className="font-semibold">Rule engine</h3>
      <p className="flex flex-wrap items-center gap-2"><Badge v={plan.action} /> <b className="text-sm">{plan.summary}</b></p>
      <p className="text-xs text-muted">Bias {plan.biasScore} (−100 bearish … +100 bullish) · {plan.style} · expiry {plan.expiry} ({plan.daysToExpiry}d) · {meta.spotSource}{meta.broker ? ` · chain from ${meta.broker}` : ""}</p>
      {c && (
        <>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <Lv label="Contract" value={`${c.strike} ${c.right}`} /><Lv label="LTP" value={fmt(c.ltp)} />
            <Lv label="Entry zone" value={`${fmt(plan.entryLow)}–${fmt(plan.entryHigh)}`} /><Lv label="Stop loss" value={fmt(plan.stopLoss)} cls="text-down" />
            <Lv label="Target 1" value={fmt(plan.target1)} cls="text-up" /><Lv label="Target 2" value={fmt(plan.target2)} cls="text-up" />
            <Lv label="Spot stop" value={fmt(plan.underlyingStop)} /><Lv label="Exit by" value={plan.timeExit ?? "–"} />
          </div>
          <button className={btn} onClick={onBought}>I bought this →</button>
        </>
      )}
      <ul className="list-disc space-y-0.5 pl-5 text-sm">{plan.reasons.map((r) => <li key={r}>{r}</li>)}</ul>
    </Card>
  );
}

function ClaudeCard({ claude, onBought }: { claude: ClaudePick | LlmError | null; onBought: (c: ClaudePick) => void }) {
  if (!claude) return <Card><h3 className="font-semibold">Claude review</h3><p className="mt-2 text-sm text-muted">Off for this run.</p></Card>;
  if (isErr(claude)) return <Card><h3 className="font-semibold">Claude review</h3><p className="mt-2 text-sm text-gold">{claude.error}</p></Card>;
  return (
    <Card className="space-y-3">
      <h3 className="font-semibold">Claude review <span className="text-xs font-normal text-muted">{claude.model} · confidence {claude.confidence}%</span></h3>
      <p className="flex flex-wrap items-center gap-2"><Badge v={claude.verdict} /> <b className="text-sm">{claude.headline}</b></p>
      {claude.verdict === "TAKE" && (
        <>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            <Lv label="Contract" value={`${claude.strike} ${claude.option_type}`} /><Lv label="Entry zone" value={`${fmt(claude.entry_low)}–${fmt(claude.entry_high)}`} />
            <Lv label="Stop loss" value={fmt(claude.stop_loss)} cls="text-down" /><Lv label="Target 1" value={fmt(claude.target1)} cls="text-up" />
            <Lv label="Target 2" value={fmt(claude.target2)} cls="text-up" /><Lv label="Spot stop" value={fmt(claude.underlying_stop)} />
          </div>
          {claude.entryNote && <p className="text-sm text-gold">{claude.entryNote}</p>}
          <button className={btn} onClick={() => onBought(claude)}>I bought Claude&apos;s pick →</button>
        </>
      )}
      <div className="text-sm"><p className="text-xs text-muted">Why</p><ul className="list-disc space-y-0.5 pl-5">{claude.rationale.map((r) => <li key={r}>{r}</li>)}</ul></div>
      <div className="text-sm"><p className="text-xs text-muted">Risks</p><ul className="list-disc space-y-0.5 pl-5">{claude.risks.map((r) => <li key={r}>{r}</li>)}</ul></div>
      <p className="text-sm"><span className="text-muted">Invalidation:</span> {claude.invalidation}</p>
    </Card>
  );
}

function MetricsCard({ plan }: { plan: Plan }) {
  const m = plan.metrics, t = plan.technicals;
  return (
    <Card>
      <h3 className="mb-3 font-semibold">{plan.symbol} · spot {fmt(m.spot)}</h3>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-8">
        <Lv label="ATM" value={fmt(m.atm)} /><Lv label="PCR (all)" value={fmt(m.pcrOi)} /><Lv label="PCR near ATM" value={fmt(m.pcrNear, 3)} /><Lv label="Max pain" value={fmt(m.maxPain)} />
        <Lv label="OI support" value={fmt(m.support)} cls="text-up" /><Lv label="OI resistance" value={fmt(m.resistance)} cls="text-down" />
        <Lv label="Fresh put writing" value={fmt(m.freshPutWriting)} /><Lv label="Fresh call writing" value={fmt(m.freshCallWriting)} />
        <Lv label="ATM IV %" value={fmt(m.atmIv)} /><Lv label="IV skew" value={fmt(m.ivSkew)} /><Lv label="Straddle" value={fmt(m.atmStraddle)} /><Lv label="Exp. move %" value={fmt(m.expectedMovePct)} />
        <Lv label="Calls" value={m.callSide} /><Lv label="Puts" value={m.putSide} />
        {t.available ? <><Lv label="EMA 9/21" value={`${fmt(t.ema9, 0)}/${fmt(t.ema21, 0)}`} /><Lv label="RSI 14" value={fmt(t.rsi14)} /></> : <Lv label="Technicals" value="n/a" />}
      </div>
    </Card>
  );
}

function ChainTable({ rows, spot }: { rows: ChainTableRow[]; spot: number }) {
  const maxOi = Math.max(1, ...rows.flatMap((r) => [r.ce?.oi ?? 0, r.pe?.oi ?? 0]));
  const side = (l: ChainTableRow["ce"], kind: "ce" | "pe", itm: boolean) => {
    const cells = l
      ? [<td key="iv">{fmt(l.iv, 1)}</td>, <td key="d">{fmt(l.delta)}</td>, <td key="v">{big(l.vol)}</td>, <td key="c" className={tone(l.oiChg)}>{big(l.oiChg)}</td>,
         <td key="o" className="relative"><span className={`absolute inset-y-1 ${kind === "ce" ? "right-0 bg-down" : "left-0 bg-up"} rounded opacity-25`} style={{ width: `${((l.oi ?? 0) / maxOi) * 100}%` }} /><span className="relative">{big(l.oi)}</span></td>,
         <td key="l" className={`font-semibold ${itm ? "bg-gold/5" : ""}`}>{fmt(l.ltp)}</td>]
      : Array.from({ length: 6 }, (_, i) => <td key={i}>–</td>);
    return kind === "ce" ? cells : cells.reverse();
  };
  return (
    <Card>
      <h3 className="mb-3 font-semibold">Option chain <span className="text-xs font-normal text-muted">calls left · puts right · bars show OI</span></h3>
      <div className="max-h-[560px] overflow-auto">
        <table className="w-full text-right font-mono text-xs [&_td]:px-2 [&_td]:py-1 [&_th]:px-2 [&_th]:py-1">
          <thead className="sticky top-0 bg-panel text-muted"><tr>{["IV", "Δ", "Vol", "ΔOI", "OI", "LTP"].map((h) => <th key={`c${h}`} className="font-normal">{h}</th>)}<th className="text-center font-normal">Strike</th>{["LTP", "OI", "ΔOI", "Vol", "Δ", "IV"].map((h) => <th key={`p${h}`} className="font-normal">{h}</th>)}</tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.strike} className={`border-t border-line ${r.atm ? "bg-accent/10" : ""}`}>
                {side(r.ce, "ce", r.strike < spot)}<td className="bg-ink text-center font-bold">{fmt(r.strike)}</td>{side(r.pe, "pe", r.strike > spot)}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  );
}

// ================================================================== Positions
function PositionsTab({ prefill, active }: { prefill: Prefill | null; active: boolean }) {
  const [positions, setPositions] = useState<StoredPosition[]>([]);
  const [err, setErr] = useState("");
  const [note, setNote] = useState("");
  const [busyId, setBusyId] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);
  const load = useCallback(() => api<{ positions: StoredPosition[] }>("/api/agent/positions").then((d) => setPositions(d.positions)).catch((e) => setErr(e.message)), []);
  useEffect(() => {
    if (!active) return;
    load();
    const t = setInterval(load, 15_000);
    return () => clearInterval(t);
  }, [active, load]);
  useEffect(() => {
    const f = formRef.current;
    if (!prefill || !f) return;
    const set = (k: string, v: unknown) => { const el = f.elements.namedItem(k) as HTMLInputElement | null; if (el) el.value = v === null || v === undefined ? "" : String(v); };
    set("symbol", prefill.symbol); set("expiry", prefill.expiry); set("strike", prefill.strike); set("right", prefill.right); set("style", prefill.style);
    set("entryPrice", prefill.entryPrice); set("stopLoss", prefill.stopLoss); set("target1", prefill.target1); set("target2", prefill.target2);
    set("underlyingStop", prefill.underlyingStop); set("qty", prefill.lot ?? "");
    (f.elements.namedItem("entryPrice") as HTMLInputElement)?.focus();
  }, [prefill]);

  const submit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = e.currentTarget; // React clears currentTarget once the handler awaits
    if (saving) return;
    setErr(""); setNote(""); setSaving(true);
    const fd = Object.fromEntries(new FormData(form)) as Record<string, string>;
    try {
      const r = await post<{ position: StoredPosition; warning?: string }>("/api/agent/positions", fd);
      setNote(`Monitoring #${r.position.id} ${r.position.symbol} ${r.position.strike} ${r.position.right}.${r.warning ? ` ⚠️ ${r.warning}` : ""}`);
      form.reset();
      load();
    } catch (x) {
      setErr((x as Error).message);
    }
    setSaving(false);
  };
  const act = async (id: number, body: Record<string, unknown>) => {
    setBusyId(id); setErr("");
    try { await post(`/api/agent/positions/${id}`, body); } catch (x) { setErr((x as Error).message); }
    setBusyId(null); load();
  };
  const edit = async (p: StoredPosition) => {
    const sl = prompt("Stop loss", String(p.stopLoss)); if (sl === null) return;
    const t1 = prompt("Target 1", String(p.target1)); if (t1 === null) return;
    const t2 = prompt("Target 2", String(p.target2)); if (t2 === null) return;
    setBusyId(p.id);
    try { await post(`/api/agent/positions/${p.id}`, { stopLoss: sl, target1: t1, target2: t2 }, "PATCH"); } catch (x) { setErr((x as Error).message); }
    setBusyId(null); load();
  };
  const open = positions.filter((p) => p.status === "OPEN");
  const closed = positions.filter((p) => p.status === "CLOSED");

  return (
    <div className="space-y-5">
      <Card>
        <h3 className="mb-3 font-semibold">I bought an option</h3>
        <form ref={formRef} onSubmit={submit} className="grid items-end gap-3 sm:grid-cols-3 lg:grid-cols-6">
          {[["symbol", "Symbol", "text", true], ["expiry", "Expiry", "date", true], ["strike", "Strike", "number", true]].map(([n, l, t, r]) => (
            <label key={n as string} className="text-xs text-muted">{l as string}<input name={n as string} type={t as string} step="any" required={r as boolean} className={input} /></label>
          ))}
          <label className="text-xs text-muted">Type<select name="right" className={input}><option>CE</option><option>PE</option></select></label>
          <label className="text-xs text-muted">Qty (units)<input name="qty" type="number" min="1" required className={input} /></label>
          <label className="text-xs text-muted">Buy price<input name="entryPrice" type="number" step="any" placeholder="live if empty" className={input} /></label>
          <label className="text-xs text-muted">Style<select name="style" className={input}><option value="intraday">Intraday</option><option value="positional">Positional</option></select></label>
          {[["stopLoss", "Stop loss"], ["target1", "Target 1"], ["target2", "Target 2"], ["underlyingStop", "Spot invalidation"]].map(([n, l]) => (
            <label key={n} className="text-xs text-muted">{l} <span className="opacity-70">(optional)</span><input name={n} type="number" step="any" className={input} /></label>
          ))}
          <button className={primary} type="submit" disabled={saving}>{saving ? "Saving…" : "Start monitoring"}</button>
        </form>
        {note && <p className="mt-3 text-sm text-up">{note}</p>}
        {err && <p role="alert" className="mt-3 text-sm text-down">{err}</p>}
        <p className="mt-3 text-xs text-muted">The scheduler checks open positions every minute in market hours; &quot;Refresh now&quot; checks immediately.</p>
      </Card>

      {open.length === 0 ? <Card><p className="text-sm text-muted">No open positions. Log one above, press &quot;I bought this&quot; on a recommendation, or send /bought to the Telegram bot.</p></Card> : open.map((p) => {
        const ltp = p.lastLtp ?? p.entryPrice;
        const pnl = (ltp - p.entryPrice) * p.qty;
        const pct = (ltp / p.entryPrice - 1) * 100;
        const llm = p.lastLlm;
        return (
          <Card key={p.id} className="grid gap-5 lg:grid-cols-[1.2fr_1fr]">
            <div className="space-y-3">
              <h3 className="font-semibold">{p.symbol} {p.strike} {p.right} <span className="text-xs font-normal text-muted">exp {p.expiry} · {p.style} · qty {p.qty} · #{p.id}</span></h3>
              <div className="flex flex-wrap items-center gap-4">
                <span className={`font-mono text-2xl font-semibold ${tone(pnl)}`}>{rupee(pnl)} <span className="text-sm">({pct.toFixed(1)}%)</span></span>
                <Badge v={p.advice?.action ?? "HOLD"} />
                <span className="text-sm text-muted">LTP <b className={tone(pct)}>{fmt(ltp)}</b> · spot {fmt(p.lastSpot)} · IV {p.lastIv ? `${(p.lastIv * 100).toFixed(1)}%` : "–"} · high {fmt(p.hwm)}</span>
              </div>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
                <Lv label="Entry" value={fmt(p.entryPrice)} /><Lv label="Stop loss" value={fmt(p.stopLoss)} cls="text-down" />
                <Lv label={`T1${p.t1Hit ? " ✓" : ""}`} value={fmt(p.target1)} cls="text-up" /><Lv label="T2" value={fmt(p.target2)} cls="text-up" /><Lv label="Spot stop" value={fmt(p.underlyingStop)} />
              </div>
              <p className="text-xs text-muted">Updated {p.lastUpdate ? new Date(p.lastUpdate).toLocaleTimeString("en-IN") : "–"}</p>
              <div className="flex flex-wrap gap-2">
                <button className={btn} disabled={busyId === p.id} onClick={() => act(p.id, { action: "refresh" })}>Refresh now</button>
                <button className={btn} disabled={busyId === p.id} onClick={() => act(p.id, { action: "ask" })}>{busyId === p.id ? "Working…" : "Ask Claude"}</button>
                <button className={btn} disabled={busyId === p.id} onClick={() => edit(p)}>Edit SL / targets</button>
                <button className={`${btn} border-down text-down`} disabled={busyId === p.id} onClick={() => { const px = prompt("Exit price (blank = last price):"); if (px !== null) act(p.id, { action: "close", exitPrice: px }); }}>I exited</button>
              </div>
            </div>
            <div className="space-y-2 text-sm">
              <p className="text-xs text-muted">Monitor says</p>
              {p.advice?.alerts.length ? p.advice.alerts.map((a) => <AlertLine key={a.code} level={a.level} message={a.message} />) : <p className="text-muted">No rule alerts. Thesis intact.</p>}
              {llm && (isErr(llm) ? <p className="text-gold">{llm.error}</p> : (
                <div className="pt-2">
                  <p className="text-xs text-muted">Claude {llm.at ? `(${new Date(llm.at).toLocaleTimeString("en-IN")})` : ""}</p>
                  <p className="flex flex-wrap items-center gap-2"><Badge v={llm.action} />{llm.new_stop_loss ? <span>new SL <b>{fmt(llm.new_stop_loss)}</b></span> : null}<b>{llm.headline}</b></p>
                  <ul className="mt-1 list-disc pl-5">{llm.rationale.map((r) => <li key={r}>{r}</li>)}</ul>
                </div>
              ))}
            </div>
          </Card>
        );
      })}

      {closed.length > 0 && (
        <Card>
          <h3 className="mb-3 font-semibold">Closed</h3>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-left text-xs text-muted"><tr><th className="p-1.5">#</th><th className="p-1.5">Contract</th><th className="p-1.5">Qty</th><th className="p-1.5">Entry</th><th className="p-1.5">Exit</th><th className="p-1.5">P&amp;L</th><th className="p-1.5">Closed</th><th /></tr></thead>
              <tbody>{closed.map((p) => {
                const pnl = ((p.exitPrice ?? 0) - p.entryPrice) * p.qty;
                return (
                  <tr key={p.id} className="border-t border-line font-mono">
                    <td className="p-1.5">{p.id}</td><td className="p-1.5">{p.symbol} {p.strike} {p.right} {p.expiry}</td><td className="p-1.5">{p.qty}</td>
                    <td className="p-1.5">{fmt(p.entryPrice)}</td><td className="p-1.5">{fmt(p.exitPrice)}</td><td className={`p-1.5 ${tone(pnl)}`}>{rupee(pnl)}</td>
                    <td className="p-1.5">{p.exitTime ? new Date(p.exitTime).toLocaleString("en-IN") : "–"}</td>
                    <td className="p-1.5"><button aria-label={`Delete record ${p.id}`} className={btn} onClick={async () => { if (confirm("Delete this record?")) { await api(`/api/agent/positions/${p.id}`, { method: "DELETE" }); load(); } }}>✕</button></td>
                  </tr>
                );
              })}</tbody>
            </table>
          </div>
        </Card>
      )}
    </div>
  );
}

function AlertLine({ level, message, ts }: { level: string; message: string; ts?: string }) {
  const cls = level === "exit" ? "border-down bg-down/10" : level === "warn" ? "border-gold" : "border-accent";
  return <div className={`rounded-r-md border-l-2 bg-ink px-2 py-1 ${cls}`}>{ts && <span className="mr-2 text-xs text-muted">{new Date(ts).toLocaleString("en-IN", { dateStyle: "short", timeStyle: "short" })}</span>}{message}</div>;
}

// ================================================================== Alerts & setup
function AlertsTab({ settings, onSaved, reload }: { settings: SettingsView | null; onSaved: (s: SettingsView) => void; reload: () => void }) {
  const [alerts, setAlerts] = useState<AlertRow[]>([]);
  const [msg, setMsg] = useState("");
  const [scanRows, setScanRows] = useState<{ symbol: string; style: string; action: string; score: number; summary: string; claude: string | null; status: string; error?: string }[]>([]);
  const [scanning, setScanning] = useState(false);
  const seen = useRef(0);
  useEffect(() => {
    const load = () => api<{ alerts: AlertRow[] }>("/api/agent/alerts").then((d) => {
      const newest = d.alerts[0]?.id ?? 0;
      if (seen.current && newest > seen.current && typeof Notification !== "undefined" && Notification.permission === "granted") {
        d.alerts.filter((a) => a.id > seen.current && a.level !== "info").forEach((a) => new Notification(a.level === "exit" ? "EXIT signal" : "Options Agent", { body: a.message }));
      }
      seen.current = Math.max(seen.current, newest);
      setAlerts(d.alerts);
    }).catch(() => {});
    load();
    const t = setInterval(load, 30_000);
    return () => clearInterval(t);
  }, []);

  const save = async (patch: Partial<Pick<AgentSettings, "scan" | "telegram" | "monitor">>) => {
    setMsg("");
    try { onSaved(await post<SettingsView>("/api/agent/settings", patch)); setMsg("Saved."); } catch (e) { setMsg((e as Error).message); }
  };
  const tg = async (action: "webhook" | "test") => {
    setMsg("");
    try { const r = await post<{ ok: boolean; description?: string }>("/api/agent/telegram/setup", { action }); setMsg(r.description ?? (action === "test" ? "Test message sent." : "Done.")); } catch (e) { setMsg((e as Error).message); }
    reload();
  };
  const scanNow = async (send: boolean) => {
    setScanning(true); setMsg("");
    try { const r = await post<{ rows: typeof scanRows }>("/api/agent/scan", { send }); setScanRows(r.rows); } catch (e) { setMsg((e as Error).message); }
    setScanning(false);
  };
  if (!settings) return <Card><p className="text-sm text-muted">Loading…</p></Card>;
  const s = settings.scan, st = settings.status;
  const check = (ok: boolean, label: React.ReactNode) => <li className="flex gap-2"><span className={ok ? "text-up" : "text-gold"}>{ok ? "✓" : "○"}</span><span>{label}</span></li>;

  return (
    <div className="space-y-5">
      <Card>
        <h3 className="mb-2 font-semibold">Setup checklist</h3>
        <ul className="space-y-1.5 text-sm">
          {check(st.claude, <>Claude: ANTHROPIC_API_KEY set {st.claude ? `(model ${st.model})` : "(add it in Vercel → Settings → Environment Variables)"}</>)}
          {check(st.isOwner, <>Background jobs act for <b>{st.ownerEmail ?? "nobody"}</b>{st.isOwner ? " (you)" : `: set AGENT_OWNER_EMAIL=${st.youEmail}`}</>)}
          {check(st.cronSecret, <>CRON_SECRET set (protects the scheduler URL)</>)}
          {check(Boolean(st.lastCron && minsAgo(st.lastCron.at) < 10), <>Scheduler calling <code className="text-xs">/api/cron/agent</code> every minute: {st.lastCron ? `last run ${minsAgo(st.lastCron.at)} min ago · ${st.lastCron.note}` : "never (set up cron-job.org: see docs/options-agent.md)"}</>)}
          {check(st.telegram, <>Telegram: TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID {st.telegramBotOnly ? "(token set; message the bot to get your chat ID once the webhook is on)" : ""}</>)}
          {check(st.webhookSecret, <>TELEGRAM_WEBHOOK_SECRET set (needed for Telegram commands)</>)}
        </ul>
        <div className="mt-3 flex flex-wrap gap-2">
          <button className={btn} disabled={!st.webhookSecret} onClick={() => tg("webhook")}>Connect Telegram commands (webhook)</button>
          <button className={btn} disabled={!st.telegram} onClick={() => tg("test")}>Send test message</button>
          <button className={btn} onClick={() => typeof Notification !== "undefined" && Notification.requestPermission()}>Enable desktop notifications</button>
        </div>
        {msg && <p className="mt-2 text-sm text-soft">{msg}</p>}
      </Card>

      <Card>
        <h3 className="mb-3 font-semibold">Auto-scan</h3>
        <ScanForm key={JSON.stringify(s)} scan={s} onSave={(scan) => save({ scan })} />
        <div className="mt-4 flex flex-wrap gap-2">
          <button className={btn} disabled={scanning} onClick={() => scanNow(false)}>{scanning ? "Scanning…" : "Scan now"}</button>
          <button className={btn} disabled={scanning || !st.telegram} onClick={() => scanNow(true)}>Scan now + send to Telegram</button>
        </div>
        {scanRows.length > 0 && (
          <table className="mt-3 w-full text-sm">
            <tbody>{scanRows.map((r) => (
              <tr key={`${r.symbol}${r.style}`} className="border-t border-line">
                <td className="p-1.5 font-semibold">{r.symbol}</td><td className="p-1.5 text-muted">{r.style}</td>
                <td className={`p-1.5 font-mono ${r.score >= 22 ? "text-up" : r.score <= -22 ? "text-down" : ""}`}>{r.score > 0 ? "+" : ""}{r.score}</td>
                <td className="p-1.5"><Badge v={r.action} /></td><td className="p-1.5">{r.claude ? <Badge v={r.claude} /> : "–"}</td>
                <td className="p-1.5">{r.error ?? r.summary} {r.status && <b>{r.status}</b>}</td>
              </tr>
            ))}</tbody>
          </table>
        )}
      </Card>

      <Card>
        <h3 className="mb-3 font-semibold">Notifications</h3>
        <div className="flex flex-wrap items-end gap-4 text-sm">
          <label className="text-xs text-muted">Telegram alert level
            <select className={input} value={settings.telegram.minLevel} onChange={(e) => save({ telegram: { ...settings.telegram, minLevel: e.target.value as "info" | "warn" | "exit" } })}>
              <option value="exit">Exit signals only</option><option value="warn">Warnings and exits</option><option value="info">Everything</option>
            </select>
          </label>
          <label className="flex items-center gap-2"><input type="checkbox" checked={settings.telegram.sendRecos} onChange={(e) => save({ telegram: { ...settings.telegram, sendRecos: e.target.checked } })} /> Send scan recommendations</label>
          <label className="flex items-center gap-2"><input type="checkbox" checked={settings.monitor.autoClaude} onChange={(e) => save({ monitor: { autoClaude: e.target.checked } })} /> Ask Claude automatically on position alerts</label>
        </div>
      </Card>

      <Card>
        <h3 className="mb-3 font-semibold">Alerts</h3>
        <div className="space-y-1 text-sm">{alerts.length ? alerts.map((a) => <AlertLine key={a.id} level={a.level} message={`#${a.positionId ?? "–"} ${a.message}`} ts={a.ts} />) : <p className="text-muted">No alerts yet.</p>}</div>
      </Card>
    </div>
  );
}

function ScanForm({ scan, onSave }: { scan: AgentSettings["scan"]; onSave: (s: AgentSettings["scan"]) => void }) {
  const [v, setV] = useState({ ...scan, symbolsText: scan.symbols.join(", ") });
  return (
    <form className="grid items-end gap-3 sm:grid-cols-2 lg:grid-cols-6" onSubmit={(e) => { e.preventDefault(); const { symbolsText, ...rest } = v; onSave({ ...rest, symbols: symbolsText.split(",").map((x) => x.trim()).filter(Boolean) }); }}>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={v.enabled} onChange={(e) => setV({ ...v, enabled: e.target.checked })} /> Enabled</label>
      <label className="text-xs text-muted lg:col-span-2">Watchlist (comma separated, max 10)<input className={input} value={v.symbolsText} onChange={(e) => setV({ ...v, symbolsText: e.target.value })} /></label>
      <label className="text-xs text-muted">Every (min)<input className={input} type="number" min={5} step={5} value={v.interval} onChange={(e) => setV({ ...v, interval: Number(e.target.value) })} /></label>
      <label className="text-xs text-muted lg:col-span-2">Window (IST)<span className="flex gap-1"><input aria-label="Scan start" className={input} value={v.start} onChange={(e) => setV({ ...v, start: e.target.value })} /><input aria-label="Scan end" className={input} value={v.end} onChange={(e) => setV({ ...v, end: e.target.value })} /></span></label>
      <label className="text-xs text-muted">Claude in scans
        <select className={input} value={v.llm} onChange={(e) => setV({ ...v, llm: e.target.value as typeof v.llm })}>
          <option value="on_signal">Only on signals (cheapest)</option><option value="always">Every symbol</option><option value="never">Never</option>
        </select>
      </label>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={v.styles.includes("intraday")} onChange={(e) => setV({ ...v, styles: e.target.checked ? [...new Set([...v.styles, "intraday" as const])] : v.styles.filter((x) => x !== "intraday") })} /> Intraday</label>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={v.styles.includes("positional")} onChange={(e) => setV({ ...v, styles: e.target.checked ? [...new Set([...v.styles, "positional" as const])] : v.styles.filter((x) => x !== "positional") })} /> Positional</label>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={v.quiet} onChange={(e) => setV({ ...v, quiet: e.target.checked })} /> Quiet (only new signals)</label>
      <label className="text-xs text-muted">No intraday entries after<input className={input} value={v.intradayCutoff} onChange={(e) => setV({ ...v, intradayCutoff: e.target.value })} /></label>
      <button className={primary} type="submit">Save scan settings</button>
    </form>
  );
}
