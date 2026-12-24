import "server-only";
import { cookies } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { all, loadClient, one, run, type Client } from "./db";
import { sha256, token } from "./crypto";

export interface User { id: number; email: string; name: string; role: "admin" | "staff" | "client" }
const COOKIE = "session", LIFE = 12 * 3600_000;
export const secureCookies = () => (process.env.APP_URL ?? "").startsWith("https://");

export async function startSession(userId: number) {
  const t = token();
  run("DELETE FROM sessions WHERE expires < ?", Date.now());
  run("INSERT INTO sessions (hash, user_id, expires) VALUES (?,?,?)", sha256(t), userId, Date.now() + LIFE);
  (await cookies()).set(COOKIE, t, { httpOnly: true, sameSite: "lax", secure: secureCookies(), path: "/", maxAge: LIFE / 1000 });
}
export async function endSession() {
  const jar = await cookies(), t = jar.get(COOKIE)?.value;
  if (t) run("DELETE FROM sessions WHERE hash = ?", sha256(t));
  jar.delete(COOKIE);
}
export async function currentUser(): Promise<User | null> {
  const t = (await cookies()).get(COOKIE)?.value;
  if (!t) return null;
  return one<User>("SELECT u.id, u.email, u.name, u.role FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.hash = ? AND s.expires > ? AND u.active = 1", sha256(t), Date.now()) ?? null;
}
export async function requireUser() { return (await currentUser()) ?? redirect("/login"); }
export async function requireAdmin() { const u = await requireUser(); if (u.role !== "admin") notFound(); return u; }

export const canSee = (u: User, clientId: number) =>
  u.role === "admin" || !!one("SELECT 1 AS x FROM access WHERE user_id = ? AND client_id = ?", u.id, clientId);
export const visibleClientIds = (u: User) =>
  (u.role === "admin" ? all<{ id: number }>("SELECT id FROM clients ORDER BY name") : all<{ id: number }>("SELECT c.id FROM clients c JOIN access a ON a.client_id = c.id WHERE a.user_id = ? ORDER BY c.name", u.id)).map((r) => r.id);

/** The single gate for client data. Someone without access gets the same 404 as a client that does not exist. */
export async function requireClient(rawId: string | number, practiceOnly = false): Promise<{ user: User; client: Client }> {
  const user = await requireUser(), id = Number(rawId);
  if (!Number.isInteger(id) || !canSee(user, id) || (practiceOnly && user.role === "client")) notFound();
  return { user, client: loadClient(id) ?? notFound() };
}
