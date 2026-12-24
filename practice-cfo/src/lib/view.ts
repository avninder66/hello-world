import "server-only";
import { all } from "./db";
import type { Client } from "./db";
import type { User } from "./auth";
import { alerts } from "./finance/alerts";

/** Alerts this person may see, split by whether the practice has dismissed them. */
export function alertsFor(c: Client, u: User) {
  if (!c.snapshot) return { open: [], dismissed: [] };
  const gone = new Set(all<{ key: string }>("SELECT key FROM dismissed WHERE client_id = ?", c.id).map((r) => r.key));
  const list = alerts(c.snapshot, c.settings).filter((a) => u.role !== "client" || !a.practiceOnly);
  return { open: list.filter((a) => !gone.has(a.key)), dismissed: list.filter((a) => gone.has(a.key)) };
}
