/** Runs the whole api against a throwaway Postgres, with Xero, Claude and Supabase Auth replaced by stand-ins. Set SUPABASE_DB_URL to an empty database. */
import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import postgres from "postgres";

const db = Deno.env.get("SUPABASE_DB_URL");
if (!db || !/localhost|127\.0\.0\.1/.test(db)) throw new Error("Point SUPABASE_DB_URL at a local, empty database.");
for (const [k, v] of Object.entries({ SUPABASE_URL: "https://auth.test", SUPABASE_SERVICE_ROLE_KEY: "service", XERO_CLIENT_ID: "cid", XERO_CLIENT_SECRET: "sec", ANTHROPIC_API_KEY: "sk-test" })) Deno.env.set(k, v);
const sql = postgres(db, { onnotice: () => {} });
await sql.unsafe(`do $$ begin create role anon; create role authenticated; exception when duplicate_object then null; end $$;
  create schema extensions; create extension pgcrypto schema extensions; create schema auth; create table auth.users (id uuid primary key default gen_random_uuid(), email text unique);
  create schema vault; create table vault.decrypted_secrets (name text, decrypted_secret text);
  create function vault.create_secret(s text, n text, d text) returns void language sql as 'insert into vault.decrypted_secrets values (n, s)';
  create schema net; create table net.sent (url text, body jsonb, headers jsonb); create function net.http_post(url text, body jsonb, headers jsonb) returns bigint language sql as 'insert into net.sent values (url, body, headers); select 1::bigint';
  create schema cron; create function cron.schedule(a text, b text, c text) returns bigint language sql as 'select 1::bigint';`);
const migration = Deno.readTextFileSync(new URL("../supabase/migrations/20261224000001_stargate.sql", import.meta.url));
await sql.unsafe(migration.replace(/create extension[^;]+;/g, ""));
await sql`insert into stargate.config values ('app_url', 'https://app.test/cfo'), ('api_url', 'https://api.test/functions/v1/api')`;

// ---- stand-ins
type J = Record<string, any>;
const reply = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { "content-type": "application/json" } });
const row = (n: string, ...v: string[]) => ({ RowType: "Row", Cells: [{ Value: n, Attributes: [{ Id: "account", Value: "id-" + n }] }, ...v.map((Value) => ({ Value }))] });
const M = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
let refreshes = 0, xeroWrites = 0, reject = false; const prompts: J[] = [];
const claim = (p: string) => JSON.parse(Buffer.from(p.split(".")[1], "base64url").toString());
globalThis.fetch = (async (u: any, o: any = {}) => {
  const url = new URL(u.url ?? u), body = o.body ? String(o.body) : "";
  if (url.host === "auth.test") {
    if (url.pathname.endsWith("/user")) { const c = claim(o.headers.Authorization); return (await sql`select 1 from auth.users where id = ${c.sub}`).length ? reply({ id: c.sub }) : reply({}, 403); }
    if (o.method === "DELETE") { await sql`delete from auth.users where id = ${url.pathname.split("/").pop()!}`; return reply({}); }
    const j = JSON.parse(body); if (j.password === "password-password") return reply({ error_code: "weak_password" }, 422);
    return reply((await sql`insert into auth.users (email) values (${j.email}) returning id`)[0]);
  }
  if (url.host === "api.anthropic.com") {
    const x = JSON.parse(body); prompts.push(x); const last = x.messages.at(-1).content;
    const content = x.output_config?.format ? [{ type: "text", text: JSON.stringify({ headline: "AI headline", performance: "P", cash: "C", actions: ["Do it"] }) }]
      : last?.[0]?.type === "tool_result" ? [{ type: "text", text: "You are owed £1,012." }] : [{ type: "tool_use", id: "u1", name: "aged_balances", input: { side: "customers", contact: null } }, { type: "tool_use", id: "u2", name: "profit_and_loss", input: { from: "bad", to: "2026-11" } }];
    return reply({ id: "m", type: "message", role: "assistant", model: x.model, content, stop_reason: content[0].type === "tool_use" ? "tool_use" : "end_turn", stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } });
  }
  if (url.host === "identity.xero.com") {
    if (reject) return reply({ error: "invalid_grant" }, 400);
    if (new URLSearchParams(body).get("grant_type") === "refresh_token") { refreshes++; await new Promise((r) => setTimeout(r, 50)); }
    return reply({ access_token: "ACCESS" + refreshes, refresh_token: "REFRESH" + refreshes, expires_in: refreshes ? 1800 : 30 });
  }
  assert.equal(url.host, "api.xero.com");
  if (o.method && o.method !== "GET") xeroWrites++;
  if (url.pathname === "/connections") return reply([{ tenantId: "t1", tenantName: "Stub Org", tenantType: "ORGANISATION" }, { tenantId: "t2", tenantName: "Practice", tenantType: "PRACTICE" }]);
  const p = url.pathname.split("/2.0/")[1], q = url.searchParams;
  if (p === "Organisation") return reply({ Organisations: [{ BaseCurrency: "GBP", FinancialYearEndDay: 30, FinancialYearEndMonth: 6, SalesTaxPeriod: "QUARTERLY3", TaxNumber: "1" }] });
  if (p === "Accounts") return reply({ Accounts: [{ AccountID: "id-HSBC", Type: "BANK", Name: "HSBC" }] });
  if (p === "Overpayments") return reply({}, 403);
  if (p === "Invoices") { const n = +q.get("page")!, mk = (i: number) => ({ InvoiceID: "i" + i, Type: "ACCREC", Status: "AUTHORISED", InvoiceNumber: "S" + i, Contact: { ContactID: "c1", Name: "Stub Customer" }, DateString: "2026-11-10T00:00:00", DueDateString: "2026-12-10T00:00:00", AmountDue: 12, SubTotal: 10, TotalTax: 2 }); return reply({ Invoices: n === 1 ? Array.from({ length: 100 }, (_, i) => mk(i)) : n === 2 ? [mk(100)] : [] }); }
  if (p === "CreditNotes") return reply({ CreditNotes: [{ CreditNoteID: "k", Type: "ACCRECCREDIT", Status: "AUTHORISED", Contact: { ContactID: "c1", Name: "Stub Customer" }, DateString: "2026-11-01T00:00:00", RemainingCredit: 200 }] });
  if (p === "Prepayments" || p === "BankTransactions") return reply({ [p]: [] });
  if (p === "Reports/BalanceSheet") return reply({ Reports: [{ Rows: [{ RowType: "Section", Title: "Bank", Rows: [row("HSBC", "5000")] }, { RowType: "Section", Title: "Current Assets", Rows: [row("Accounts Receivable", "1012")] }] }] });
  const n = +(q.get("periods") ?? 0) + 1, to = q.get("toDate")!, heads: string[] = [];
  for (let i = 0; i < n; i++) { const d = new Date(Date.UTC(+to.slice(0, 4), +to.slice(5, 7) - i, 0)); heads.push(`${i ? d.getUTCDate() : +to.slice(8)} ${M[d.getUTCMonth()]} ${String(d.getUTCFullYear()).slice(2)}`); }
  return reply({ Reports: [{ Rows: [{ RowType: "Header", Cells: ["", ...heads].map((Value) => ({ Value })) }, { RowType: "Section", Title: "Income", Rows: [row("Sales", ...heads.map(() => "1000.00"))] }] }] });
}) as typeof fetch;

const { handler } = await import("../supabase/functions/api/handler.ts");
const { sha256 } = await import("../supabase/functions/api/crypto.ts");
const jwt = (sub: string, aal = "aal2", hours = 0) => "h." + Buffer.from(JSON.stringify({ sub, aal, amr: [{ method: "password", timestamp: Date.now() / 1000 - hours * 3600 }] })).toString("base64url") + ".s";
const call = async (name: string, body: unknown = {}, who?: string, headers: J = {}) => { const r = await handler(new Request(`https://x/api/${name}`, { method: "POST", body: JSON.stringify(body), headers: { origin: "https://app.test", ...(who ? { authorization: "Bearer " + who } : {}), ...headers } })), t = await r.text(); return { status: r.status, cors: r.headers.get("access-control-allow-origin"), ...(t ? { body: JSON.parse(t) as any } : { body: null }) }; };
const join = async (link: string, email?: string) => { const token = link.split("/").pop()!, r = await call("acceptInvite", { token, password: "long-enough-password", email }); assert.equal(r.status, 200, JSON.stringify(r.body)); return (await sql`select id from auth.users where email = ${r.body.email}`)[0].id as string; };

Deno.test({ name: "api", sanitizeOps: false, sanitizeResources: false, fn: async (t) => {
  let admin = "", adminId = "", client = "", staff = "", clientId = "", ids: number[] = [];
  await t.step("first administrator", async () => {
    await sql`insert into stargate.people (name, role) values ('Administrator', 'admin')`;
    await sql`insert into stargate.invites values (${sha256("boot")}, 1, now() + interval '1 day')`;
    assert.equal((await call("inviteCheck", { token: "nope" })).status, 410);
    assert.equal((await call("acceptInvite", { token: "boot", password: "short", email: "a@b.co" })).body.error, "Use at least 12 characters.");
    assert.match((await call("acceptInvite", { token: "boot", password: "password-password", email: "a@b.co" })).body.error, /too easy/);
    await sql`insert into auth.users (email) values ('a@b.co')`; // someone registered the address first
    const squatter = (await sql`select id from auth.users`)[0].id;
    adminId = await join("x/boot", "A@b.co"); admin = jwt(adminId);
    assert.notEqual(adminId, squatter);
    assert.equal((await call("acceptInvite", { token: "boot", password: "long-enough-password", email: "z@b.co" })).status, 410);
  });
  await t.step("sessions", async () => {
    assert.equal((await call("clients")).status, 401);
    assert.equal((await call("clients", {}, jwt(adminId, "aal1"))).body.code, "second_step");
    assert.equal((await call("clients", {}, jwt(adminId, "aal2", 13))).status, 401);
    const [stranger] = await sql`insert into auth.users (email) values ('stranger@x.co') returning id`;
    assert.equal((await call("clients", {}, jwt(stranger.id))).body.code, "no_access");
    assert.equal((await call("me", {}, admin)).body.role, "admin");
    assert.equal((await call("me", {}, admin, { origin: "https://evil.test" })).cors, null);
    assert.equal((await call("constructor", {}, admin)).status, 404);
  });
  await t.step("roles and client separation", async () => {
    await call("addDemo", {}, admin); await call("addDemo", {}, admin);
    const list = (await call("clients", {}, admin)).body; assert.equal(list.length, 4); ids = list.map((c: J) => c.id);
    const a = await call("addPerson", { name: "Cl", email: "Cl@x.co", role: "client", clients: [ids[0]] }, admin), b = await call("addPerson", { name: "St", email: "st@x.co", role: "staff", clients: [ids[1]] }, admin);
    assert.match(a.body.link, /^https:\/\/app\.test\/cfo\/#\/invite\//);
    assert.equal((await call("addPerson", { name: "Cl", email: "cl@x.co", role: "client", clients: [] }, admin)).status, 409);
    clientId = await join(a.body.link); client = jwt(clientId); staff = jwt(await join(b.body.link));
    assert.deepEqual((await call("clients", {}, client)).body.map((c: J) => c.id), [ids[0]]);
    assert.deepEqual((await call("clients", {}, staff)).body.map((c: J) => c.id), [ids[1]]);
    const settings = { minCash: 1, financeAdvancePct: 0, otherMonthlyPayments: 0, vatGroup: "mar", vatConfirmed: true, collection: [98, 95, 85, 70, 50, 0] }, m = "2026-11";
    const each: [string, J][] = [["client", {}], ["sync", {}], ["saveSettings", { settings }], ["dismiss", { key: "k", dismissed: true }], ["chat", {}], ["ask", { question: "q" }], ["clearChat", {}], ["packs", {}], ["pack", { month: m }], ["draftPack", {}], ["packAction", { month: m, do: "publish" }]];
    for (const [n, x] of each) { const r = await call(n, { id: ids[2], ...x }, client), s = await call(n, { id: ids[2], ...x }, staff); assert.match(r.body.error, /Not found/, n); assert.match(s.body.error, /Not found/, n); }
    for (const [n, x] of each.filter(([n]) => ["sync", "saveSettings", "dismiss", "draftPack", "packAction"].includes(n))) assert.match((await call(n, { id: ids[0], ...x }, client)).body.error, /Not found/, n);
    for (const n of ["practice", "addDemo", "removeDemo", "xeroConnect"]) { assert.equal((await call(n, {}, client)).status, 404, n); assert.equal((await call(n, {}, staff)).status, 404, n); }
    assert.equal((await call("addPerson", { name: "x", email: "x@x.co", role: "admin", clients: [] }, staff)).status, 404);
    assert.equal((await call("updatePerson", { id: 1, do: "link" }, client)).status, 404);
  });
  await t.step("what a client login receives", async () => {
    await call("updatePerson", { id: 2, do: "access", clients: ids }, admin);
    let hidden = 0;
    for (const i of ids) {
      const mine = (await call("client", { id: i }, client)).body, theirs = (await call("client", { id: i }, admin)).body;
      assert.equal(mine.settings, null); assert.ok(!("bankTxns" in mine.figures) && !("history" in mine.figures));
      assert.ok(mine.alerts.open.every((a: J) => !a.practiceOnly)); hidden += theirs.alerts.open.length - mine.alerts.open.length;
      const listed = (await call("clients", {}, client)).body.find((c: J) => c.id === i); assert.equal(listed.alerts, mine.alerts.open.length);
    }
    assert.ok(hidden > 0);
  });
  await t.step("alerts, settings and packs", async () => {
    const i = ids[0], before = (await call("client", { id: i }, admin)).body, key = before.alerts.open[0].key;
    await call("dismiss", { id: i, key, dismissed: true }, admin); assert.equal((await call("client", { id: i }, admin)).body.alerts.open.length, before.alerts.open.length - 1);
    await call("dismiss", { id: i, key, dismissed: false }, admin);
    assert.equal((await call("saveSettings", { id: i, settings: { ...before.settings, financeAdvancePct: 101 } }, admin)).status, 400);
    await call("saveSettings", { id: i, settings: { ...before.settings, otherMonthlyPayments: 500000 } }, admin);
    assert.ok((await call("clients", {}, admin)).body.find((c: J) => c.id === i).figures.runsOut);
    const { month } = (await call("draftPack", { id: i }, admin)).body, text = { headline: "Mine", performance: "p", cash: "c", actions: ["x"] };
    assert.equal((await call("pack", { id: i, month }, client)).status, 404); assert.equal((await call("packs", { id: i }, client)).body.packs.length, 0);
    await call("packAction", { id: i, month, do: "publish", commentary: text }, admin); assert.equal((await call("pack", { id: i, month }, client)).body.commentary.headline, "Mine");
    for (const d of ["save", "discard", "ai"]) assert.match((await call("packAction", { id: i, month, do: d, commentary: text }, admin)).body.error, /Withdraw/);
    await call("packAction", { id: i, month, do: "unpublish" }, admin); await call("draftPack", { id: i }, admin); assert.equal((await call("pack", { id: i, month }, admin)).body.commentary.headline, "Mine");
    await call("packAction", { id: i, month, do: "ai" }, admin); assert.equal((await call("pack", { id: i, month }, admin)).body.commentary.headline, "AI headline");
  });
  await t.step("chat", async () => {
    prompts.length = 0; const r = await call("ask", { id: ids[0], question: "Who owes me?" }, client);
    assert.equal(r.body.text, "You are owed £1,012."); assert.equal(r.body.workings.length, 1); assert.equal(prompts.length, 2); assert.match(prompts[0].messages[0].content, /Reader: the client/);
    assert.equal((await call("chat", { id: ids[0] }, client)).body.length, 2); assert.equal((await call("chat", { id: ids[0] }, admin)).body.length, 0);
    await sql`insert into stargate.audit (person_id, action) select 2, 'Asked a question' from generate_series(1, 40)`; assert.match((await call("ask", { id: ids[0], question: "Again?" }, client)).body.error, /40 questions/);
    await call("clearChat", { id: ids[0] }, client); assert.equal((await call("chat", { id: ids[0] }, client)).body.length, 0);
  });
  await t.step("Xero connect, scheduled sync and token refresh", async () => {
    const back = async (q: string) => (await handler(new Request("https://x/api/xero/callback?" + q))).headers.get("location");
    assert.match((await back("code=c&state=forged"))!, /xero=failed/);
    const go = new URL((await call("xeroConnect", {}, admin)).body.url), state = go.searchParams.get("state")!; assert.equal(go.searchParams.get("redirect_uri"), "https://api.test/functions/v1/api/xero/callback");
    assert.ok(go.searchParams.get("scope")!.split(" ").every((s) => !s.startsWith("accounting.") || s.endsWith(".read")));
    assert.match((await back(`code=c&state=${state}`))!, /^https:\/\/app\.test\/cfo\/#\/practice\?xero=connected$/); assert.match((await back(`code=c&state=${state}`))!, /xero=failed/);
    const [sent] = await sql`select * from net.sent`; assert.equal((await sql`select 1 from net.sent`).length, 1);
    assert.equal((await call("cron/sync", sent.body, undefined, { "x-cron-secret": "wrong" })).status, 404);
    assert.equal((await call("cron/sync", sent.body, undefined, sent.headers)).status, 202);
    const v = (await call("client", { id: sent.body.id }, admin)).body; assert.equal(v.syncError, null); assert.equal(v.figures.openItems.length, 102); assert.ok(v.figures.pnl.length >= 13); assert.match(v.figures.warnings.join(), /overpayments/);
    await sql`delete from net.sent`; await sql`select stargate.run_due_syncs()`; assert.equal((await sql`select 1 from net.sent`).length, 0);
    const stored = (await sql`select tokens from stargate.connections`)[0].tokens; assert.ok(!stored.includes("REFRESH"));
    // Two workers needing a new token at the same moment must swap it once.
    const { saveConnection, xeroApi } = await import("../supabase/functions/api/xero.ts"), old = refreshes, c = await saveConnection("x", { access: "a", refresh: "r", expires: 0 });
    await Promise.all([xeroApi(c, "t1").get("Organisation"), xeroApi(c, "t1").get("Organisation")]); assert.equal(refreshes - old, 1);
    reject = true; await sql`update stargate.connections set tokens = ${await (await import("../supabase/functions/api/crypto.ts")).seal(JSON.stringify({ access: "a", refresh: "r", expires: 0 }))}`;
    await call("sync", { id: sent.body.id }, admin); const after = (await call("client", { id: sent.body.id }, admin)).body;
    assert.match(after.syncError, /Reconnect/); assert.equal(after.figures.openItems.length, 102); assert.equal((await call("practice", {}, admin)).body.connections[0].status, "expired"); assert.equal(xeroWrites, 0);
  });
  await t.step("resetting and switching off a login", async () => {
    const { link } = (await call("updatePerson", { id: 2, do: "link" }, admin)).body; assert.equal((await call("me", {}, client)).status, 200);
    const fresh = await join(link); assert.notEqual(fresh, clientId); assert.equal((await call("me", {}, client)).status, 401); assert.equal((await call("me", {}, jwt(fresh))).status, 200);
    await call("updatePerson", { id: 2, do: "toggle" }, admin); assert.equal((await call("me", {}, jwt(fresh))).body.code, "no_access"); assert.equal((await call("updatePerson", { id: 1, do: "toggle" }, admin)).status, 409);
    await call("removeDemo", {}, admin); assert.equal((await call("clients", {}, admin)).body.length, 1);
  });
  await sql.end();
} });
