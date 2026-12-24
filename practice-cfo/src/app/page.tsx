import Link from "next/link";
import { requireUser, visibleClientIds } from "@/lib/auth";
import { loadClient } from "@/lib/db";
import { fmtDate } from "@/lib/dates";
import { money, plural } from "@/lib/format";
import { ageing } from "@/lib/finance/ageing";
import { forecastInputs, runForecast } from "@/lib/finance/forecast";
import { cashTotal } from "@/lib/finance/metrics";
import { alertsFor } from "@/lib/view";

export default async function Page() {
  const u = await requireUser();
  const rows = visibleClientIds(u).map((id) => {
    const c = loadClient(id)!, s = c.snapshot;
    if (!s) return { c, s: null };
    const a = alertsFor(c, u).open, fc = runForecast(forecastInputs(s, c.settings));
    return { c, s, a, urgent: a.filter((x) => x.severity === "act").length, ar: ageing(s.openItems, "AR", s.asOf), fc };
  }).sort((x, y) => (y.urgent ?? 0) - (x.urgent ?? 0) || (x.fc?.lowest.amount ?? 0) - (y.fc?.lowest.amount ?? 0));
  const short = rows.filter((r) => r.fc?.firstBelowZero).length;
  return <>
    <div className="head"><div><h1>{u.role === "client" ? "My businesses" : "Clients"}</h1>{rows.length > 0 && u.role !== "client" && <p className="sub">{short ? `${plural(short, "client")} forecast to run out of cash in the next 13 weeks.` : "No client is forecast to run out of cash in the next 13 weeks."}</p>}</div></div>
    {rows.length === 0 ? <div className="empty"><h2>No clients yet</h2><p>{u.role === "admin" ? <>Connect Xero on the <Link href="/practice">Practice page</Link> to add them.</> : "Ask your practice administrator to give you access."}</p></div> :
      <div className="scroll"><table className="list"><thead><tr><th>Client</th><th className="n">Cash today</th><th className="n">Lowest in 13 weeks</th><th className="n">Overdue from customers</th><th>Needs attention</th><th>Figures from</th></tr></thead><tbody>
        {rows.map(({ c, s, a, urgent, ar, fc }) => <tr key={c.id}>
          <th><Link href={`/clients/${c.id}`}>{c.name}</Link>{!c.live && <span className="tag">Demo</span>}</th>
          {s ? <><td className="n">{money(cashTotal(s), s.currency)}</td><td className={"n" + (fc!.lowest.amount < 0 ? " neg" : "")}>{money(fc!.lowest.amount, s.currency)}</td><td className="n">{money(Math.max(0, ar!.overdue), s.currency)}</td>
            <td>{a!.length ? <Link href={`/clients/${c.id}/alerts`} className={urgent ? "flag act" : "flag"}>{urgent ? `${urgent} urgent, ${a!.length} in all` : plural(a!.length, "thing") + " to check"}</Link> : "Nothing"}</td></> : <td colSpan={4}>{c.syncError ?? "First sync is running. Refresh in a minute."}</td>}
          <td>{s ? fmtDate(s.asOf) : "–"}{s && c.syncError && <span className="flag act"> Sync failed</span>}</td></tr>)}
      </tbody></table></div>}
  </>;
}
