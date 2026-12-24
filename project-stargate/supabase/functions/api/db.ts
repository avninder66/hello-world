import postgres from "postgres";
import { ageing } from "../_shared/finance/ageing.ts";
import { alerts } from "../_shared/finance/alerts.ts";
import { forecastInputs, runForecast } from "../_shared/finance/forecast.ts";
import { cashTotal } from "../_shared/finance/metrics.ts";
import { defaultSettings, type ClientSettings, type Snapshot } from "../_shared/types.ts";

export const sql = postgres(Deno.env.get("SUPABASE_DB_URL")!, { max: 3, idle_timeout: 20, prepare: false, onnotice: () => {} });
// deno-lint-ignore no-explicit-any
export const json = (x: unknown) => sql.json(x as any);
export const audit = (action: string, personId: number | null, clientId: number | null = null) =>
  sql`insert into stargate.audit (person_id, client_id, action) values (${personId}, ${clientId}, ${action})`;

const config = new Map<string, string>();
export async function setting(key: "app_url" | "api_url"): Promise<string> {
  if (!config.has(key)) {
    const [r] = await sql`select value from stargate.config where key = ${key}`;
    if (!r) throw new Error(`stargate.config has no ${key}`);
    config.set(key, r.value);
    setTimeout(() => config.delete(key), 60_000);
  }
  return config.get(key)!;
}

/** The few figures the client list needs, worked out when figures or settings change rather than on every visit. */
export function summarise(s: Snapshot, set: ClientSettings) {
  const fc = runForecast(forecastInputs(s, set));
  return {
    currency: s.currency, asOf: s.asOf, cash: cashTotal(s), lowest: fc.lowest.amount, runsOut: !!fc.firstBelowZero, overdue: ageing(s.openItems, "AR", s.asOf).overdue,
    alerts: alerts(s, set).map((a) => ({ key: a.key, severity: a.severity, practiceOnly: !!a.practiceOnly })),
  };
}
export type Summary = ReturnType<typeof summarise>;

export interface ClientRow { id: number; name: string; tenant_id: string | null; connection_id: number | null; settings: Partial<ClientSettings>; summary: Summary | null; sync_error: string | null; sync_started: Date | null }
/** A sync older than this was cut off by the platform's time limit. */
const CUT_OFF = 7 * 60_000;
export const syncState = (r: Pick<ClientRow, "sync_error" | "sync_started">) => {
  const age = r.sync_started ? Date.now() - r.sync_started.getTime() : null;
  return { syncing: age !== null && age < CUT_OFF, syncError: age !== null && age >= CUT_OFF ? "The last sync did not finish. Try again." : r.sync_error };
};
export interface Client { id: number; name: string; live: boolean; syncing: boolean; syncError: string | null; snapshot: Snapshot | null; settings: ClientSettings }
export async function loadClient(id: number): Promise<Client | null> {
  const [r] = await sql<(ClientRow & { data: Snapshot | null })[]>`select c.*, s.data from stargate.clients c left join stargate.snapshots s on s.client_id = c.id where c.id = ${id}`;
  return r ? { id: r.id, name: r.name, live: !!r.tenant_id, ...syncState(r), snapshot: r.data, settings: { ...defaultSettings(r.data?.suggestedVat), ...r.settings } } : null;
}
export async function saveSnapshot(id: number, s: Snapshot) {
  await sql.begin(async (tx) => {
    // Lock the row so settings saved at the same moment cannot leave an out-of-date summary behind.
    const [c] = await tx`select settings from stargate.clients where id = ${id} for update`;
    if (!c) return;
    await tx`insert into stargate.snapshots (client_id, data) values (${id}, ${json(s)}) on conflict (client_id) do update set data = excluded.data`;
    await tx`update stargate.clients set summary = ${json(summarise(s, { ...defaultSettings(s.suggestedVat), ...c.settings }))} where id = ${id}`;
  });
}
