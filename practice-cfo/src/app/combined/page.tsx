import { notFound } from "next/navigation";
import { Chart } from "@/components/charts";
import { requireUser, visibleClientIds } from "@/lib/auth";
import { loadClient, type Client } from "@/lib/db";
import { addMonths, fmtDay, fmtMonth } from "@/lib/dates";
import { ageing } from "@/lib/finance/ageing";
import { forecastInputs, runForecast } from "@/lib/finance/forecast";
import { cashTotal, lastCompleteMonth, monthsBetween, totals } from "@/lib/finance/metrics";
import { money } from "@/lib/format";
import type { Snapshot } from "@/lib/types";
export const metadata = { title: "Combined" };

export default async function Page({ searchParams }: { searchParams: Promise<{ c?: string | string[] }> }) {
  const u = await requireUser(); if (u.role === "client") notFound();
  const q = (await searchParams).c, picked = new Set((Array.isArray(q) ? q : q ? [q] : []).map(Number));
  const clients = visibleClientIds(u).map((id) => loadClient(id)!).filter((c): c is Client & { snapshot: Snapshot } => !!c.snapshot), chosen = clients.filter((c) => picked.has(c.id)), cur = chosen[0]?.snapshot.currency ?? "GBP", mixed = chosen.some((c) => c.snapshot.currency !== cur);
  const rows = chosen.map((c) => { const s = c.snapshot, last = lastCompleteMonth(s.asOf); return { c, last, asOf: s.asOf, cash: cashTotal(s), ar: ageing(s.openItems, "AR", s.asOf).total, ap: ageing(s.openItems, "AP", s.asOf).total, t: totals(monthsBetween(s, addMonths(last, -11), last)), fc: runForecast(forecastInputs(s, c.settings)) }; });
  const cols: [string, (r: (typeof rows)[number]) => number][] = [["Cash", (r) => r.cash], ["Owed by customers", (r) => r.ar], ["Owed to suppliers", (r) => r.ap], ["Sales, 12 months", (r) => r.t.income], ["Net profit, 12 months", (r) => r.t.netProfit], ["Cash after 13 weeks", (r) => r.fc.closing]];
  const stale = new Set(rows.map((r) => r.asOf)).size > 1;
  return <><div className="head"><div><h1>Combined</h1><p className="sub">Add up businesses under common ownership.</p></div></div>
    <form className="pick"><fieldset><legend>Include</legend>{clients.map((c) => <label key={c.id} className="check"><input type="checkbox" name="c" value={c.id} defaultChecked={picked.has(c.id)} />{c.name}</label>)}</fieldset><button className="btn">Combine</button></form>
    {mixed ? <p className="msg bad">These businesses report in different currencies, so they cannot be added together.</p> : rows.length > 1 ? <>
      <section><div className="scroll"><table><thead><tr><th>Business</th>{cols.map(([l]) => <th key={l} className="n">{l}</th>)}</tr></thead><tbody>{rows.map((r) => <tr key={r.c.id}><td>{r.c.name}</td>{cols.map(([l, f]) => <td key={l} className={"n" + (f(r) < 0 ? " neg" : "")}>{money(f(r), cur)}</td>)}</tr>)}<tr className="total"><th>Combined</th>{cols.map(([l, f]) => <td key={l} className="n">{money(rows.reduce((a, r) => a + f(r), 0), cur)}</td>)}</tr></tbody></table></div>
        <p className="note">A simple addition to {fmtMonth(rows[0].last)}. Trading and balances between these businesses are not removed, so this is not a consolidated account.{stale && " The businesses were last synced on different days."}</p></section>
      <section><h2>Combined cash forecast</h2><Chart title="Combined forecast cash" kind="line" currency={cur} labels={["Today", ...rows[0].fc.weeks.map((w) => fmtDay(w.end))]} series={[{ name: "Combined cash", colour: "var(--s1)", values: [rows.reduce((a, r) => a + r.cash, 0), ...rows[0].fc.weeks.map((_, i) => rows.reduce((a, r) => a + r.fc.weeks[i].closing, 0))] }]} /></section></> : <div className="empty"><h2>Pick two or more businesses</h2></div>}</>;
}
