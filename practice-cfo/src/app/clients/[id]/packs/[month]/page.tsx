import { notFound } from "next/navigation";
import { packAction } from "@/app/actions";
import { Chart } from "@/components/charts";
import { Form, PrintButton, Submit } from "@/components/forms";
import { PnlSummary } from "@/components/tables";
import { aiReady } from "@/lib/ai";
import { requireClient } from "@/lib/auth";
import { one } from "@/lib/db";
import { fmtDate, fmtDay, fmtMonth, fmtMonthShort } from "@/lib/dates";
import { BUCKETS } from "@/lib/finance/ageing";
import { money } from "@/lib/format";
import type { Commentary, PackData } from "@/lib/pack";

export default async function Page({ params }: { params: Promise<{ id: string; month: string }> }) {
  const { id, month } = await params, { user, client: c } = await requireClient(id), staff = user.role !== "client";
  const row = one<{ data: string; commentary: string; status: string }>("SELECT data, commentary, status FROM packs WHERE client_id = ? AND month = ?", c.id, month);
  if (!row || (!staff && row.status !== "published")) notFound();
  const d = JSON.parse(row.data) as PackData, t = JSON.parse(row.commentary) as Commentary, m = (n: number) => money(n, d.currency), draft = row.status === "draft";
  const names = { income: "Sales", costOfSales: "Direct costs", otherIncome: "Other income", overheads: "Overheads" } as const, groups = { bank: "Bank", currentAsset: "Current assets", fixedAsset: "Fixed assets", currentLiability: "Due within a year", longLiability: "Due after a year", equity: "Capital and reserves" } as const;
  const owed = (title: string, a: PackData["receivables"]) => <div><h3>{title}: {m(a.total)}</h3><table><tbody>{BUCKETS.map((b, i) => <tr key={b}><td>{b}</td><td className="n">{m(a.buckets[i])}</td></tr>)}</tbody></table><h3>Largest</h3><table><tbody>{a.top.map((x) => <tr key={x.contact}><td>{x.contact}</td><td className="n">{m(x.total)}</td></tr>)}</tbody></table></div>;
  return <>
    <div className="bar noprint"><PrintButton />{staff && <span className="tag">{draft ? "Draft, not visible to client" : "Published to client"}</span>}</div>
    {staff && (draft ? <Form key={row.commentary} className="editor noprint" action={packAction.bind(null, c.id, month)}>
      <h2>Edit commentary</h2><label>Headline<input name="headline" defaultValue={t.headline} /></label><label>Performance<textarea name="performance" rows={5} defaultValue={t.performance} /></label><label>Cash<textarea name="cash" rows={4} defaultValue={t.cash} /></label><label>Actions, one per line<textarea name="actions" rows={4} defaultValue={t.actions.join("\n")} /></label>
      <div className="row"><Submit value="save" busy="Saving…">Save</Submit><Submit value="publish" className="btn quiet" busy="Publishing…">Save and publish to client</Submit>{aiReady() && <Submit value="ai" className="btn quiet" busy="Writing…">Rewrite with Claude</Submit>}<Submit value="discard" className="link">Discard draft</Submit></div></Form> :
      <Form className="noprint" action={packAction.bind(null, c.id, month)}><Submit value="unpublish" className="btn quiet">Withdraw to edit</Submit></Form>)}
    <article className="pack">
      <header><p>{c.name}</p><h1>{fmtMonth(month)} management pack</h1></header>
      <p className="lead">{t.headline}</p>
      <div className="split text"><div><h2>Performance</h2><p>{t.performance}</p></div><div><h2>Cash</h2><p>{t.cash}</p></div></div>
      {t.actions.length > 0 && <><h2>What to do next</h2><ol>{t.actions.map((a, i) => <li key={i}>{a}</li>)}</ol></>}
      <section><h2>Profit and loss</h2><PnlSummary currency={d.currency} cols={[{ label: fmtMonthShort(month), t: d.pnl.month }, { label: "Month before", t: d.pnl.prev }, ...(d.pnl.lastYear ? [{ label: "Same month last year", t: d.pnl.lastYear }] : []), { label: `Year to date, from ${fmtMonthShort(d.yearStart)}`, t: d.pnl.ytd }]} />
        <Chart title="Sales and net profit by month" kind="column" currency={d.currency} labels={d.trend.map((x) => fmtMonthShort(x.month))} series={[{ name: "Sales", colour: "var(--s1)", values: d.trend.map((x) => x.income) }, { name: "Net profit", colour: "var(--s2)", values: d.trend.map((x) => x.netProfit) }]} /></section>
      <section><h2>Cash forecast</h2><p>From {m(d.forecast.opening)} on {fmtDate(d.asOf)} to {m(d.forecast.closing)} after 13 weeks. Lowest point {m(d.forecast.lowest.amount)}, week ending {fmtDate(d.forecast.lowest.date)}.</p><Chart title="Forecast cash balance" kind="line" currency={d.currency} labels={["Start", ...d.forecast.weeks.map((w) => fmtDay(w.end))]} limit={{ name: "Minimum cash", value: d.forecast.minCash }} series={[{ name: "Expected cash", colour: "var(--s1)", values: [d.forecast.opening, ...d.forecast.weeks.map((w) => w.closing)] }]} /></section>
      <section><h2>Money owed on {fmtDate(d.asOf)}</h2><div className="split">{owed("Customers owe", d.receivables)}{owed("Suppliers are owed", d.payables)}</div></section>
      <section><h2>Balance sheet at {fmtDate(d.balance.date)}</h2><table><tbody>{(Object.keys(groups) as (keyof typeof groups)[]).flatMap((g) => { const r = d.balance.rows.filter((x) => x.group === g), sign = /Liability/.test(g) ? -1 : 1; return r.length ? [<tr key={g} className="group"><th colSpan={2}>{groups[g]}</th></tr>, ...r.map((x) => <tr key={g + x.account}><td>{x.account}</td><td className="n">{m(x.amount * sign)}</td></tr>), ...(g === "longLiability" || (g === "currentLiability" && !d.balance.rows.some((x) => x.group === "longLiability")) ? [<tr key="net" className="total"><th>Net assets</th><td className="n">{m(d.balance.totals.netAssets)}</td></tr>] : [])] : []; })}</tbody></table></section>
      <section><h2>Profit and loss by account</h2><table><thead><tr><th>Account</th><th className="n">{fmtMonthShort(month)}</th><th className="n">Month before</th><th className="n">Year to date</th></tr></thead><tbody>{(Object.keys(names) as (keyof typeof names)[]).flatMap((g) => { const r = d.accounts.filter((x) => x.section === g); return r.length ? [<tr key={g} className="group"><th colSpan={4}>{names[g]}</th></tr>, ...r.map((x) => <tr key={g + x.account}><td>{x.account}</td><td className="n">{m(x.amount)}</td><td className="n">{m(x.prev)}</td><td className="n">{m(x.ytd)}</td></tr>)] : []; })}</tbody></table></section>
      <p className="note">Prepared from Xero records as they stood on {fmtDate(d.asOf)}. Unaudited. The forecast is an estimate based on recent trading.</p>
    </article>
  </>;
}
