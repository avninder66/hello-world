import { useEffect, useState } from "react";
import { addMonths, fmtDate, fmtDay, fmtMonth } from "@shared/dates.ts";
import { ageing } from "@shared/finance/ageing.ts";
import { runForecast } from "@shared/finance/forecast.ts";
import { cashTotal, lastCompleteMonth, monthsBetween, totals } from "@shared/finance/metrics.ts";
import { money, plural } from "@shared/format.ts";
import { call, message, useCall, type Out } from "./api";
import { Chart } from "./charts";
import { ActionButton, Form, Submit, type State } from "./forms";
import { Link, useTitle } from "./router";

type Role = Out<"me">["role"];
const Problem = ({ error }: { error?: Error }) => (error ? <p className="msg bad">{error.message}</p> : <p className="sub">Loading…</p>);

export function Clients({ role }: { role: Role }) {
  const { data, error } = useCall("clients", {});
  useTitle(role === "client" ? "My businesses" : "Clients");
  if (!data) return <Problem error={error} />;
  const rows = [...data].sort((x, y) => y.urgent - x.urgent || (x.figures?.lowest ?? 0) - (y.figures?.lowest ?? 0)), short = rows.filter((r) => r.figures?.runsOut).length;
  return <>
    <div className="head"><div><h1>{role === "client" ? "My businesses" : "Clients"}</h1>{rows.length > 0 && role !== "client" && <p className="sub">{short ? `${plural(short, "client")} forecast to run out of cash in the next 13 weeks.` : "No client is forecast to run out of cash in the next 13 weeks."}</p>}</div></div>
    {rows.length === 0 ? <div className="empty"><h2>No clients yet</h2><p>{role === "admin" ? <>Connect Xero on the <Link href="/practice">Practice page</Link> to add them.</> : "Ask your practice administrator to give you access."}</p></div> :
      <div className="scroll"><table className="list"><thead><tr><th>Client</th><th className="n">Cash today</th><th className="n">Lowest in 13 weeks</th><th className="n">Overdue from customers</th><th>Needs attention</th><th>Figures from</th></tr></thead><tbody>
        {rows.map((c) => { const s = c.figures; return <tr key={c.id}>
          <th><Link href={`/clients/${c.id}`}>{c.name}</Link>{!c.live && <span className="tag">Demo</span>}</th>
          {s ? <><td className="n">{money(s.cash, s.currency)}</td><td className={"n" + (s.lowest < 0 ? " neg" : "")}>{money(s.lowest, s.currency)}</td><td className="n">{money(Math.max(0, s.overdue), s.currency)}</td>
            <td>{c.alerts ? <Link href={`/clients/${c.id}/alerts`} className={c.urgent ? "flag act" : "flag"}>{c.urgent ? `${c.urgent} urgent, ${c.alerts} in all` : plural(c.alerts, "thing") + " to check"}</Link> : "Nothing"}</td></> : <td colSpan={4}>{c.syncError ?? "The first sync starts within five minutes. Refresh to check."}</td>}
          <td>{s ? fmtDate(s.asOf) : "–"}{s && c.syncError && role !== "client" && <span className="flag act"> Sync failed</span>}</td></tr>; })}
      </tbody></table></div>}
  </>;
}

type View = Out<"client">;
export function Combined() {
  const { data, error } = useCall("clients", {}), [picked, setPicked] = useState<number[]>([]), [views, setViews] = useState<Record<number, View>>({}), [problem, setProblem] = useState("");
  useTitle("Combined");
  const need = picked.filter((i) => !views[i]).join();
  useEffect(() => { if (need) for (const i of need.split(",").map(Number)) call("client", { id: i }).then((v) => setViews((x) => ({ ...x, [i]: v })), (e) => { setProblem(message(e)); setPicked((p) => p.filter((x) => x !== i)); }); }, [need]);
  if (!data) return <Problem error={error} />;
  const clients = data.filter((c) => c.figures), rows = clients.flatMap((c) => { const s = picked.includes(c.id) ? views[c.id]?.figures : null; if (!s) return []; const last = lastCompleteMonth(s.asOf); return [{ c, last, asOf: s.asOf, currency: s.currency, cash: cashTotal(s), ar: ageing(s.openItems, "AR", s.asOf).total, ap: ageing(s.openItems, "AP", s.asOf).total, t: totals(monthsBetween(s, addMonths(last, -11), last)), fc: runForecast(s.forecast) }]; });
  const cur = rows[0]?.currency ?? "GBP", mixed = rows.some((r) => r.currency !== cur);
  const cols: [string, (r: (typeof rows)[number]) => number][] = [["Cash", (r) => r.cash], ["Owed by customers", (r) => r.ar], ["Owed to suppliers", (r) => r.ap], ["Sales, 12 months", (r) => r.t.income], ["Net profit, 12 months", (r) => r.t.netProfit], ["Cash after 13 weeks", (r) => r.fc.closing]];
  const stale = new Set(rows.map((r) => r.asOf)).size > 1;
  return <><div className="head"><div><h1>Combined</h1><p className="sub">Add up businesses under common ownership.</p></div></div>
    <fieldset className="pick"><legend>Include</legend>{clients.map((c) => <label key={c.id} className="check"><input type="checkbox" checked={picked.includes(c.id)} onChange={(e) => setPicked((p) => (e.target.checked ? [...p, c.id] : p.filter((x) => x !== c.id)))} />{c.name}</label>)}</fieldset>
    {problem && <p className="msg bad">{problem}</p>}{mixed ? <p className="msg bad">These businesses report in different currencies, so they cannot be added together.</p> : rows.length > 1 && !need ? <>
      <section><div className="scroll"><table><thead><tr><th>Business</th>{cols.map(([l]) => <th key={l} className="n">{l}</th>)}</tr></thead><tbody>{rows.map((r) => <tr key={r.c.id}><td>{r.c.name}</td>{cols.map(([l, f]) => <td key={l} className={"n" + (f(r) < 0 ? " neg" : "")}>{money(f(r), cur)}</td>)}</tr>)}<tr className="total"><th>Combined</th>{cols.map(([l, f]) => <td key={l} className="n">{money(rows.reduce((a, r) => a + f(r), 0), cur)}</td>)}</tr></tbody></table></div>
        <p className="note">A simple addition to {fmtMonth(rows[0].last)}. Trading and balances between these businesses are not removed, so this is not a consolidated account.{stale && " The businesses were last synced on different days."}</p></section>
      <section><h2>Combined cash forecast</h2><Chart title="Combined forecast cash" kind="line" currency={cur} labels={["Today", ...rows[0].fc.weeks.map((w) => fmtDay(w.end))]} series={[{ name: "Combined cash", colour: "var(--s1)", values: [rows.reduce((a, r) => a + r.cash, 0), ...rows[0].fc.weeks.map((_, i) => rows.reduce((a, r) => a + r.fc.weeks[i].closing, 0))] }]} /></section></> : <div className="empty"><h2>{need ? "Loading…" : "Pick two or more businesses"}</h2></div>}</>;
}

const ROLE = { admin: "Administrator", staff: "Staff", client: "Client" } as const;
const NOTE: Record<string, string> = { connected: "Xero is connected. Each organisation appears in the client list and syncs within a few minutes.", cancelled: "Xero sign-in was cancelled.", failed: "Xero could not be connected. Try again." };
export function Practice({ xero }: { xero: string | null }) {
  const { data: d, error, reload } = useCall("practice", {}), note = NOTE[xero ?? ""];
  useTitle("Practice");
  if (!d) return <Problem error={error} />;
  const { clients, people, log } = d, ticked = (f: FormData) => f.getAll("clients").map(Number), str = (f: FormData, k: string) => String(f.get(k) ?? "").trim();
  async function add(_: State, f: FormData): Promise<State> {
    try { const r = await call("addPerson", { name: str(f, "name"), email: str(f, "email"), role: str(f, "role") as Role, clients: ticked(f) }); await reload(); return { ok: `Send this link to ${str(f, "name")}. It works once and expires in 7 days.`, link: r.link }; } catch (e) { return { error: message(e) }; }
  }
  async function update(_: State, f: FormData): Promise<State> {
    try { const r = await call("updatePerson", { id: Number(f.get("id")), do: str(f, "do") as "access", clients: ticked(f) }); await reload(); return r.link ? { ok: "New link. It works once, expires in 7 days, and resets their password and authenticator app.", link: r.link } : { ok: "Saved." }; } catch (e) { return { error: message(e) }; }
  }
  const boxes = (on: Set<number>) => <div className="boxes">{clients.map((c) => <label key={c.id} className="check"><input type="checkbox" name="clients" value={c.id} defaultChecked={on.has(c.id)} />{c.name}</label>)}</div>;
  return <><div className="head"><h1>Practice</h1></div>{note && <p className="msg" role="status">{note}</p>}
    <section><h2>Connections</h2>
      {d.xeroReady ? <p><ActionButton className="btn" busy="Opening Xero…" action={async () => { window.location.href = (await call("xeroConnect", {})).url; }}>Connect Xero organisations</ActionButton></p> : <div className="msg">Xero is not set up yet. Create a Web app at developer.xero.com with this redirect address, then save its keys in Supabase as XERO_CLIENT_ID and XERO_CLIENT_SECRET.<pre>{d.redirectUri}</pre></div>}
      {d.connections.map((c) => <p key={c.id}><b>{c.label}</b>: {clients.filter((x) => x.connection_id === c.id).map((x) => x.name).join(", ") || "no organisations"}. {c.status === "ok" ? "Working." : <span className="neg">Access expired. Connect again.</span>}</p>)}
      <p>Access to Xero is read-only. Claude is {d.aiReady ? "connected" : "not connected, so chat and AI commentary are off"}.</p>
      {clients.some((c) => !c.live) ? <ActionButton action={async () => { await call("removeDemo", {}); await reload(); }} confirm="Remove the demo clients and everything saved against them?">Remove demo clients</ActionButton> : <ActionButton action={async () => { await call("addDemo", {}); await reload(); }}>Add four invented demo clients</ActionButton>}</section>
    <section><h2>People</h2><ul className="people">{people.map((p) => <li key={p.id}><details><summary><b>{p.name}</b> <span>{p.email ?? "No email yet"}</span> <span>{ROLE[p.role]}{!p.active ? ", switched off" : !p.joined ? ", invited" : ""}</span></summary>
      <Form action={update}><input type="hidden" name="id" value={p.id} />{p.role === "admin" ? <p>Administrators see every client.</p> : boxes(new Set(p.clients))}<div className="row">{p.role !== "admin" && <Submit value="access">Save access</Submit>}<Submit value="link" className="btn quiet">New sign-in link</Submit><Submit value="toggle" className="btn quiet">{p.active ? "Switch off login" : "Switch on login"}</Submit></div></Form></details></li>)}</ul>
      <h3>Add someone</h3><Form className="adder" action={add}><div className="three"><label>Name<input name="name" required /></label><label>Email<input name="email" type="email" required /></label><label>Role<select name="role" defaultValue="client"><option value="client">Client: sees their own figures and published packs</option><option value="staff">Staff: works on the clients ticked below</option><option value="admin">Administrator: everything</option></select></label></div>{clients.length > 0 && <fieldset><legend>Can see</legend>{boxes(new Set())}</fieldset>}<Submit>Add and create sign-in link</Submit></Form></section>
    <section><h2>Recent activity</h2><div className="scroll"><table><thead><tr><th>When</th><th>Who</th><th>What</th><th>Client</th></tr></thead><tbody>{log.map((l) => <tr key={l.id}><td>{new Date(l.at).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "Europe/London" })}</td><td>{l.who ?? "Automatic"}</td><td>{l.action}</td><td>{l.client ?? ""}</td></tr>)}</tbody></table></div></section></>;
}
