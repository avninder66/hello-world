import { useEffect, type ReactNode } from "react";
import { addMonths, fmtDate, fmtDay, fmtMonth, fmtMonthShort } from "@shared/dates.ts";
import { ageing, BUCKETS } from "@shared/finance/ageing.ts";
import type { Alert } from "@shared/finance/alerts.ts";
import { runForecast } from "@shared/finance/forecast.ts";
import { cashTotal, lastCompleteMonth, monthsBetween, totals, yearStart } from "@shared/finance/metrics.ts";
import { money, pct } from "@shared/format.ts";
import type { PackData } from "@shared/pack.ts";
import type { ClientSettings } from "@shared/types.ts";
import { ApiError, call, message, useCall, type Out } from "./api";
import { AskPanel } from "./ask-panel";
import { Chart } from "./charts";
import { ForecastLab } from "./forecast-lab";
import { ActionButton, Form, PrintButton, Submit, type State } from "./forms";
import { go, Link, Tabs, useTitle } from "./router";
import { AgeingTable, PnlSummary } from "./tables";

type View = Out<"client">;
type Ready = View & { figures: NonNullable<View["figures"]> };
type P = { c: Ready; reload: () => Promise<void> };
const Problem = ({ error }: { error?: Error }) => (error ? <p className="msg bad">{error.message}</p> : <p className="sub">Loading…</p>);

export function ClientPage({ id, tab, month, missing }: { id: number; tab: string; month?: string; missing: ReactNode }) {
  const { data: c, error, reload } = useCall("client", { id }), syncing = !!c?.syncing;
  useTitle(c?.name ?? "Client");
  useEffect(() => { if (!syncing) return; const t = setInterval(() => void reload(), 6000); return () => clearInterval(t); }, [syncing, reload]);
  if (error instanceof ApiError && error.status === 404) return missing;
  if (!c) return <Problem error={error} />;
  const base = `/clients/${id}`, ready = c.figures ? (c as Ready) : null, staff = c.staff;
  const pages: Record<string, () => ReactNode> = {
    "": () => <Overview c={ready!} />, forecast: () => <ForecastLab inputs={ready!.figures.forecast} />, alerts: () => <Alerts c={ready!} reload={reload} />, ask: () => <Ask c={ready!} />,
    packs: () => (month ? <Pack c={ready!} month={month} missing={missing} /> : <Packs c={ready!} />), ...(staff ? { settings: () => <Settings c={ready!} reload={reload} /> } : {}),
  };
  if (!Object.hasOwn(pages, tab)) return missing;
  return <>
    <div className="head"><div><h1>{c.name}</h1><p className="sub">{c.figures ? `Figures from ${c.live ? "Xero" : "invented demo data"} on ${fmtDate(c.figures.asOf)}` : "No figures yet"}</p></div>{staff && (syncing ? <span className="sub" role="status">Syncing, about a minute…</span> : <ActionButton action={async () => { await call("sync", { id }); await reload(); }}>{c.live ? "Sync from Xero" : "Refresh demo"}</ActionButton>)}</div>
    {c.syncError && <p className="msg bad">The last sync failed{c.figures ? ", so older figures are showing" : ""}. {c.syncError}</p>}
    {c.figures?.warnings.map((w) => <p key={w} className="msg">{w}</p>)}
    <Tabs items={[["Overview", base], ["Cash forecast", `${base}/forecast`], [`Alerts (${c.alerts.open.length})`, `${base}/alerts`], ["Ask", `${base}/ask`], ["Board packs", `${base}/packs`], ...(staff ? [["Settings", `${base}/settings`] as [string, string]] : [])]} />
    {ready ? pages[tab]() : <div className="empty"><h2>Waiting for figures</h2><p>The first sync from Xero starts within five minutes and takes about a minute.</p></div>}
  </>;
}

function Overview({ c }: { c: Ready }) {
  const s = c.figures;
  const m = (n: number) => money(n, s.currency), last = lastCompleteMonth(s.asOf), prev = addMonths(last, -1), ys = yearStart(s, last), base = `/clients/${c.id}`;
  const t = (a: string, b: string) => totals(monthsBetween(s, a, b)), now = t(last, last), before = t(prev, prev);
  const ar = ageing(s.openItems, "AR", s.asOf), ap = ageing(s.openItems, "AP", s.asOf), fc = runForecast(s.forecast), al = c.alerts.open, year = monthsBetween(s, addMonths(last, -11), last);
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

function Alerts({ c, reload }: P) {
  const { staff, alerts: { open, dismissed } } = c, dates = c.figures.deadlines;
  const list = (xs: Alert[], gone: boolean) => <ul className="alerts">{xs.map((a) => <li key={a.key} className={a.severity}><div><b>{a.title}</b><p>{a.detail}</p>{a.items.length > 0 && <ul>{a.items.map((i) => <li key={i}>{i}</li>)}</ul>}{staff && a.practiceOnly && <span className="tag">Practice only</span>}</div>{staff && <ActionButton className="link" action={async () => { await call("dismiss", { id: c.id, key: a.key, dismissed: !gone }); await reload(); }}>{gone ? "Bring back" : "Dismiss"}</ActionButton>}</li>)}</ul>;
  const act = open.filter((a) => a.severity === "act"), watch = open.filter((a) => a.severity === "watch");
  return <>
    {!open.length && <div className="empty"><h2>Nothing needs attention</h2><p>Checks run each time the figures refresh.</p></div>}
    {act.length > 0 && <section><h2>Urgent</h2>{list(act, false)}</section>}
    {watch.length > 0 && <section><h2>Worth checking</h2>{list(watch, false)}</section>}
    <section><h2>Tax and filing dates, next six months</h2>{dates.length ? <table className="narrow"><thead><tr><th>Due</th><th>What</th><th>Period ending</th></tr></thead><tbody>{dates.map((d) => <tr key={d.label + d.date}><td>{fmtDate(d.date)}</td><td>{d.label}</td><td>{fmtDate(d.periodEnd)}</td></tr>)}</tbody></table> : <p>None.</p>}<p className="note">Worked out from the year end and VAT quarter, for a UK private company with a normal 12 month period. Xero does not say what has already been filed.</p></section>
    {dismissed.length > 0 && <details className="data"><summary>Dismissed ({dismissed.length})</summary>{list(dismissed, true)}</details>}
  </>;
}

const IDEAS = ["Which customers should we chase first?", "Why did profit change last month?", "What happens to cash if customers pay 30 days later?", "Which overheads have grown the most this year?"];
function Ask({ c }: { c: Ready }) {
  const { data, error } = useCall("chat", { id: c.id });
  return data ? <AskPanel clientId={c.id} ready={c.aiReady} initial={data.map((m) => ({ ...m, workings: m.workings ?? undefined }))} suggestions={IDEAS} /> : <Problem error={error} />;
}

function Packs({ c }: { c: Ready }) {
  const { data, error } = useCall("packs", { id: c.id }), staff = c.staff;
  if (!data) return <Problem error={error} />;
  const { packs, next } = data, when = (d: string) => new Date(d).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "Europe/London" });
  return <section>
    {staff && next && !packs.some((p) => p.month === next) && <p><ActionButton className="btn" busy="Drafting…" action={async () => { const r = await call("draftPack", { id: c.id }); go(`/clients/${c.id}/packs/${r.month}`); }}>Draft {fmtMonth(next)} pack</ActionButton></p>}
    {packs.length ? <table className="narrow"><thead><tr><th>Month</th>{staff && <th>Status</th>}<th>Updated</th></tr></thead><tbody>{packs.map((p) => <tr key={p.month}><th><Link href={`/clients/${c.id}/packs/${p.month}`}>{fmtMonth(p.month)}</Link></th>{staff && <td>{p.status === "published" ? "Published to client" : "Draft"}</td>}<td>{when(p.updated)}</td></tr>)}</tbody></table> : <div className="empty"><h2>No packs yet</h2><p>{staff ? "Draft one, edit the commentary, then publish it to the client." : "Your accountant has not published one yet."}</p></div>}
  </section>;
}

const DONE: Record<string, string> = { publish: "Published. The client can see it now.", unpublish: "Withdrawn. The client can no longer see it.", ai: "New commentary drafted. Check it before publishing." };
function Pack({ c, month, missing }: { c: Ready; month: string; missing: ReactNode }) {
  const { data: row, error, reload } = useCall("pack", { id: c.id, month }), staff = c.staff;
  if (error) return missing;
  if (!row) return <Problem />;
  const d = row.data, t = row.commentary, m = (n: number) => money(n, d.currency), draft = row.status === "draft";
  async function act(_: State, f: FormData): Promise<State> {
    const what = String(f.get("do")) as "save", str = (k: string) => String(f.get(k) ?? "").trim();
    try {
      await call("packAction", { id: c.id, month, do: what, commentary: f.has("headline") ? { headline: str("headline"), performance: str("performance"), cash: str("cash"), actions: str("actions").split("\n").map((x) => x.trim()).filter(Boolean) } : undefined });
      if ((what as string) === "discard") { go(`/clients/${c.id}/packs`); return null; }
      await reload();
      return { ok: DONE[what] ?? "Saved." };
    } catch (e) { return { error: message(e) }; }
  }
  const names = { income: "Sales", costOfSales: "Direct costs", otherIncome: "Other income", overheads: "Overheads" } as const, groups = { bank: "Bank", currentAsset: "Current assets", fixedAsset: "Fixed assets", currentLiability: "Due within a year", longLiability: "Due after a year", equity: "Capital and reserves" } as const;
  const owed = (title: string, a: PackData["receivables"]) => <div><h3>{title}: {m(a.total)}</h3><table><tbody>{BUCKETS.map((b, i) => <tr key={b}><td>{b}</td><td className="n">{m(a.buckets[i])}</td></tr>)}</tbody></table><h3>Largest</h3><table><tbody>{a.top.map((x) => <tr key={x.contact}><td>{x.contact}</td><td className="n">{m(x.total)}</td></tr>)}</tbody></table></div>;
  return <>
    <div className="bar noprint"><PrintButton />{staff && <span className="tag">{draft ? "Draft, not visible to client" : "Published to client"}</span>}</div>
    {staff && (draft ? <Form key={JSON.stringify(t)} className="editor noprint" action={act}>
      <h2>Edit commentary</h2><label>Headline<input name="headline" defaultValue={t.headline} /></label><label>Performance<textarea name="performance" rows={5} defaultValue={t.performance} /></label><label>Cash<textarea name="cash" rows={4} defaultValue={t.cash} /></label><label>Actions, one per line<textarea name="actions" rows={4} defaultValue={t.actions.join("\n")} /></label>
      <div className="row"><Submit value="save" busy="Saving…">Save</Submit><Submit value="publish" className="btn quiet" busy="Publishing…">Save and publish to client</Submit>{c.aiReady && <Submit value="ai" className="btn quiet" busy="Writing…">Rewrite with Claude</Submit>}<Submit value="discard" className="link">Discard draft</Submit></div></Form> :
      <Form className="noprint" action={act}><Submit value="unpublish" className="btn quiet">Withdraw to edit</Submit></Form>)}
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

function Settings({ c, reload }: P) {
  const s = c.settings!;
  async function save(_: State, f: FormData): Promise<State> {
    const n = (k: string) => { const t = String(f.get(k)).replace(/[£,%\s]/g, "").replace("\u2212", "-"); return t ? Number(t) : NaN; };
    const settings: ClientSettings = { minCash: n("minCash"), financeAdvancePct: n("financeAdvancePct"), otherMonthlyPayments: n("otherMonthlyPayments"), vatGroup: String(f.get("vatGroup")) as ClientSettings["vatGroup"], vatConfirmed: f.has("vatConfirmed"), collection: [0, 1, 2, 3, 4, 5].map((i) => n(`c${i}`)) as ClientSettings["collection"] };
    const share = (x: number) => x >= 0 && x <= 100;
    if (!Number.isFinite(settings.minCash) || !(settings.otherMonthlyPayments >= 0) || ![settings.financeAdvancePct, ...settings.collection].every(share)) return { error: "Check the numbers. Percentages run from 0 to 100." };
    try { await call("saveSettings", { id: c.id, settings }); await reload(); return { ok: "Settings saved." }; } catch (e) { return { error: message(e) }; }
  }
  return <Form className="settings" action={save}>
    <fieldset><legend>Cash</legend>
      <label>Minimum comfortable cash<input name="minCash" inputMode="decimal" defaultValue={s.minCash} /><small>You are alerted when the forecast drops below this.</small></label>
      <label>Loans, dividends and drawings each month<input name="otherMonthlyPayments" inputMode="decimal" defaultValue={s.otherMonthlyPayments} /><small>These never reach profit and loss, so the forecast needs them from you.</small></label>
      <label>Invoice finance advance, %<input name="financeAdvancePct" inputMode="decimal" defaultValue={s.financeAdvancePct} /><small>Share of each sales invoice the lender pays up front. Leave at 0 if there is no facility.</small></label></fieldset>
    <fieldset><legend>VAT</legend>
      <label>VAT periods end<select name="vatGroup" defaultValue={s.vatGroup}><option value="mar">March, June, September, December</option><option value="jan">January, April, July, October</option><option value="feb">February, May, August, November</option><option value="monthly">Every month</option><option value="none">Not VAT registered</option></select></label>
      <label className="check"><input type="checkbox" name="vatConfirmed" defaultChecked={s.vatConfirmed} />I have checked this against HMRC</label></fieldset>
    <fieldset><legend>How much overdue money to expect, %</legend><div className="six">{BUCKETS.map((b, i) => <label key={b}>{b}<input name={`c${i}`} inputMode="decimal" defaultValue={s.collection[i]} /></label>)}</div><small>By months past the due date. The rest is left out of the forecast.</small></fieldset>
    <Submit busy="Saving…">Save settings</Submit></Form>;
}
