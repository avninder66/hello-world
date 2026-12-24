import { addUser, removeDemo, updateUser } from "../actions";
import { ActionButton, Form, Submit } from "@/components/forms";
import { aiReady } from "@/lib/ai";
import { requireAdmin } from "@/lib/auth";
import { all } from "@/lib/db";
import { connections, redirectUri, xeroReady } from "@/lib/xero/client";
export const metadata = { title: "Practice" };
const ROLE = { admin: "Administrator", staff: "Staff", client: "Client" } as const;
const NOTE: Record<string, string> = { connected: "Xero is connected. The first sync is running and takes about a minute per organisation.", cancelled: "Xero sign-in was cancelled.", failed: "Xero could not be connected. Try again." };
export default async function Page({ searchParams }: { searchParams: Promise<{ xero?: string }> }) {
  await requireAdmin();
  const note = NOTE[(await searchParams).xero ?? ""], clients = all<{ id: number; name: string; tenant_id: string | null; connection_id: number | null }>("SELECT id, name, tenant_id, connection_id FROM clients ORDER BY name"), users = all<{ id: number; name: string; email: string; role: keyof typeof ROLE; active: number; password: string | null }>("SELECT * FROM users ORDER BY role, name"), access = all<{ user_id: number; client_id: number }>("SELECT * FROM access");
  const log = all<{ id: number; at: number; action: string; who: string | null; client: string | null }>("SELECT a.id, a.at, a.action, u.name AS who, c.name AS client FROM audit a LEFT JOIN users u ON u.id = a.user_id LEFT JOIN clients c ON c.id = a.client_id ORDER BY a.id DESC LIMIT 40");
  const boxes = (on: Set<number>) => <div className="boxes">{clients.map((c) => <label key={c.id} className="check"><input type="checkbox" name="clients" value={c.id} defaultChecked={on.has(c.id)} />{c.name}</label>)}</div>;
  return <><div className="head"><h1>Practice</h1></div>{note && <p className="msg" role="status">{note}</p>}
    <section><h2>Connections</h2>
      {xeroReady() ? <p><a className="btn" href="/api/xero/connect">Connect Xero organisations</a></p> : <div className="msg">Xero is not set up yet. Create a Web app at developer.xero.com, use this redirect address, then add its client ID and secret to the server settings with ENCRYPTION_KEY.<pre>{process.env.APP_URL ? redirectUri() : "Set APP_URL first"}</pre></div>}
      {connections().map((c) => <p key={c.id}><b>{c.label}</b>: {clients.filter((x) => x.connection_id === c.id).map((x) => x.name).join(", ") || "no organisations"}. {c.status === "ok" ? "Working." : <span className="neg">Access expired. Connect again.</span>}</p>)}
      <p>Access to Xero is read-only. Claude is {aiReady() ? "connected" : "not connected, so chat and AI commentary are off"}.</p>
      {clients.some((c) => !c.tenant_id) && <ActionButton action={removeDemo} confirm="Remove the demo clients and everything saved against them?">Remove demo clients</ActionButton>}</section>
    <section><h2>People</h2><ul className="people">{users.map((p) => <li key={p.id}><details><summary><b>{p.name}</b> <span>{p.email}</span> <span>{ROLE[p.role]}{!p.active ? ", switched off" : !p.password ? ", invited" : ""}</span></summary>
      <Form action={updateUser}><input type="hidden" name="id" value={p.id} />{p.role === "admin" ? <p>Administrators see every client.</p> : boxes(new Set(access.filter((a) => a.user_id === p.id).map((a) => a.client_id)))}<div className="row">{p.role !== "admin" && <Submit value="access">Save access</Submit>}<Submit value="link" className="btn quiet">New sign-in link</Submit><Submit value="toggle" className="btn quiet">{p.active ? "Switch off login" : "Switch on login"}</Submit></div></Form></details></li>)}</ul>
      <h3>Add someone</h3><Form className="adder" action={addUser}><div className="three"><label>Name<input name="name" required /></label><label>Email<input name="email" type="email" required /></label><label>Role<select name="role" defaultValue="client"><option value="client">Client: sees their own figures and published packs</option><option value="staff">Staff: works on the clients ticked below</option><option value="admin">Administrator: everything</option></select></label></div>{clients.length > 0 && <fieldset><legend>Can see</legend>{boxes(new Set())}</fieldset>}<Submit>Add and create sign-in link</Submit></Form></section>
    <section><h2>Recent activity</h2><div className="scroll"><table><thead><tr><th>When</th><th>Who</th><th>What</th><th>Client</th></tr></thead><tbody>{log.map((l) => <tr key={l.id}><td>{new Date(l.at).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "Europe/London" })}</td><td>{l.who ?? "Automatic"}</td><td>{l.action}</td><td>{l.client ?? ""}</td></tr>)}</tbody></table></div></section></>;
}
