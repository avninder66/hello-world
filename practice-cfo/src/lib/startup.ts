import { hashPassword } from "./crypto";
import { all, one, run, saveSnapshot } from "./db";
import { todayInLondon } from "./dates";
import { demoClients } from "./demo";
import { syncClient } from "./xero/sync";

export function refreshDemo() {
  for (const d of demoClients(todayInLondon())) { const c = one<{ id: number }>("SELECT id FROM clients WHERE name = ? AND tenant_id IS NULL", d.name); if (c) saveSnapshot(c.id, d.snapshot); }
}
async function daily() {
  try {
    refreshDemo();
    // Live clients refresh once a day, on the first check after midnight.
    for (const c of all<{ id: number }>("SELECT c.id FROM clients c LEFT JOIN snapshots s ON s.client_id = c.id WHERE c.tenant_id IS NOT NULL AND (s.data IS NULL OR json_extract(s.data, '$.asOf') < ?)", todayInLondon())) await syncClient(c.id);
  } catch (e) { console.error("daily refresh failed", e); }
}
export async function startup() {
  const { ADMIN_EMAIL, ADMIN_PASSWORD, DEMO_DATA } = process.env;
  if (!one("SELECT 1 AS x FROM users")) {
    if (!ADMIN_EMAIL || !ADMIN_PASSWORD || ADMIN_PASSWORD.length < 12) console.warn("No users yet. Set ADMIN_EMAIL and ADMIN_PASSWORD (12 characters or more) and restart.");
    else run("INSERT INTO users (email, name, role, password) VALUES (?,?,'admin',?)", ADMIN_EMAIL.trim().toLowerCase(), "Administrator", await hashPassword(ADMIN_PASSWORD));
    if (DEMO_DATA === "1" && !one("SELECT 1 AS x FROM clients")) for (const d of demoClients(todayInLondon())) saveSnapshot(Number(run("INSERT INTO clients (name, settings) VALUES (?,?)", d.name, JSON.stringify(d.settings)).lastInsertRowid), d.snapshot);
  }
  void daily();
  setInterval(daily, 3600_000).unref();
}
