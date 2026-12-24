"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { AiError, aiReady, ask, draftCommentary, type Working } from "@/lib/ai";
import { endSession, requireAdmin, requireClient, startSession } from "@/lib/auth";
import { checkPassword, hashPassword, sha256, token } from "@/lib/crypto";
import { all, audit, one, run } from "@/lib/db";
import { lastCompleteMonth } from "@/lib/finance/metrics";
import { packData, plainCommentary, type Commentary, type PackData } from "@/lib/pack";
import { refreshDemo } from "@/lib/startup";
import type { ClientSettings } from "@/lib/types";
import { syncClient } from "@/lib/xero/sync";

export type State = { error?: string; ok?: string; link?: string } | null;
const str = (f: FormData, k: string) => String(f.get(k) ?? "").trim();
const DUMMY = hashPassword("timing-equaliser");

export async function login(_: State, f: FormData): Promise<State> {
  const email = str(f, "email").toLowerCase(), since = Date.now() - 15 * 60_000;
  run("DELETE FROM login_attempts WHERE at < ?", since);
  if (one<{ n: number }>("SELECT COUNT(*) AS n FROM login_attempts WHERE email = ?", email)!.n >= 8) return { error: "Too many attempts. Wait 15 minutes and try again." };
  const u = one<{ id: number; password: string | null; active: number }>("SELECT id, password, active FROM users WHERE email = ?", email);
  const good = await checkPassword(String(f.get("password") ?? ""), u?.password ?? (await DUMMY));
  if (!u?.password || !u.active || !good) { run("INSERT INTO login_attempts VALUES (?,?)", email, Date.now()); return { error: "Email or password is wrong." }; }
  run("DELETE FROM login_attempts WHERE email = ?", email);
  await startSession(u.id);
  audit("Signed in", u.id);
  redirect("/");
}
export async function logout() { await endSession(); redirect("/login"); }

export async function acceptInvite(_: State, f: FormData): Promise<State> {
  const hash = sha256(str(f, "token")), pw = String(f.get("password") ?? "");
  const inv = one<{ user_id: number }>("SELECT i.user_id FROM invites i JOIN users u ON u.id = i.user_id WHERE i.hash = ? AND i.expires > ? AND u.active = 1", hash, Date.now());
  if (!inv) return { error: "This link has expired. Ask your accountant for a new one." };
  if (pw.length < 12) return { error: "Use at least 12 characters." };
  if (pw !== f.get("again")) return { error: "The two passwords do not match." };
  const h = await hashPassword(pw);
  if (!run("DELETE FROM invites WHERE hash = ?", hash).changes) return { error: "This link has already been used." };
  run("DELETE FROM sessions WHERE user_id = ?", inv.user_id);
  run("UPDATE users SET password = ? WHERE id = ?", h, inv.user_id);
  await startSession(inv.user_id);
  audit("Set password", inv.user_id);
  redirect("/");
}
function invite(userId: number) {
  const t = token();
  run("DELETE FROM invites WHERE user_id = ?", userId);
  run("INSERT INTO invites VALUES (?,?,?)", sha256(t), userId, Date.now() + 7 * 86400_000);
  return `${process.env.APP_URL ?? ""}/invite/${t}`;
}
export async function addUser(_: State, f: FormData): Promise<State> {
  const me = await requireAdmin(), email = str(f, "email").toLowerCase(), name = str(f, "name"), role = str(f, "role");
  if (!/^\S+@\S+\.\S+$/.test(email) || !name || !["admin", "staff", "client"].includes(role)) return { error: "Enter a name, a valid email and a role." };
  if (one("SELECT 1 AS x FROM users WHERE email = ?", email)) return { error: "Someone already uses that email." };
  const id = Number(run("INSERT INTO users (email, name, role) VALUES (?,?,?)", email, name, role).lastInsertRowid);
  for (const c of f.getAll("clients")) run("INSERT OR IGNORE INTO access SELECT ?, id FROM clients WHERE id = ?", id, Number(c));
  audit(`Added ${role} ${email}`, me.id);
  revalidatePath("/practice");
  return { ok: `Send this link to ${name}. It works once and expires in 7 days.`, link: invite(id) };
}
export async function updateUser(_: State, f: FormData): Promise<State> {
  const me = await requireAdmin(), id = Number(f.get("id")), what = str(f, "do");
  const u = one<{ email: string; name: string }>("SELECT email, name FROM users WHERE id = ?", id);
  if (!u) return { error: "That person no longer exists." };
  if (what === "link") { audit(`New sign-in link for ${u.email}`, me.id); return { ok: `New link for ${u.name}. It works once and expires in 7 days.`, link: invite(id) }; }
  if (what === "toggle") {
    if (id === me.id) return { error: "You cannot switch off your own login." };
    run("UPDATE users SET active = 1 - active WHERE id = ?", id); run("DELETE FROM sessions WHERE user_id = ?", id); run("DELETE FROM invites WHERE user_id = ?", id);
    audit(`Changed login status for ${u.email}`, me.id);
  } else {
    run("DELETE FROM access WHERE user_id = ?", id);
    for (const c of f.getAll("clients")) run("INSERT OR IGNORE INTO access SELECT ?, id FROM clients WHERE id = ?", id, Number(c));
    audit(`Changed client access for ${u.email}`, me.id);
  }
  revalidatePath("/practice");
  return { ok: "Saved." };
}
export async function removeDemo() {
  const me = await requireAdmin();
  run("DELETE FROM clients WHERE tenant_id IS NULL"); audit("Removed demo clients", me.id);
  revalidatePath("/", "layout");
}

export async function syncNow(id: number) {
  const { user, client } = await requireClient(id, true);
  if (client.live) await syncClient(id, user.id); else refreshDemo();
  revalidatePath("/", "layout");
}
export async function saveSettings(id: number, _: State, f: FormData): Promise<State> {
  const { user } = await requireClient(id, true);
  const n = (k: string, lo: number, hi: number) => { const v = Number(str(f, k).replace(/[£,\s]/g, "")); return Number.isFinite(v) && v >= lo && v <= hi ? v : null; };
  const minCash = n("minCash", -1e9, 1e9), financeAdvancePct = n("financeAdvancePct", 0, 100), otherMonthlyPayments = n("otherMonthlyPayments", 0, 1e9), vat = str(f, "vatGroup");
  const collection = [0, 1, 2, 3, 4, 5].map((i) => n(`c${i}`, 0, 100));
  if (minCash === null || financeAdvancePct === null || otherMonthlyPayments === null || collection.includes(null) || !["mar", "jan", "feb", "monthly", "none"].includes(vat)) return { error: "Check the numbers. Percentages run from 0 to 100." };
  const s: ClientSettings = { minCash, financeAdvancePct, otherMonthlyPayments, vatGroup: vat as ClientSettings["vatGroup"], vatConfirmed: f.get("vatConfirmed") === "on", collection: collection as ClientSettings["collection"] };
  run("UPDATE clients SET settings = ? WHERE id = ?", JSON.stringify(s), id);
  audit("Changed client settings", user.id, id);
  revalidatePath(`/clients/${id}`, "layout");
  return { ok: "Settings saved." };
}
export async function setDismissed(id: number, key: string, dismissed: boolean) {
  const { user } = await requireClient(id, true);
  if (dismissed) run("INSERT OR REPLACE INTO dismissed VALUES (?,?,?,?)", id, key.slice(0, 200), user.id, Date.now()); else run("DELETE FROM dismissed WHERE client_id = ? AND key = ?", id, key);
  revalidatePath(`/clients/${id}`, "layout");
}

export async function askQuestion(id: number, question: string): Promise<{ error: string } | { text: string; workings: Working[] }> {
  const { user, client } = await requireClient(id), q = question.trim().slice(0, 2000);
  if (!q) return { error: "Type a question first." };
  if (!client.snapshot) return { error: "This client has not synced from Xero yet." };
  if (!aiReady()) return { error: "Claude is not connected on this server yet." };
  if (one<{ n: number }>("SELECT COUNT(*) AS n FROM messages WHERE user_id = ? AND role = 'user' AND at > ?", user.id, Date.now() - 3600_000)!.n >= 40) return { error: "You have reached 40 questions this hour. Try again later." };
  const history = all<{ role: "user" | "assistant"; text: string }>("SELECT role, text FROM (SELECT * FROM messages WHERE client_id = ? AND user_id = ? ORDER BY id DESC LIMIT 12) ORDER BY id", id, user.id);
  try {
    const a = await ask(q, history, { s: client.snapshot, set: client.settings, practice: user.role !== "client" }, client.name);
    // Stored as a pair, so a failed question never leaves history out of step.
    run("INSERT INTO messages (client_id, user_id, role, text, at) VALUES (?,?,'user',?,?)", id, user.id, q, Date.now());
    run("INSERT INTO messages (client_id, user_id, role, text, workings, at) VALUES (?,?,'assistant',?,?,?)", id, user.id, a.text, JSON.stringify(a.workings), Date.now());
    return a;
  } catch (e) { return { error: e instanceof AiError ? e.message : "Something went wrong. Try again." }; }
}
export async function clearChat(id: number) {
  const { user } = await requireClient(id);
  run("DELETE FROM messages WHERE client_id = ? AND user_id = ?", id, user.id);
  revalidatePath(`/clients/${id}/ask`);
}

export async function draftPack(id: number) {
  const { user, client } = await requireClient(id, true);
  if (!client.snapshot) return;
  const month = lastCompleteMonth(client.snapshot.asOf);
  // Never overwrite a pack someone has edited or published.
  if (!one("SELECT 1 AS x FROM packs WHERE client_id = ? AND month = ?", id, month)) {
    const d = packData(client.snapshot, client.settings, month);
    run("INSERT OR IGNORE INTO packs (client_id, month, data, commentary, updated) VALUES (?,?,?,?,?)", id, month, JSON.stringify(d), JSON.stringify(plainCommentary(d)), Date.now());
    audit(`Drafted pack for ${month}`, user.id, id);
  }
  redirect(`/clients/${id}/packs/${month}`);
}
type PackRow = { data: string; status: string };
export async function packAction(id: number, month: string, _: State, f: FormData): Promise<State> {
  const { user, client } = await requireClient(id, true), what = str(f, "do"), row = one<PackRow>("SELECT data, status FROM packs WHERE client_id = ? AND month = ?", id, month);
  if (!row) return { error: "This pack no longer exists." };
  const put = (c: Commentary) => run("UPDATE packs SET commentary = ?, updated = ? WHERE client_id = ? AND month = ?", JSON.stringify(c), Date.now(), id, month);
  if (what === "unpublish") run("UPDATE packs SET status = 'draft' WHERE client_id = ? AND month = ?", id, month);
  else if (row.status === "published") return { error: "Withdraw the pack before changing it." };
  else if (what === "discard") { run("DELETE FROM packs WHERE client_id = ? AND month = ?", id, month); audit(`Discarded draft pack for ${month}`, user.id, id); revalidatePath(`/clients/${id}/packs`); redirect(`/clients/${id}/packs`); }
  else if (what === "ai") {
    if (!aiReady()) return { error: "Claude is not connected on this server yet." };
    try { put(await draftCommentary(JSON.parse(row.data) as PackData, client.name)); } catch (e) { return { error: e instanceof AiError ? e.message : "The commentary could not be drafted." }; }
  } else {
    put({ headline: str(f, "headline"), performance: str(f, "performance"), cash: str(f, "cash"), actions: str(f, "actions").split("\n").map((x) => x.trim()).filter(Boolean) });
    if (what === "publish") run("UPDATE packs SET status = 'published' WHERE client_id = ? AND month = ?", id, month);
  }
  audit(`Pack ${month}: ${what}`, user.id, id);
  revalidatePath(`/clients/${id}/packs`, "layout");
  return { ok: { publish: "Published. The client can see it now.", unpublish: "Withdrawn. The client can no longer see it.", ai: "New commentary drafted. Check it before publishing." }[what] ?? "Saved." };
}
