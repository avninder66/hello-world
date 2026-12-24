import { createCipheriv, createDecipheriv, createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { Buffer } from "node:buffer";
import { sql } from "./db.ts";

export const token = () => randomBytes(32).toString("base64url");
export const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");
export const safeEqual = (a: string, b: string) => timingSafeEqual(Buffer.from(sha256(a)), Buffer.from(sha256(b)));

const secrets = new Map<string, string>();
/** Secrets that the database generated and keeps in Vault. */
export async function vault(name: string): Promise<string> {
  if (!secrets.has(name)) {
    const [r] = await sql`select decrypted_secret as s from vault.decrypted_secrets where name = ${name}`;
    if (!r?.s) throw new Error(`Vault has no secret called ${name}`);
    secrets.set(name, r.s);
  }
  return secrets.get(name)!;
}
const key = async () => Buffer.from(await vault("stargate_token_key"), "base64");
/** AES-256-GCM, used for Xero tokens at rest. */
export async function seal(text: string) {
  const iv = randomBytes(12), c = createCipheriv("aes-256-gcm", await key(), iv);
  const body = Buffer.concat([c.update(text, "utf8"), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), body]).toString("base64");
}
export async function open(sealed: string) {
  const b = Buffer.from(sealed, "base64"), d = createDecipheriv("aes-256-gcm", await key(), b.subarray(0, 12));
  d.setAuthTag(b.subarray(12, 28));
  return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString("utf8");
}
