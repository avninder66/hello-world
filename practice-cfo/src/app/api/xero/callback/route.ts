import { cookies } from "next/headers";
import { requireAdmin } from "@/lib/auth";
import { safeEqual } from "@/lib/crypto";
import { audit, one, run } from "@/lib/db";
import { exchangeCode, listTenants, saveConnection } from "@/lib/xero/client";
import { syncClient } from "@/lib/xero/sync";

export async function GET(req: Request) {
  const user = await requireAdmin(), q = new URL(req.url).searchParams, jar = await cookies(), state = jar.get("xero_state")?.value;
  jar.delete({ name: "xero_state", path: "/api/xero" });
  const back = (m: string) => Response.redirect(`${process.env.APP_URL}/practice?xero=${m}`);
  const code = q.get("code");
  if (!code || !state || !safeEqual(state, q.get("state") ?? "")) return back(q.get("error") === "access_denied" ? "cancelled" : "failed");
  try {
    const tokens = await exchangeCode(code), tenants = (await listTenants(tokens.access)).filter((t) => t.tenantType === "ORGANISATION");
    const conn = saveConnection(`Connected by ${user.name}`, tokens), ids: number[] = [];
    for (const t of tenants) {
      const old = one<{ id: number }>("SELECT id FROM clients WHERE tenant_id = ?", t.tenantId);
      if (old) run("UPDATE clients SET connection_id = ?, sync_error = NULL WHERE id = ?", conn, old.id);
      ids.push(old?.id ?? Number(run("INSERT INTO clients (name, tenant_id, connection_id) VALUES (?,?,?)", t.tenantName, t.tenantId, conn).lastInsertRowid));
    }
    // A fresh sign-in replaces any earlier connection that no client uses now.
    run("DELETE FROM connections WHERE id NOT IN (SELECT connection_id FROM clients WHERE connection_id IS NOT NULL)");
    audit(`Connected ${tenants.length} Xero organisation(s)`, user.id);
    void (async () => { for (const id of ids) await syncClient(id, user.id); })();
    return back("connected");
  } catch (e) { console.error("Xero callback failed", e); return back("failed"); }
}
