import { z } from "zod";
import { todayInLondon } from "../_shared/dates.ts";
import { demoClients } from "../_shared/demo.ts";
import { alerts } from "../_shared/finance/alerts.ts";
import { deadlines } from "../_shared/finance/deadlines.ts";
import { forecastInputs } from "../_shared/finance/forecast.ts";
import { lastCompleteMonth } from "../_shared/finance/metrics.ts";
import { packData, plainCommentary, type Commentary, type PackData } from "../_shared/pack.ts";
import type { ClientSettings, Snapshot } from "../_shared/types.ts";
import { AiError, aiReady, ask, draftCommentary, type Working } from "./ai.ts";
import { createLogin, Fail, notFound, removeLogin, requireAdmin, requireClient, requireUser, type User } from "./auth.ts";
import { safeEqual, sha256, token, vault } from "./crypto.ts";
import { audit, json, saveSnapshot, setting, sql, summarise, syncState, type Client, type ClientRow } from "./db.ts";
import { startSync } from "./sync.ts";
import { authorizeUrl, exchangeCode, listTenants, redirectUri, saveConnection, xeroReady } from "./xero.ts";

const id = z.number().int().positive(), month = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/), pctOf = z.number().min(0).max(100), text = z.string().trim();
const email = z.string().trim().toLowerCase().regex(/^\S+@\S+\.\S+$/, "Enter a valid email address.").max(200);
const op = <S extends z.ZodType, R>(schema: S, run: (i: z.infer<S>, req: Request) => Promise<R>, slow = false) => ({ schema, run: run as (i: unknown, req: Request) => Promise<unknown>, slow, $: null as unknown as { in: z.infer<S>; out: R } });

async function alertsFor(c: Client, u: User) {
  if (!c.snapshot) return { open: [], dismissed: [] };
  const gone = new Set((await sql`select key from stargate.dismissed where client_id = ${c.id}`).map((r) => r.key));
  const list = alerts(c.snapshot, c.settings).filter((a) => u.role !== "client" || !a.practiceOnly);
  return { open: list.filter((a) => !gone.has(a.key)), dismissed: list.filter((a) => gone.has(a.key)) };
}
/** Client logins get what their pages show, not the transaction lists behind the bookkeeping checks. */
const visible = ({ history: _h, bankTxns: _b, warnings, ...s }: Snapshot, staff: boolean) => ({ ...s, warnings: staff ? warnings : [] });

async function invite(personId: number) {
  const t = token();
  await sql`delete from stargate.invites where person_id = ${personId}`;
  await sql`insert into stargate.invites values (${sha256(t)}, ${personId}, now() + interval '7 days')`;
  return `${await setting("app_url")}/#/invite/${t}`;
}
const setAccess = async (personId: number, clients: number[]) => {
  await sql`delete from stargate.access where person_id = ${personId}`;
  if (clients.length) await sql`insert into stargate.access select ${personId}, id from stargate.clients where id = any(${clients}) on conflict do nothing`;
};
const findInvite = async (t: string) => (await sql<{ id: number; email: string | null; auth_id: string | null }[]>`select p.id, p.email, p.auth_id from stargate.invites i join stargate.people p on p.id = i.person_id where i.hash = ${sha256(t)} and i.expires > now() and p.active`)[0];
const EXPIRED = "This link has expired or been used. Ask your accountant for a new one.";

export const ops = {
  // Open to anyone holding an invite link
  inviteCheck: op(z.object({ token: z.string().max(100) }), async (i) => { const p = await findInvite(i.token); if (!p) throw new Fail(410, EXPIRED); return { email: p.email }; }),
  acceptInvite: op(z.object({ token: z.string().max(100), password: z.string().min(12, "Use at least 12 characters.").max(72, "Use 72 characters or fewer."), email: email.optional() }), async (i) => {
    const p = await findInvite(i.token);
    if (!p) throw new Fail(410, EXPIRED);
    const address = p.email ?? i.email;
    if (!address) throw new Fail(400, "Enter your email address.");
    if (!p.email && (await sql`select 1 from stargate.people where email = ${address}`).length) throw new Fail(409, "Someone already uses that email.");
    // Taking the invite first means two people opening the same link cannot both use it.
    const taken = await sql`delete from stargate.invites where hash = ${sha256(i.token)} returning expires`;
    if (!taken.length) throw new Fail(410, EXPIRED);
    try {
      if (p.auth_id) await removeLogin(p.auth_id);
      const authId = await createLogin(address, i.password);
      await sql`update stargate.people set auth_id = ${authId}, email = ${address} where id = ${p.id}`;
    } catch (e) { await sql`insert into stargate.invites values (${sha256(i.token)}, ${p.id}, ${taken[0].expires}) on conflict do nothing`; throw e; }
    await audit("Set password", p.id);
    return { email: address };
  }),

  me: op(z.object({}), async (_, req) => { const u = await requireUser(req); return { name: u.name, role: u.role }; }),
  clients: op(z.object({}), async (_, req) => {
    const u = await requireUser(req);
    const rows = await sql<(ClientRow & { gone: string[] | null })[]>`select c.*, (select array_agg(key) from stargate.dismissed d where d.client_id = c.id) as gone from stargate.clients c
      where ${u.role === "admin"} or exists (select 1 from stargate.access a where a.client_id = c.id and a.person_id = ${u.id}) order by c.name`;
    return rows.map((r) => {
      const { alerts: all = [], ...figures } = r.summary ?? {}, open = all.filter((a) => (u.role !== "client" || !a.practiceOnly) && !r.gone?.includes(a.key));
      const sync = syncState(r);
      return { id: r.id, name: r.name, live: !!r.tenant_id, syncing: sync.syncing, syncError: u.role === "client" ? null : sync.syncError, figures: r.summary ? (figures as Omit<NonNullable<typeof r.summary>, "alerts">) : null, alerts: open.length, urgent: open.filter((a) => a.severity === "act").length };
    });
  }),
  client: op(z.object({ id }), async (i, req) => {
    const { user, client: c } = await requireClient(req, i.id), staff = user.role !== "client", s = c.snapshot;
    return { id: c.id, name: c.name, live: c.live, syncing: c.syncing, syncError: staff ? c.syncError : null, staff, aiReady: aiReady(), settings: staff ? c.settings : null,
      figures: s && { ...visible(s, staff), forecast: forecastInputs(s, c.settings), deadlines: deadlines(s, c.settings.vatGroup, 180) }, alerts: await alertsFor(c, user) };
  }),
  sync: op(z.object({ id }), async (i, req) => { const { user } = await requireClient(req, i.id, true); await startSync(i.id, user.id); return {}; }),
  saveSettings: op(z.object({ id, settings: z.object({ minCash: z.number().min(-1e9).max(1e9), financeAdvancePct: pctOf, otherMonthlyPayments: z.number().min(0).max(1e9), vatGroup: z.enum(["mar", "jan", "feb", "monthly", "none"]), vatConfirmed: z.boolean(), collection: z.tuple([pctOf, pctOf, pctOf, pctOf, pctOf, pctOf]) }) }), async (i, req) => {
    const { user } = await requireClient(req, i.id, true), s: ClientSettings = i.settings;
    await sql.begin(async (tx) => {
      await tx`select 1 from stargate.clients where id = ${i.id} for update`;
      const [r] = await tx`select data from stargate.snapshots where client_id = ${i.id}`;
      await tx`update stargate.clients set settings = ${json(s)}, summary = ${r ? json(summarise(r.data as Snapshot, s)) : null} where id = ${i.id}`;
    });
    await audit("Changed client settings", user.id, i.id);
    return {};
  }),
  dismiss: op(z.object({ id, key: z.string().min(1).max(200), dismissed: z.boolean() }), async (i, req) => {
    const { user } = await requireClient(req, i.id, true);
    if (i.dismissed) await sql`insert into stargate.dismissed (client_id, key, person_id) values (${i.id}, ${i.key}, ${user.id}) on conflict do nothing`;
    else await sql`delete from stargate.dismissed where client_id = ${i.id} and key = ${i.key}`;
    return {};
  }),

  chat: op(z.object({ id }), async (i, req) => {
    const { user } = await requireClient(req, i.id);
    return await sql<{ role: "user" | "assistant"; text: string; workings: Working[] | null }[]>`select role, text, workings from (select * from stargate.messages where client_id = ${i.id} and person_id = ${user.id} order by id desc limit 60) m order by id`;
  }),
  ask: op(z.object({ id, question: text.min(1, "Type a question first.").max(2000) }), async (i, req) => {
    const { user, client } = await requireClient(req, i.id);
    if (!client.snapshot) throw new Fail(409, "This client has not synced from Xero yet.");
    if (!aiReady()) throw new Fail(503, "Claude is not connected yet.");
    const [{ n }] = await sql`select count(*)::int as n from stargate.audit where person_id = ${user.id} and action = 'Asked a question' and at > now() - interval '1 hour'`;
    if (n >= 40) throw new Fail(429, "You have reached 40 questions this hour. Try again later.");
    await audit("Asked a question", user.id, i.id);
    const history = await sql<{ role: "user" | "assistant"; text: string }[]>`select role, text from (select * from stargate.messages where client_id = ${i.id} and person_id = ${user.id} order by id desc limit 12) m order by id`;
    const a = await ask(i.question, [...history], { s: client.snapshot, set: client.settings, practice: user.role !== "client" }, client.name);
    // Stored as a pair, so a failed question never leaves history out of step.
    await sql`insert into stargate.messages (client_id, person_id, role, text, workings) values (${i.id}, ${user.id}, 'user', ${i.question}, null), (${i.id}, ${user.id}, 'assistant', ${a.text}, ${json(a.workings)})`;
    return a;
  }, true),
  clearChat: op(z.object({ id }), async (i, req) => { const { user } = await requireClient(req, i.id); await sql`delete from stargate.messages where client_id = ${i.id} and person_id = ${user.id}`; return {}; }),

  packs: op(z.object({ id }), async (i, req) => {
    const { user, client } = await requireClient(req, i.id), staff = user.role !== "client";
    const packs = await sql<{ month: string; status: string; updated: string }[]>`select month, status, updated from stargate.packs where client_id = ${i.id} and (${staff} or status = 'published') order by month desc`;
    return { packs: [...packs], next: staff && client.snapshot ? lastCompleteMonth(client.snapshot.asOf) : null };
  }),
  pack: op(z.object({ id, month }), async (i, req) => {
    const { user } = await requireClient(req, i.id);
    const [p] = await sql<{ data: PackData; commentary: Commentary; status: string }[]>`select data, commentary, status from stargate.packs where client_id = ${i.id} and month = ${i.month}`;
    if (!p || (user.role === "client" && p.status !== "published")) throw notFound();
    return p;
  }),
  draftPack: op(z.object({ id }), async (i, req) => {
    const { user, client } = await requireClient(req, i.id, true);
    if (!client.snapshot) throw new Fail(409, "This client has not synced from Xero yet.");
    const m = lastCompleteMonth(client.snapshot.asOf), d = packData(client.snapshot, client.settings, m);
    // Never overwrite a pack someone has edited or published.
    const made = await sql`insert into stargate.packs (client_id, month, data, commentary) values (${i.id}, ${m}, ${json(d)}, ${json(plainCommentary(d))}) on conflict do nothing returning month`;
    if (made.length) await audit(`Drafted pack for ${m}`, user.id, i.id);
    return { month: m };
  }),
  packAction: op(z.object({ id, month, do: z.enum(["save", "publish", "unpublish", "discard", "ai"]), commentary: z.object({ headline: text.max(1000), performance: text.max(10000), cash: text.max(10000), actions: z.array(text.max(1000)).max(20) }).optional() }), async (i, req) => {
    const { user, client } = await requireClient(req, i.id, true), [row] = await sql`select data, status from stargate.packs where client_id = ${i.id} and month = ${i.month}`;
    if (!row) throw new Fail(404, "This pack no longer exists.");
    if (i.do === "unpublish") await sql`update stargate.packs set status = 'draft' where client_id = ${i.id} and month = ${i.month}`;
    else {
      const c = i.do === "ai" ? (aiReady() ? await draftCommentary(row.data as PackData, client.name) : null) : i.commentary;
      if (i.do === "ai" && !c) throw new Fail(503, "Claude is not connected yet.");
      if (i.do !== "discard" && !c) throw new Fail(400, "The commentary is missing.");
      // Checked in the same statement, so a pack published meanwhile is never changed.
      const done = i.do === "discard" ? await sql`delete from stargate.packs where client_id = ${i.id} and month = ${i.month} and status = 'draft' returning month`
        : await sql`update stargate.packs set commentary = ${json(c)}, updated = now(), status = ${i.do === "publish" ? "published" : "draft"} where client_id = ${i.id} and month = ${i.month} and status = 'draft' returning month`;
      if (!done.length) throw new Fail(409, "Withdraw the pack before changing it.");
    }
    await audit(`Pack ${i.month}: ${i.do}`, user.id, i.id);
    return {};
  }, true),

  practice: op(z.object({}), async (_, req) => {
    await requireAdmin(req);
    const clients = await sql<{ id: number; name: string; live: boolean; connection_id: number | null }[]>`select id, name, tenant_id is not null as live, connection_id from stargate.clients order by name`;
    const people = await sql<{ id: number; name: string; email: string | null; role: User["role"]; active: boolean; joined: boolean; clients: number[] }[]>`select p.id, p.name, p.email, p.role, p.active, p.auth_id is not null as joined, coalesce((select array_agg(client_id) from stargate.access a where a.person_id = p.id), '{}') as clients from stargate.people p order by role, name`;
    const connections = await sql<{ id: number; label: string; status: string }[]>`select id, label, status from stargate.connections order by id`;
    const log = await sql<{ id: string; at: string; action: string; who: string | null; client: string | null }[]>`select a.id::text, a.at, a.action, p.name as who, c.name as client from stargate.audit a left join stargate.people p on p.id = a.person_id left join stargate.clients c on c.id = a.client_id order by a.id desc limit 40`;
    return { clients: [...clients], people: [...people], connections: [...connections], log: [...log], xeroReady: xeroReady(), aiReady: aiReady(), redirectUri: await redirectUri() };
  }),
  addPerson: op(z.object({ name: text.min(1, "Enter a name.").max(100), email, role: z.enum(["admin", "staff", "client"]), clients: z.array(id).max(5000) }), async (i, req) => {
    const me = await requireAdmin(req);
    const [p] = await sql`insert into stargate.people (name, email, role) values (${i.name}, ${i.email}, ${i.role}) on conflict (email) do nothing returning id`;
    if (!p) throw new Fail(409, "Someone already uses that email.");
    await setAccess(p.id, i.clients);
    await audit(`Added ${i.role} ${i.email}`, me.id);
    return { link: await invite(p.id) };
  }),
  updatePerson: op(z.object({ id, do: z.enum(["access", "link", "toggle"]), clients: z.array(id).max(5000).default([]) }), async (i, req) => {
    const me = await requireAdmin(req), [p] = await sql`select name, coalesce(email, name) as who, auth_id, active from stargate.people where id = ${i.id}`;
    if (!p) throw new Fail(404, "That person no longer exists.");
    if (i.do === "link") {
      if (!p.active) throw new Fail(409, "Switch their login on first.");
      const link = await invite(i.id); await audit(`New sign-in link for ${p.who}`, me.id); return { link };
    }
    if (i.do === "toggle") {
      if (i.id === me.id) throw new Fail(409, "You cannot switch off your own login.");
      await sql`update stargate.people set active = ${!p.active} where id = ${i.id}`;
      await sql`delete from stargate.invites where person_id = ${i.id}`;
      await audit(`Switched ${p.active ? "off" : "on"} the login for ${p.who}`, me.id);
    } else { await setAccess(i.id, i.clients); await audit(`Changed client access for ${p.who}`, me.id); }
    return { link: null };
  }),
  addDemo: op(z.object({}), async (_, req) => {
    const me = await requireAdmin(req);
    for (const d of demoClients(todayInLondon())) {
      const [c] = await sql`insert into stargate.clients (name, settings) select ${d.name}, ${json(d.settings)} where not exists (select 1 from stargate.clients where name = ${d.name} and tenant_id is null) returning id`;
      if (c) await saveSnapshot(c.id, d.snapshot);
    }
    await audit("Added demo clients", me.id);
    return {};
  }),
  removeDemo: op(z.object({}), async (_, req) => { const me = await requireAdmin(req); await sql`delete from stargate.clients where tenant_id is null`; await audit("Removed demo clients", me.id); return {}; }),
  xeroConnect: op(z.object({}), async (_, req) => {
    const me = await requireAdmin(req);
    if (!xeroReady()) throw new Fail(503, "Xero is not set up yet.");
    const state = token();
    await sql`delete from stargate.xero_states where expires < now()`;
    await sql`insert into stargate.xero_states values (${sha256(state)}, ${me.id}, now() + interval '10 minutes')`;
    return { url: await authorizeUrl(state) };
  }),
};
export type Ops = typeof ops;

/** Xero sends the browser here. The one-time state ties it to the administrator who pressed Connect. */
async function xeroCallback(url: URL): Promise<Response> {
  const app = await setting("app_url"), back = (m: string) => new Response(null, { status: 302, headers: { Location: `${app}/#/practice?xero=${m}` } }), q = url.searchParams, code = q.get("code");
  const [who] = await sql<{ id: number; name: string }[]>`with s as (delete from stargate.xero_states where hash = ${sha256(q.get("state") ?? "")} and expires > now() returning person_id) select p.id, p.name from s join stargate.people p on p.id = s.person_id where p.active and p.role = 'admin'`;
  if (!who || !code) return back(q.get("error") === "access_denied" ? "cancelled" : "failed");
  try {
    const tokens = await exchangeCode(code), tenants = (await listTenants(tokens.access)).filter((t) => t.tenantType === "ORGANISATION"), conn = await saveConnection(`Connected by ${who.name}`, tokens);
    for (const t of tenants) await sql`insert into stargate.clients (name, tenant_id, connection_id) values (${t.tenantName}, ${t.tenantId}, ${conn}) on conflict (tenant_id) do update set connection_id = excluded.connection_id, sync_error = null, last_attempt = null`;
    // A fresh sign-in replaces any earlier connection that no client uses now.
    await sql`delete from stargate.connections where id not in (select connection_id from stargate.clients where connection_id is not null)`;
    await audit(`Connected ${tenants.length} Xero organisation(s)`, who.id);
    await sql`select stargate.run_due_syncs()`;
    return back("connected");
  } catch (e) { console.error("Xero callback failed", e); return back("failed"); }
}

const failure = (e: unknown): { status: number; body: { error: string; code?: string } } => {
  if (e instanceof Fail) return { status: e.status, body: { error: e.message, code: e.code } };
  if (e instanceof AiError) return { status: 502, body: { error: e.message } };
  if (e instanceof z.ZodError) return { status: 400, body: { error: e.issues[0]?.code === "custom" || /^[A-Z].*\.$/.test(e.issues[0]?.message ?? "") ? e.issues[0].message : "Check what you entered." } };
  console.error("request failed", e);
  return { status: 500, body: { error: "Something went wrong. Try again." } };
};

export async function handler(req: Request): Promise<Response> {
  const url = new URL(req.url), path = url.pathname.replace(/^(\/functions\/v1)?\/api/, "");
  if (req.method === "GET" && path === "/xero/callback") return await xeroCallback(url).catch((e) => { console.error(e); return new Response("Something went wrong. Go back and try again.", { status: 500 }); });
  if (req.method === "POST" && path === "/cron/sync") {
    try {
      if (!safeEqual(req.headers.get("x-cron-secret") ?? "", await vault("stargate_cron_secret"))) return new Response(null, { status: 404 });
      await startSync(z.object({ id }).parse(await req.json()).id);
      return new Response(null, { status: 202 });
    } catch (e) { console.error("scheduled sync failed", e); return new Response(null, { status: 500 }); }
  }
  const app = new URL(await setting("app_url")).origin, www = app.replace("://", "://www."), origin = req.headers.get("origin");
  const headers: Record<string, string> = { "Content-Type": "application/json", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", Vary: "Origin" };
  if (origin && [app, www].includes(origin)) Object.assign(headers, { "Access-Control-Allow-Origin": origin, "Access-Control-Allow-Headers": "authorization, content-type, apikey", "Access-Control-Allow-Methods": "POST", "Access-Control-Max-Age": "600" });
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers });
  const name = path.slice(1), found = Object.hasOwn(ops, name) ? ops[name as keyof Ops] : null;
  if (req.method !== "POST" || !found) return new Response(JSON.stringify({ error: "Not found" }), { status: 404, headers });
  const run = async () => found.run(found.schema.parse(await req.json().catch(() => ({}))), req);
  if (!found.slow) {
    try { return new Response(JSON.stringify(await run()), { headers }); }
    catch (e) { const f = failure(e); return new Response(JSON.stringify(f.body), { status: f.status, headers }); }
  }
  // The platform drops a request that stays silent for 150 seconds. Spaces keep it open and are ignored when the JSON is read.
  const enc = new TextEncoder();
  let beat: ReturnType<typeof setInterval>;
  return new Response(new ReadableStream({
    async start(out) {
      const send = (s: string) => { try { out.enqueue(enc.encode(s)); } catch { /* The browser has gone. */ } };
      beat = setInterval(() => send(" "), 10_000);
      let body: unknown;
      try { body = await run(); } catch (e) { body = failure(e).body; }
      clearInterval(beat); send(JSON.stringify(body));
      try { out.close(); } catch { /* Already closed. */ }
    },
    cancel() { clearInterval(beat); },
  }), { headers });
}
