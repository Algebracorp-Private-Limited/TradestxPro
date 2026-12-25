"use client";
import Link from "next/link";
import { useRef, useState } from "react";
import type { ChatAnswer } from "@/lib/intelligence/xi/chat-server";

type Turn = { q: string; a: ChatAnswer | null; error: string | null };

/** XI.21 conversation over verified research. Answers come from the server; nothing is generated in the browser. */
export function XiChat({ examples }: { examples: string[] }) {
  const [turns, setTurns] = useState<Turn[]>([]);
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState(false);
  const end = useRef<HTMLDivElement>(null);
  const ask = async (question: string) => {
    if (!question.trim() || busy) return;
    setBusy(true); setQ("");
    setTurns((t) => [...t, { q: question, a: null, error: null }]);
    const r = await fetch("/api/agent/xintelligence/chat", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ question }) }).catch(() => null);
    const body = r ? await r.json().catch(() => null) : null;
    setTurns((t) => t.map((x, i) => (i === t.length - 1 ? { ...x, a: r?.ok ? (body as ChatAnswer) : null, error: r?.ok ? null : (body?.error ?? "The request failed.") } : x)));
    setBusy(false);
    setTimeout(() => end.current?.scrollIntoView({ behavior: "smooth" }), 50);
  };
  return (
    <div className="space-y-3" data-testid="xi-chat">
      <div className="flex flex-wrap gap-1">{examples.slice(0, 8).map((e) => <button key={e} type="button" onClick={() => ask(e)} className="rounded-full border border-purple-500/40 bg-purple-500/5 px-2 py-0.5 text-[11px] text-purple-700 hover:bg-purple-500/10">{e}</button>)}</div>
      <div className="space-y-3">
        {turns.map((t, i) => (
          <div key={i} className="space-y-2">
            <p className="ml-auto w-fit max-w-[90%] rounded-xl bg-sky-600 px-3 py-2 text-sm text-white">{t.q}</p>
            <div className="max-w-full rounded-xl border border-line bg-panel p-3 text-xs" data-testid="xi-chat-answer">
              {!t.a && !t.error && <p className="text-muted">Looking it up…</p>}
              {t.error && <p className="text-down">{t.error}</p>}
              {t.a && <>
                {t.a.intent === "execution" && <p className="mb-1 font-semibold text-amber-700">Refused: no orders from chat</p>}
                {t.a.lines.map((l, j) => <p key={j} className="leading-relaxed">{l}</p>)}
                {t.a.table && <div className="mt-2 overflow-x-auto"><table className="w-full min-w-[480px]"><thead className="text-muted"><tr>{t.a.table.head.map((h) => <th key={h} className="px-1 text-left font-medium">{h}</th>)}</tr></thead><tbody>{t.a.table.rows.map((r, k) => <tr key={k} className="border-t border-line">{r.map((c, m) => <td key={m} className="px-1 py-0.5">{c === null ? "—" : String(c)}</td>)}</tr>)}</tbody></table></div>}
                {t.a.notices.map((n) => <p key={n} className="mt-1 text-amber-700">{n}</p>)}
                {t.a.links.length > 0 && <p className="mt-2 flex flex-wrap gap-3">{t.a.links.map((l) => <Link key={l.href} href={l.href} className="text-sky-600 underline">{l.label}</Link>)}</p>}
                {t.a.sources.length > 0 && <p className="mt-1 text-[10px] text-purple-700">Source: {t.a.sources.join(" · ")}</p>}
              </>}
            </div>
          </div>
        ))}
        <div ref={end} />
      </div>
      <form onSubmit={(e) => { e.preventDefault(); ask(q); }} className="flex gap-2 pr-12 xl:pr-0">
        <input value={q} onChange={(e) => setQ(e.target.value)} maxLength={500} placeholder="Ask about today's recommendations, a contract, the market, risk…" className="min-w-0 flex-1 rounded-lg border border-line bg-panel px-3 py-2 text-sm" aria-label="Question" />
        <button disabled={busy} className="rounded-lg bg-purple-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">Ask</button>
      </form>
    </div>
  );
}
