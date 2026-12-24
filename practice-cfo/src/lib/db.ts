import "server-only";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { defaultSettings, type ClientSettings, type Snapshot } from "./types";

const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (id INTEGER PRIMARY KEY, email TEXT UNIQUE NOT NULL, name TEXT NOT NULL, role TEXT NOT NULL CHECK (role IN ('admin','staff','client')), password TEXT, active INTEGER NOT NULL DEFAULT 1);
CREATE TABLE IF NOT EXISTS invites (hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, expires INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS sessions (hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, expires INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS login_attempts (email TEXT NOT NULL, at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS connections (id INTEGER PRIMARY KEY, label TEXT NOT NULL, tokens TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'ok', updated INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS clients (id INTEGER PRIMARY KEY, name TEXT NOT NULL, tenant_id TEXT UNIQUE, connection_id INTEGER REFERENCES connections(id), settings TEXT, sync_error TEXT);
CREATE TABLE IF NOT EXISTS access (user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, client_id INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE, PRIMARY KEY (user_id, client_id));
CREATE TABLE IF NOT EXISTS snapshots (client_id INTEGER PRIMARY KEY REFERENCES clients(id) ON DELETE CASCADE, data TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS dismissed (client_id INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE, key TEXT NOT NULL, user_id INTEGER NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (client_id, key));
CREATE TABLE IF NOT EXISTS messages (id INTEGER PRIMARY KEY, client_id INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, role TEXT NOT NULL, text TEXT NOT NULL, workings TEXT, at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS packs (client_id INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE, month TEXT NOT NULL, data TEXT NOT NULL, commentary TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'draft', updated INTEGER NOT NULL, PRIMARY KEY (client_id, month));
CREATE TABLE IF NOT EXISTS audit (id INTEGER PRIMARY KEY, at INTEGER NOT NULL, user_id INTEGER, client_id INTEGER, action TEXT NOT NULL);
`;
const g = globalThis as unknown as { __db?: DatabaseSync };
export function db() {
  if (!g.__db) {
    const path = process.env.DATABASE_PATH ?? "data/practice.db";
    mkdirSync(dirname(path), { recursive: true });
    const d = new DatabaseSync(path);
    d.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;");
    d.exec(SCHEMA);
    g.__db = d;
  }
  return g.__db;
}
type P = string | number | null;
export const all = <T,>(sql: string, ...p: P[]) => (db().prepare(sql).all(...p) as object[]).map((r) => ({ ...r })) as T[];
export const one = <T,>(sql: string, ...p: P[]) => all<T>(sql, ...p)[0] as T | undefined;
export const run = (sql: string, ...p: P[]) => db().prepare(sql).run(...p);
export const audit = (action: string, userId: number | null, clientId: number | null = null) =>
  run("INSERT INTO audit (at, user_id, client_id, action) VALUES (?,?,?,?)", Date.now(), userId, clientId, action);

export interface ClientRow { id: number; name: string; tenant_id: string | null; connection_id: number | null; settings: string | null; sync_error: string | null }
export interface Client { id: number; name: string; live: boolean; syncError: string | null; snapshot: Snapshot | null; settings: ClientSettings }
export function loadClient(id: number): Client | null {
  const r = one<ClientRow & { data: string | null }>("SELECT c.*, s.data FROM clients c LEFT JOIN snapshots s ON s.client_id = c.id WHERE c.id = ?", id);
  if (!r) return null;
  const snapshot = r.data ? (JSON.parse(r.data) as Snapshot) : null;
  return { id: r.id, name: r.name, live: !!r.tenant_id, syncError: r.sync_error, snapshot, settings: { ...defaultSettings(snapshot?.suggestedVat), ...(r.settings ? JSON.parse(r.settings) : {}) } };
}
export const saveSnapshot = (id: number, s: Snapshot) =>
  run("INSERT INTO snapshots (client_id, data) VALUES (?,?) ON CONFLICT (client_id) DO UPDATE SET data = excluded.data", id, JSON.stringify(s));
