import { useActionState, useEffect, useRef, useState, useTransition, type ReactNode } from "react";
import { useFormStatus } from "react-dom";
import { message } from "./api";

export type State = { error?: string; ok?: string; link?: string } | null;

export function Submit({ children, className = "btn", value, busy }: { children: ReactNode; className?: string; value?: string; busy?: string }) {
  const { pending, data } = useFormStatus(), mine = pending && (value === undefined || data?.get("do") === value);
  return <button className={className} name={value ? "do" : undefined} value={value} disabled={pending}>{mine ? (busy ?? "Working…") : children}</button>;
}
export function Form({ action, children, className }: { action: (s: State, f: FormData) => Promise<State>; children: ReactNode; className?: string }) {
  const [state, run] = useActionState(action, null), ref = useRef<HTMLFormElement>(null);
  // React clears uncontrolled fields after an action. Stop that, so typed values survive an error or a save.
  useEffect(() => { const el = ref.current, stop = (e: Event) => e.preventDefault(); el?.addEventListener("reset", stop); return () => el?.removeEventListener("reset", stop); }, []);
  return <form ref={ref} action={run} className={className}>{children}<Message state={state} /></form>;
}
function Message({ state }: { state: State }) {
  const [copied, setCopied] = useState(false);
  if (!state) return null;
  return <div className={state.error ? "msg bad" : "msg"} role="status">{state.error ?? state.ok}{state.link && <div className="copy"><input readOnly value={state.link} aria-label="Sign-in link" onFocus={(e) => e.target.select()} /><button type="button" className="btn quiet" onClick={() => navigator.clipboard.writeText(state.link!).then(() => setCopied(true))}>{copied ? "Copied" : "Copy link"}</button></div>}</div>;
}
export function ActionButton({ action, children, busy = "Working…", className = "btn quiet", confirm: ask }: { action: () => Promise<unknown>; children: ReactNode; busy?: string; className?: string; confirm?: string }) {
  const [pending, start] = useTransition(), [error, setError] = useState("");
  return <><button type="button" className={className} disabled={pending} onClick={() => { if (!ask || window.confirm(ask)) start(async () => { setError(""); try { await action(); } catch (e) { setError(message(e)); } }); }}>{pending ? busy : children}</button>{error && <span className="neg" role="alert"> {error}</span>}</>;
}
export const PrintButton = () => <button type="button" className="btn quiet" onClick={() => window.print()}>Print or save as PDF</button>;
