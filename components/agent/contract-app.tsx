"use client";

import { useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import type { ContractAnalysis } from "@/lib/agent/contract";
import type { ClaudeContractReview } from "@/lib/agent/llm";
import { TradeMathCard } from "./trade-math";
import { GreekTable } from "./opportunities";
import { api, post, fmt, isErr, Card, Lv, Conviction, btn, primary, type LlmError } from "./ui";

export type Res = { analysis: ContractAnalysis; biasReasons: string[]; meta: { spotSource: string; broker: string | null; asOf: string } };
const VERDICT_CLS: Record<string, string> = { FAVOURABLE: "bg-up/20 text-up", NEUTRAL: "bg-gold/20 text-gold", UNFAVOURABLE: "bg-down/20 text-down", TAKE: "bg-up/20 text-up", WAIT: "bg-gold/20 text-gold", AVOID: "bg-down/20 text-down" };
const Tag = ({ v }: { v: string }) => <span className={`rounded-md px-2 py-0.5 text-xs font-bold ${VERDICT_CLS[v] ?? "bg-white/10"}`}>{v}</span>;

/** One contract, bought or sold: verdict, levels, Greeks in rupees, P&L chart and scenarios, Claude on request. */
export function ContractApp() {
  const sp = useSearchParams();
  const q = { symbol: sp.get("symbol") ?? "", style: sp.get("style") ?? "intraday", expiry: sp.get("expiry") ?? "", strike: sp.get("strike") ?? "", right: sp.get("right") ?? "", side: sp.get("side") ?? "BUY" };
  const qs = new URLSearchParams(q).toString();
  // One fetch per query string and refresh; "busy" is derived (the loaded key lags the wanted key).
  const [nonce, setNonce] = useState(0);
  const want = `${qs}#${nonce}`;
  const [loaded, setLoaded] = useState<{ key: string; res: Res | null; err: string }>({ key: "", res: null, err: "" });
  const [review, setReview] = useState<{ key: string; r: ClaudeContractReview | LlmError } | null>(null);
  const [asking, setAsking] = useState(false);
  useEffect(() => {
    let live = true;
    api<Res>(`/api/agent/contract?${qs}`)
      .then((r) => live && setLoaded({ key: want, res: r, err: "" }))
      .catch((e) => live && setLoaded({ key: want, res: null, err: (e as Error).message }));
    return () => { live = false; };
  }, [qs, want]);
  const busy = loaded.key !== want;
  const res = loaded.res, err = loaded.err;
  const load = () => setNonce((n) => n + 1);

  const ask = () => {
    setAsking(true);
    post<{ review: ClaudeContractReview | LlmError }>("/api/agent/contract", q).then((d) => setReview({ key: qs, r: d.review })).catch((e) => setReview({ key: qs, r: { error: e.message } })).finally(() => setAsking(false));
  };
  return <ContractView q={q} res={res} err={err} busy={busy} onRefresh={load} review={review?.key === qs ? review.r : null} asking={asking} onAsk={ask} />;
}

type Query = { symbol: string; style: string; expiry: string; strike: string; right: string; side: string };
export function ContractView({ q, res, err, busy, onRefresh, review, asking, onAsk }: { q: Query; res: Res | null; err: string; busy: boolean; onRefresh: () => void; review: ClaudeContractReview | LlmError | null; asking: boolean; onAsk: () => void }) {
  const ask = onAsk, load = onRefresh;
  const other = (k: "side" | "style", v: string) => `/agent/contract?${new URLSearchParams({ ...q, [k]: v })}`;
  const a = res?.analysis;
  const sell = q.side === "SELL";
  const L = a?.levels;
  const rr = L ? (sell ? (L.entry - L.target1) / Math.max(L.stopLoss - L.entry, 0.01) : (L.target1 - L.entry) / Math.max(L.entry - L.stopLoss, 0.01)) : null;

  return (
    <div className="space-y-5">
      <nav className="flex flex-wrap items-center gap-2 text-sm text-muted">
        <a href="/agent" className="rounded-md border border-line px-2.5 py-1 hover:bg-white/5 hover:text-white">← Options Agent</a>
        <span>/</span><span>{q.symbol} {q.strike} {q.right}</span>
      </nav>
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">
            <span className={sell ? "text-down" : "text-up"}>{sell ? "SELL" : "BUY"}</span> {q.symbol} {fmt(Number(q.strike))} {q.right}
          </h1>
          <p className="text-sm text-muted">Expiry {q.expiry} · {q.style}{a ? ` · spot ${fmt(a.spot)} · LTP ₹${fmt(a.ltp)}${a.ivPct !== null ? ` · IV ${a.ivPct}%` : ""}` : ""}</p>
        </div>
        <div className="flex flex-wrap gap-2 text-sm">
          <a className={btn} href={other("side", sell ? "BUY" : "SELL")}>Switch to {sell ? "Buy" : "Sell"}</a>
          <a className={btn} href={other("style", q.style === "intraday" ? "positional" : "intraday")}>Switch to {q.style === "intraday" ? "positional" : "intraday"}</a>
          <button className={btn} onClick={load} disabled={busy}>Refresh</button>
        </div>
      </header>

      {err && <Card><p className="text-sm text-down">{err}</p></Card>}
      {busy && !a && <Card><p className="text-sm text-muted">Fetching the live option chain and computing the analysis…</p></Card>}

      {a && L && (
        <>
          <div className="grid gap-4 lg:grid-cols-2">
            <Card className="space-y-3">
              <h2 className="font-semibold">Recommendation (rule engine)</h2>
              <p className="flex flex-wrap items-center gap-2"><Tag v={a.verdict} /> <Conviction v={a.conviction} />
                <span className="text-sm text-muted">Model chance of profit at expiry: <b className="text-white">{a.popPct !== null ? `${Math.round(a.popPct)}%` : "–"}</b></span></p>
              <ul className="list-disc space-y-1 pl-5 text-sm">{a.reasons.map((r) => <li key={r}>{r}</li>)}</ul>
              {res!.biasReasons.length > 0 && <details className="text-xs text-muted"><summary className="cursor-pointer">Why the bias is {a.biasScore > 0 ? "+" : ""}{a.biasScore}</summary><ul className="mt-1 list-disc pl-5">{res!.biasReasons.map((r) => <li key={r}>{r}</li>)}</ul></details>}
              {a.risks.length > 0 && <ul className="list-disc space-y-1 pl-5 text-xs text-gold">{a.risks.map((r) => <li key={r}>{r}</li>)}</ul>}
              <p className="text-[11px] text-muted">Conviction is the rule engine&apos;s direction fit (0–100) and the chance of profit is a model estimate from IV: neither is a track record. Research tool, not investment advice.</p>
            </Card>
            <Card className="space-y-3">
              <h2 className="font-semibold">Entry, stop loss and targets <span className="text-xs font-normal text-muted">premium per unit</span></h2>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                <Lv label={sell ? "Sell between" : "Buy between"} value={`₹${fmt(L.entryLow)} – ₹${fmt(L.entryHigh)}`} />
                <Lv label={sell ? "Stop loss (buy back at)" : "Stop loss"} value={`₹${fmt(L.stopLoss)}`} cls="text-down" />
                <Lv label={sell ? "Target 1 (50% kept)" : "Target 1"} value={`₹${fmt(L.target1)}`} cls="text-up" />
                <Lv label={sell ? "Target 2 (75% kept)" : "Target 2"} value={`₹${fmt(L.target2)}`} cls="text-up" />
                <Lv label={`Exit if ${a.symbol} crosses`} value={fmt(L.underlyingStop)} />
                <Lv label={sell ? "Exit by" : `${a.symbol} needed for T1`} value={sell ? L.timeExit : fmt(L.underlyingTarget)} />
              </div>
              <p className="text-xs text-muted">Risk : reward to Target 1 = 1 : {rr !== null ? rr.toFixed(1) : "–"} · exit by {L.timeExit}{a.lotSize ? ` · lot ${a.lotSize}` : ""}</p>
              {a.marginNote && <p className="text-xs text-gold">{a.marginNote}</p>}
              <div className="border-t border-line pt-3">
                <div className="flex flex-wrap items-center gap-2">
                  <button className={primary} onClick={ask} disabled={asking}>{asking ? "Asking Claude… (10–40 s)" : review ? "Ask Claude again" : "Ask Claude for a review"}</button>
                  <span className="text-xs text-muted">Claude checks this {sell ? "sale" : "purchase"} against the chain, technicals and these numbers.</span>
                </div>
              </div>
            </Card>
          </div>

          {review && <ClaudeCard r={review} sell={sell} />}

          <Card>
            <h2 className="font-semibold">Greeks in rupees <span className="text-xs font-normal text-muted">{sell ? "signed for the seller" : "signed for the buyer"}</span></h2>
            <GreekTable g={a.greekPnl} />
          </Card>

          <TradeMathCard tm={a.tradeMath} title={sell ? "Seller's P&L" : "Buyer's P&L"} />
          <p className="text-xs text-muted">Chain from {res!.meta.broker ?? res!.meta.spotSource} · as of {new Date(res!.meta.asOf).toLocaleTimeString("en-IN")}</p>
        </>
      )}
    </div>
  );
}

function ClaudeCard({ r, sell }: { r: ClaudeContractReview | LlmError; sell: boolean }) {
  if (isErr(r)) return <Card><p className="text-sm text-down">{r.error}</p></Card>;
  const levels = r.verdict === "TAKE" && r.stop_loss !== null;
  return (
    <Card className="space-y-3">
      <h2 className="flex flex-wrap items-center gap-2 font-semibold">Claude <Tag v={r.verdict} /> <span className="text-sm font-normal text-muted">{r.confidence}% confidence · {r.model}</span></h2>
      <p className="font-semibold">{r.headline}</p>
      {levels && (
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
          <Lv label={sell ? "Sell between" : "Buy between"} value={`₹${fmt(r.entry_low)} – ₹${fmt(r.entry_high)}`} />
          <Lv label="Stop loss" value={`₹${fmt(r.stop_loss)}`} cls="text-down" />
          <Lv label="Target 1" value={`₹${fmt(r.target1)}`} cls="text-up" />
          <Lv label="Target 2" value={`₹${fmt(r.target2)}`} cls="text-up" />
          <Lv label="Spot stop" value={fmt(r.underlying_stop)} />
        </div>
      )}
      <Section title="Why" items={r.rationale} />
      <Section title="How the Greeks help or hurt" items={r.greeks_view} />
      <Section title="Risks" items={r.risks} />
      {r.invalidation && <p className="text-sm"><b>Invalidation:</b> {r.invalidation}</p>}
      {r.better_alternative && <p className="text-sm text-gold"><b>Better alternative:</b> {r.better_alternative}</p>}
    </Card>
  );
}

const Section = ({ title, items }: { title: string; items: string[] }) => items.length ? <div><p className="text-sm font-semibold">{title}</p><ul className="list-disc space-y-1 pl-5 text-sm text-soft">{items.map((x) => <li key={x}>{x}</li>)}</ul></div> : null;
