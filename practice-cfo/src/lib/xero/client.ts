import "server-only";
import { all, one, run } from "../db";
import { open, seal } from "../crypto";

/** Read-only throughout: nothing requested here can change anything in Xero. */
export const SCOPES = process.env.XERO_SCOPES ?? [
  "openid", "profile", "email", "offline_access", "accounting.settings.read", "accounting.contacts.read", "accounting.invoices.read", "accounting.payments.read",
  "accounting.banktransactions.read", "accounting.reports.profitandloss.read", "accounting.reports.balancesheet.read",
].join(" ");
export const xeroReady = () => !!(process.env.XERO_CLIENT_ID && process.env.XERO_CLIENT_SECRET && process.env.APP_URL && process.env.ENCRYPTION_KEY);
export const redirectUri = () => `${process.env.APP_URL}/api/xero/callback`;
export const authorizeUrl = (state: string) =>
  "https://login.xero.com/identity/connect/authorize?" + new URLSearchParams({ response_type: "code", client_id: process.env.XERO_CLIENT_ID!, redirect_uri: redirectUri(), scope: SCOPES, state });

interface Tokens { access: string; refresh: string; expires: number }
export class Refused extends Error {}
export class NeedsReconnect extends Error { constructor() { super("Xero access has expired or been removed. Reconnect it on the Practice page."); } }

async function tokenCall(body: Record<string, string>): Promise<Tokens> {
  const res = await fetch("https://identity.xero.com/connect/token", {
    method: "POST", body: new URLSearchParams(body), signal: AbortSignal.timeout(30_000),
    headers: { Authorization: "Basic " + Buffer.from(`${process.env.XERO_CLIENT_ID}:${process.env.XERO_CLIENT_SECRET}`).toString("base64") },
  });
  if (res.status === 400 && body.grant_type === "refresh_token") throw new NeedsReconnect();
  if (!res.ok) throw new Error(`Xero sign-in failed (${res.status})`);
  const j = await res.json();
  return { access: j.access_token, refresh: j.refresh_token, expires: Date.now() + (j.expires_in - 60) * 1000 };
}
export const exchangeCode = (code: string) => tokenCall({ grant_type: "authorization_code", code, redirect_uri: redirectUri() });

export async function listTenants(access: string): Promise<{ tenantId: string; tenantName: string; tenantType: string }[]> {
  const res = await fetch("https://api.xero.com/connections", { headers: { Authorization: `Bearer ${access}` }, signal: AbortSignal.timeout(30_000) });
  if (!res.ok) throw new Error(`Could not list Xero organisations (${res.status})`);
  return res.json();
}
export function saveConnection(label: string, t: Tokens) {
  return Number(run("INSERT INTO connections (label, tokens, updated) VALUES (?,?,?)", label, seal(JSON.stringify(t)), Date.now()).lastInsertRowid);
}

// Refresh tokens are single use, so only one refresh per connection may run at a time.
const refreshing = new Map<number, Promise<string>>();
async function accessToken(id: number): Promise<string> {
  const row = one<{ tokens: string }>("SELECT tokens FROM connections WHERE id = ?", id);
  if (!row) throw new NeedsReconnect();
  const t = JSON.parse(open(row.tokens)) as Tokens;
  if (t.expires > Date.now()) return t.access;
  let job = refreshing.get(id);
  if (!job) {
    job = tokenCall({ grant_type: "refresh_token", refresh_token: t.refresh }).then((n) => {
      run("UPDATE connections SET tokens = ?, status = 'ok', updated = ? WHERE id = ?", seal(JSON.stringify(n)), Date.now(), id);
      return n.access;
    }).catch((e) => { if (e instanceof NeedsReconnect) run("UPDATE connections SET status = 'expired' WHERE id = ?", id); throw e; }).finally(() => refreshing.delete(id));
    refreshing.set(id, job);
  }
  return job;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
export function xeroApi(connectionId: number, tenantId: string) {
  let last = 0;
  async function get<T>(path: string, params: Record<string, string> = {}): Promise<T> {
    const url = `https://api.xero.com/api.xro/2.0/${path}${Object.keys(params).length ? "?" + new URLSearchParams(params) : ""}`;
    for (let attempt = 0; ; attempt++) {
      // Xero allows 60 calls a minute per organisation.
      const wait = last + 1050 - Date.now();
      if (wait > 0) await sleep(wait);
      last = Date.now();
      const res = await fetch(url, { headers: { Authorization: `Bearer ${await accessToken(connectionId)}`, "xero-tenant-id": tenantId, Accept: "application/json" }, signal: AbortSignal.timeout(60_000) });
      if (res.ok) return res.json() as Promise<T>;
      const after = Number(res.headers.get("retry-after") ?? 5);
      if ((res.status === 429 || res.status >= 500) && attempt < 3 && after <= 60) { await sleep(Math.max(1, after) * 1000); continue; }
      if (res.status === 429) throw new Error("Xero's daily request limit has been reached for this organisation. Try again tomorrow.");
      if (res.status === 401 || res.status === 403) throw new Refused(`Xero refused access to ${path.split("?")[0]} (${res.status}). Reconnect this organisation and check the app's permissions.`);
      throw new Error(`Xero returned an error for ${path} (${res.status})`);
    }
  }
  async function pages<T>(path: string, key: string, params: Record<string, string>): Promise<T[]> {
    const out: T[] = [];
    for (let page = 1; ; page++) {
      const batch = (await get<Record<string, T[]>>(path, { ...params, page: String(page), pageSize: "1000" }))[key] ?? [];
      out.push(...batch);
      // Some endpoints ignore pageSize and return 100, so stop only on an empty page or a clearly short one.
      if (batch.length < 100) return out;
    }
  }
  return { get, pages };
}
export const connections = () => all<{ id: number; label: string; status: string; updated: number }>("SELECT id, label, status, updated FROM connections ORDER BY id");
