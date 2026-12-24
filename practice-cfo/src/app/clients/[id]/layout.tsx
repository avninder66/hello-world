import type { Metadata } from "next";
import { syncNow } from "@/app/actions";
import { ActionButton } from "@/components/forms";
import { Tabs } from "@/components/tabs";
import { requireClient } from "@/lib/auth";
import { fmtDate } from "@/lib/dates";
import { alertsFor } from "@/lib/view";

type P = { params: Promise<{ id: string }> };
export async function generateMetadata({ params }: P): Promise<Metadata> { return { title: (await requireClient((await params).id)).client.name }; }
export default async function Layout({ params, children }: P & { children: React.ReactNode }) {
  const { user, client: c } = await requireClient((await params).id), staff = user.role !== "client", base = `/clients/${c.id}`;
  return <>
    <div className="head"><div><h1>{c.name}</h1><p className="sub">{c.snapshot ? `Figures from ${c.live ? "Xero" : "invented demo data"} on ${fmtDate(c.snapshot.asOf)}` : "No figures yet"}</p></div>{staff && <ActionButton action={syncNow.bind(null, c.id)} busy={c.live ? "Syncing, about a minute…" : "Refreshing…"}>{c.live ? "Sync from Xero" : "Refresh demo"}</ActionButton>}</div>
    {staff && c.syncError && <p className="msg bad">The last sync failed, so older figures are showing. {c.syncError}</p>}
    {staff && c.snapshot?.warnings.map((w) => <p key={w} className="msg">{w}</p>)}
    <Tabs items={[["Overview", base], ["Cash forecast", `${base}/forecast`], [`Alerts (${alertsFor(c, user).open.length})`, `${base}/alerts`], ["Ask", `${base}/ask`], ["Board packs", `${base}/packs`], ...(staff ? [["Settings", `${base}/settings`] as [string, string]] : [])]} />
    {c.snapshot ? children : <div className="empty"><h2>Waiting for figures</h2><p>The first sync from Xero takes about a minute. Refresh this page to check.</p></div>}
  </>;
}
