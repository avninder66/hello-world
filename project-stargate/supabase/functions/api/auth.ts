import { Buffer } from "node:buffer";
import { loadClient, sql, type Client } from "./db.ts";

export class Fail extends Error { constructor(public status: number, message: string, public code?: string) { super(message); } }
export const notFound = () => new Fail(404, "Not found, or your login does not have access to it.");
export interface User { id: number; email: string; name: string; role: "admin" | "staff" | "client" }

const base = () => `${Deno.env.get("SUPABASE_URL")}/auth/v1`, service = () => Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const SESSION_HOURS = 12;

/** Checks the session with Supabase Auth, insists on the second step, then finds the person it belongs to. */
export async function requireUser(req: Request): Promise<User> {
  const jwt = req.headers.get("authorization")?.replace(/^Bearer /i, "");
  if (!jwt) throw new Fail(401, "Sign in first.");
  const res = await fetch(`${base()}/user`, { headers: { apikey: service(), Authorization: `Bearer ${jwt}` }, signal: AbortSignal.timeout(15_000) });
  if (res.status >= 500 || res.status === 429) throw new Fail(503, "Sign-in is not responding. Try again shortly.");
  if (!res.ok) { await res.body?.cancel(); throw new Fail(401, "Your session has ended. Sign in again."); }
  const { id } = await res.json();
  // The signature was verified by the call above, so the claims can be trusted.
  const claims = JSON.parse(Buffer.from(jwt.split(".")[1], "base64url").toString()) as { aal?: string; amr?: { timestamp: number }[] };
  const signedIn = Math.max(0, ...(claims.amr ?? []).map((a) => a.timestamp ?? 0)) * 1000;
  if (Date.now() - signedIn > SESSION_HOURS * 3600_000) throw new Fail(401, "Your session has ended. Sign in again.");
  if (claims.aal !== "aal2") throw new Fail(403, "Enter the code from your authenticator app.", "second_step");
  const [u] = await sql<User[]>`select id, email, name, role from stargate.people where auth_id = ${id} and active`;
  if (!u) throw new Fail(403, "This login has been switched off. Contact your accountant.", "no_access");
  return u;
}
export async function requireAdmin(req: Request) { const u = await requireUser(req); if (u.role !== "admin") throw notFound(); return u; }

/** The single gate for client data. Someone without access gets the same answer as for a client that does not exist. */
export async function requireClient(req: Request, id: number, practiceOnly = false): Promise<{ user: User; client: Client }> {
  const user = await requireUser(req);
  if (practiceOnly && user.role === "client") throw notFound();
  if (user.role !== "admin" && !(await sql`select 1 from stargate.access where person_id = ${user.id} and client_id = ${id}`).length) throw notFound();
  const client = await loadClient(id);
  if (!client) throw notFound();
  return { user, client };
}

async function admin(method: string, path: string, body?: unknown) {
  const res = await fetch(`${base()}/admin/users${path}`, { method, headers: { apikey: service(), Authorization: `Bearer ${service()}`, "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(15_000) });
  const j = await res.json().catch(() => ({}));
  if (!res.ok && !(method === "DELETE" && res.status === 404)) {
    if (j.error_code === "weak_password") throw new Fail(400, "That password is too easy to guess. Choose another.");
    throw new Error(`Auth ${method} failed (${res.status}): ${j.error_code ?? j.msg ?? ""}`);
  }
  return j;
}
/** Removes the login itself, which also ends its sessions and forgets its authenticator app. */
export const removeLogin = (authId: string) => admin("DELETE", `/${authId}`);
export async function createLogin(email: string, password: string): Promise<string> {
  // Anything already registered under this email was not created by an invite we still honour, so it goes.
  for (const old of await sql`select id from auth.users where lower(email) = ${email}`) await removeLogin(old.id);
  return (await admin("POST", "", { email, password, email_confirm: true })).id;
}
