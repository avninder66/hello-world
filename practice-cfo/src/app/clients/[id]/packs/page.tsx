import Link from "next/link";
import { draftPack } from "@/app/actions";
import { ActionButton } from "@/components/forms";
import { requireClient } from "@/lib/auth";
import { all } from "@/lib/db";
import { fmtMonth } from "@/lib/dates";
import { lastCompleteMonth } from "@/lib/finance/metrics";
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { user, client: c } = await requireClient((await params).id), staff = user.role !== "client";
  if (!c.snapshot) return null;
  const packs = all<{ month: string; status: string; updated: number }>(`SELECT month, status, updated FROM packs WHERE client_id = ? ${staff ? "" : "AND status = 'published'"} ORDER BY month DESC`, c.id), next = lastCompleteMonth(c.snapshot.asOf), when = (n: number) => new Date(n).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "Europe/London" });
  return <section>
    {staff && !packs.some((p) => p.month === next) && <p><ActionButton className="btn" busy="Drafting…" action={draftPack.bind(null, c.id)}>Draft {fmtMonth(next)} pack</ActionButton></p>}
    {packs.length ? <table className="narrow"><thead><tr><th>Month</th>{staff && <th>Status</th>}<th>Updated</th></tr></thead><tbody>{packs.map((p) => <tr key={p.month}><th><Link href={`/clients/${c.id}/packs/${p.month}`}>{fmtMonth(p.month)}</Link></th>{staff && <td>{p.status === "published" ? "Published to client" : "Draft"}</td>}<td>{when(p.updated)}</td></tr>)}</tbody></table> : <div className="empty"><h2>No packs yet</h2><p>{staff ? "Draft one, edit the commentary, then publish it to the client." : "Your accountant has not published one yet."}</p></div>}
  </section>;
}
