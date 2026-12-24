import { setDismissed } from "@/app/actions";
import { ActionButton } from "@/components/forms";
import { requireClient } from "@/lib/auth";
import { fmtDate } from "@/lib/dates";
import { deadlines } from "@/lib/finance/deadlines";
import type { Alert } from "@/lib/finance/alerts";
import { alertsFor } from "@/lib/view";

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { user, client: c } = await requireClient((await params).id), staff = user.role !== "client";
  if (!c.snapshot) return null;
  const { open, dismissed } = alertsFor(c, user), dates = deadlines(c.snapshot, c.settings.vatGroup, 180);
  const list = (xs: Alert[], gone: boolean) => <ul className="alerts">{xs.map((a) => <li key={a.key} className={a.severity}><div><b>{a.title}</b><p>{a.detail}</p>{a.items.length > 0 && <ul>{a.items.map((i) => <li key={i}>{i}</li>)}</ul>}{staff && a.practiceOnly && <span className="tag">Practice only</span>}</div>{staff && <ActionButton className="link" action={setDismissed.bind(null, c.id, a.key, !gone)}>{gone ? "Bring back" : "Dismiss"}</ActionButton>}</li>)}</ul>;
  const act = open.filter((a) => a.severity === "act"), watch = open.filter((a) => a.severity === "watch");
  return <>
    {!open.length && <div className="empty"><h2>Nothing needs attention</h2><p>Checks run each time the figures refresh.</p></div>}
    {act.length > 0 && <section><h2>Urgent</h2>{list(act, false)}</section>}
    {watch.length > 0 && <section><h2>Worth checking</h2>{list(watch, false)}</section>}
    <section><h2>Tax and filing dates, next six months</h2>{dates.length ? <table className="narrow"><thead><tr><th>Due</th><th>What</th><th>Period ending</th></tr></thead><tbody>{dates.map((d) => <tr key={d.label + d.date}><td>{fmtDate(d.date)}</td><td>{d.label}</td><td>{fmtDate(d.periodEnd)}</td></tr>)}</tbody></table> : <p>None.</p>}<p className="note">Worked out from the year end and VAT quarter, for a UK private company with a normal 12 month period. Xero does not say what has already been filed.</p></section>
    {dismissed.length > 0 && <details className="data"><summary>Dismissed ({dismissed.length})</summary>{list(dismissed, true)}</details>}
  </>;
}
