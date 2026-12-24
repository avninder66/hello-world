import Link from "next/link";
import { Chart } from "@/components/charts";
import { AgeingTable, PnlSummary } from "@/components/tables";
import { requireClient } from "@/lib/auth";
import { addMonths, fmtDate, fmtMonth, fmtMonthShort } from "@/lib/dates";
import { ageing } from "@/lib/finance/ageing";
import { forecastInputs, runForecast } from "@/lib/finance/forecast";
import { cashTotal, lastCompleteMonth, monthsBetween, totals, yearStart } from "@/lib/finance/metrics";
import { money, pct } from "@/lib/format";
import { alertsFor } from "@/lib/view";

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { user, client: c } = await requireClient((await params).id), s = c.snapshot;
  if (!s) return null;
  const m = (n: number) => money(n, s.currency), last = lastCompleteMonth(s.asOf), prev = addMonths(last, -1), ys = yearStart(s, last), base = `/clients/${c.id}`;
  const t = (a: string, b: string) => totals(monthsBetween(s, a, b)), now = t(last, last), before = t(prev, prev);
  const ar = ageing(s.openItems, "AR", s.asOf), ap = ageing(s.openItems, "AP", s.asOf), fc = runForecast(forecastInputs(s, c.settings)), al = alertsFor(c, user).open, year = monthsBetween(s, addMonths(last, -11), last);
  return <>
    <section className="answer">
      <div className="cash"><h2>Cash today</h2><p className="hero">{m(cashTotal(s))}</p><p>{fc.firstBelowZero ? <><b className="neg">Forecast to run out</b> in the week ending {fmtDate(fc.firstBelowZero.end)}.</> : <>Lowest point ahead is {m(fc.lowest.amount)}, in the week ending {fmtDate(fc.lowest.date)}.</>} <Link href={`${base}/forecast`}>See the forecast</Link></p>
        <ul className="banks">{s.bankAccounts.map((b) => <li key={b.name}>{b.name}<span>{m(b.balance)}</span></li>)}</ul></div>
      <div><h2>Needs attention</h2>{al.length ? <ul className="alerts brief">{al.slice(0, 4).map((a) => <li key={a.key} className={a.severity}><b>{a.title}</b></li>)}</ul> : <p>Nothing to flag today.</p>}{al.length > 0 && <Link href={`${base}/alerts`}>See all {al.length} with details</Link>}</div>
    </section>
    <section><h2>Sales and profit</h2><p className="sub">{fmtMonth(last)} made {now.netProfit >= 0 ? "a profit" : "a loss"} of {m(Math.abs(now.netProfit))} on sales of {m(now.income)}{before.income > 0 && `, with sales ${now.income >= before.income ? "up" : "down"} ${pct(Math.abs(now.income / before.income - 1))} on the month before`}.</p>
      <div className="split"><Chart title="Sales and net profit by month" kind="column" currency={s.currency} labels={year.map((x) => fmtMonthShort(x.month))} series={[{ name: "Sales", colour: "var(--s1)", values: year.map((x) => totals([x]).income) }, { name: "Net profit", colour: "var(--s2)", values: year.map((x) => totals([x]).netProfit) }]} />
        <PnlSummary currency={s.currency} cols={[{ label: fmtMonthShort(last), t: now }, { label: fmtMonthShort(prev), t: before }, { label: "Year to date", t: t(ys, last) }]} /></div></section>
    <section><h2>Customers owe {m(ar.total)}</h2><p className="sub">{m(ar.overdue)} is overdue, by months past the due date.{ar.unallocated < -0.5 && ` Includes ${m(-ar.unallocated)} of credits not yet matched to an invoice.`}</p><AgeingTable a={ar} currency={s.currency} who="Customer" /></section>
    <section><h2>Suppliers are owed {m(ap.total)}</h2><p className="sub">{m(ap.overdue)} is overdue.</p><AgeingTable a={ap} currency={s.currency} who="Supplier" /></section>
  </>;
}
