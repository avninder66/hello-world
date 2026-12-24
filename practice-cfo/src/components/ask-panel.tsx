"use client";
import { useEffect, useRef, useState } from "react";
import { askQuestion, clearChat } from "@/app/actions";
import type { Working } from "@/lib/ai";
import { ActionButton } from "./forms";

export interface Msg { role: "user" | "assistant"; text: string; workings?: Working[] }
const bold = (t: string) => t.split(/\*\*(.+?)\*\*/g).map((x, i) => (i % 2 ? <b key={i}>{x}</b> : x));
function Text({ text }: { text: string }) {
  return <>{text.split(/\n{2,}/).map((p, i) => { const lines = p.split("\n"), li = lines.filter((l) => /^\s*[-•]\s/.test(l)), rest = lines.filter((l) => !/^\s*[-•]\s/.test(l)).join(" "); return <div key={i}>{rest && <p>{bold(rest)}</p>}{li.length > 0 && <ul>{li.map((l, k) => <li key={k}>{bold(l.replace(/^\s*[-•]\s/, ""))}</li>)}</ul>}</div>; })}</>;
}
export function AskPanel({ clientId, initial, ready, suggestions }: { clientId: number; initial: Msg[]; ready: boolean; suggestions: string[] }) {
  const [msgs, setMsgs] = useState(initial), [q, setQ] = useState(""), [busy, setBusy] = useState(false), [error, setError] = useState(""), end = useRef<HTMLDivElement>(null);
  useEffect(() => { if (msgs.length > initial.length || busy) end.current?.scrollIntoView({ block: "nearest" }); }, [msgs, busy, initial.length]);
  async function send(text: string) {
    if (!text.trim() || busy) return;
    setBusy(true); setError(""); setQ(""); setMsgs((m) => [...m, { role: "user", text }]);
    const undo = (why: string) => { setError(why); setQ(text); setMsgs((m) => m.slice(0, -1)); };
    try { const r = await askQuestion(clientId, text); if ("error" in r) undo(r.error); else setMsgs((m) => [...m, { role: "assistant", ...r }]); }
    catch { undo("The connection dropped. Try again."); }
    setBusy(false);
  }
  return (
    <div className="ask">
      {!ready && <p className="msg">Chat needs a Claude API key. Add ANTHROPIC_API_KEY on the server and restart. Everything else works without it.</p>}
      {msgs.length === 0 && <div className="starters"><h2>Ask about the figures</h2>{suggestions.map((s) => <button key={s} type="button" disabled={!ready || busy} onClick={() => send(s)}>{s}</button>)}</div>}
      <div className="thread" aria-live="polite">{msgs.map((m, i) => <article key={i} className={m.role}><Text text={m.text} />{!!m.workings?.length && <details><summary>Where this came from</summary><ul>{m.workings.map((w, k) => <li key={k}>{w.label}</li>)}</ul></details>}</article>)}{busy && <article className="assistant wait">Checking the figures…</article>}<div ref={end} /></div>
      {error && <p className="msg bad" role="alert">{error}</p>}
      <form onSubmit={(e) => { e.preventDefault(); void send(q); }}><textarea aria-label="Your question" rows={2} value={q} disabled={!ready} placeholder="Can we afford to hire someone at £35,000?" onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void send(q); } }} /><button className="btn" disabled={!ready || busy || !q.trim()}>Ask</button></form>
      <p className="note">Answers are written by AI from the Xero figures and can be wrong. Check anything important with your accountant.{msgs.length > 0 && <> <ActionButton className="link" confirm="Delete this conversation?" action={async () => { await clearChat(clientId); setMsgs([]); }}>Delete conversation</ActionButton></>}</p>
    </div>
  );
}
