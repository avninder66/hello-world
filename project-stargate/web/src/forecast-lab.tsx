import { useMemo, useState } from "react";
import { BASE, runForecast, type ForecastInputs, type Scenario } from "@shared/finance/forecast.ts";
import { fmtDate, fmtDay } from "@shared/dates.ts";
import { money, pct } from "@shared/format.ts";
import { Chart } from "./charts";

const signed = (n: number, unit: string) => (n === 0 ? "No change" : `${n > 0 ? "+" : "\u2212"}${Math.abs(n)}${unit}`);
export function ForecastLab({ inputs }: { inputs: ForecastInputs }) {
  const [sc, setSc] = useState<Scenario>(BASE), [oneOff, setOneOff] = useState("");
  const base = useMemo(() => runForecast(inputs), [inputs]), now = useMemo(() => runForecast(inputs, sc), [inputs, sc]);
  const changed = JSON.stringify(sc) !== JSON.stringify(BASE), gbp = (n: number) => money(n, inputs.currency);
  const set = (p: Partial<Scenario>) => setSc((s) => ({ ...s, ...p }));
  const debtors = [...inputs.receipts.reduce((m, r) => m.set(r.contactId, { name: r.contact, t: (m.get(r.contactId)?.t ?? 0) + r.expected }), new Map<string, { name: string; t: number }>())].sort((a, b) => b[1].t - a[1].t).slice(0, 12);
  const slider = (label: string, key: "salesPct" | "costPct" | "delayDays", min: number, max: number, step: number, unit: string) => (
    <label className="slider"><span>{label}<b>{signed(sc[key], unit)}</b></span><input type="range" min={min} max={max} step={step} value={sc[key]} onChange={(e) => set({ [key]: +e.target.value })} /></label>);
  const lines = [["existingInvoices", "Invoices already raised"], ["newSales", "New sales"], ["bills", "Bills already received"], ["newCosts", "New costs"], ["payroll", "Payroll"], ["tax", "VAT and corporation tax"], ["other", "Other"]] as const;
  const f = now.firstBelowZero, m = now.firstBelowMin;
  return (<>
    <section className="lab">
      <div>
        <h2>{f ? `Cash runs out in the week ending ${fmtDate(f.end)}` : m ? `Cash dips below ${gbp(inputs.minCash)} in the week ending ${fmtDate(m.end)}` : `Cash stays above ${gbp(inputs.minCash)} for 13 weeks`}</h2>
        <p className="sub">Lowest point {gbp(now.lowest.amount)}, week ending {fmtDate(now.lowest.date)}{changed && base.lowest.amount !== now.lowest.amount ? `. Without your changes: ${gbp(base.lowest.amount)}` : ""}.</p>
        <Chart title="Forecast cash balance at each week end" kind="line" currency={inputs.currency} labels={["Today", ...now.weeks.map((w) => fmtDay(w.end))]} limit={{ name: "Minimum cash", value: inputs.minCash }}
          series={[...(changed ? [{ name: "With your changes", colour: "var(--s2)", values: [inputs.openingCash, ...now.weeks.map((w) => w.closing)] }] : []), { name: "Expected cash", colour: "var(--s1)", values: [inputs.openingCash, ...base.weeks.map((w) => w.closing)] }]} />
      </div>
      <form className="levers" onSubmit={(e) => e.preventDefault()}>
        <h3>What if…</h3>
        {slider("New sales", "salesPct", -50, 50, 5, "%")}
        {slider("Customers pay later", "delayDays", 0, 60, 5, " days")}
        {slider("Costs and payroll", "costPct", -30, 30, 5, "%")}
        <label>This customer never pays<select value={sc.lostContactId ?? ""} onChange={(e) => set({ lostContactId: e.target.value || null })}><option value="">Nobody</option>{debtors.map(([id, d]) => <option key={id} value={id}>{d.name} ({gbp(d.t)})</option>)}</select></label>
        <div className="pair"><label>One-off, minus to pay out<input inputMode="decimal" placeholder="−20,000" value={oneOff} onChange={(e) => { setOneOff(e.target.value); const v = Number(e.target.value.replace(/[£,\s]/g, "").replace("\u2212", "-")); set({ oneOff: Number.isFinite(v) ? v : 0 }); }} /></label>
          <label>In week<select value={sc.oneOffWeek} onChange={(e) => set({ oneOffWeek: +e.target.value })}>{now.weeks.map((w) => <option key={w.index} value={w.index}>{w.index}</option>)}</select></label></div>
        <button type="button" className="btn quiet" disabled={!changed} onClick={() => { setSc(BASE); setOneOff(""); }}>Clear changes</button>
      </form>
    </section>
    <section><h2>Week by week{changed ? ", with your changes" : ""}</h2>
      <div className="scroll"><table className="weeks"><thead><tr><th>Week ending</th>{now.weeks.map((w) => <th key={w.index} className="n">{fmtDay(w.end)}</th>)}</tr></thead><tbody>
        <tr><th>Opening cash</th>{now.weeks.map((w) => <td key={w.index} className="n">{gbp(w.opening)}</td>)}</tr>
        {lines.map(([k, l]) => now.weeks.some((w) => Math.abs(w[k]) >= 0.5) && <tr key={k}><td>{l}</td>{now.weeks.map((w) => <td key={w.index} className="n">{Math.abs(w[k]) < 0.5 ? "–" : gbp(w[k])}</td>)}</tr>)}
        <tr className="total"><th>Closing cash</th>{now.weeks.map((w) => <td key={w.index} className={"n" + (w.closing < 0 ? " neg" : "")}>{gbp(w.closing)}</td>)}</tr>
      </tbody></table></div></section>
    <section><h2>What this assumes</h2>
      <ul className="plain">
        <li>New sales of {gbp(inputs.monthlySales)} a month plus {pct(inputs.salesVat, 1)} VAT, the average for the last three full months. {pct(inputs.salesOnCredit)} is invoiced and paid after about {inputs.salesDays} days.</li>
        <li>Costs of {gbp(inputs.monthlyPurchases)} a month before VAT, plus {gbp(inputs.monthlyPayroll)} of payroll at each month end.</li>
        <li>Unpaid invoices arrive when that customer usually pays. {gbp(inputs.notCounted.doubtfulDebt)} of older or doubtful debt is not counted.</li>
        {inputs.notCounted.disputedBills > 0 && <li>{gbp(inputs.notCounted.disputedBills)} of disputed bills is left out.</li>}
        {inputs.financeAdvance > 0 && <li>A lender advances {pct(inputs.financeAdvance)} of each invoice when raised, so only the rest arrives when the customer pays.</li>}
        {inputs.taxes.map((t) => <li key={t.label + t.date}>{t.label} of about {gbp(t.amount)} on {fmtDate(t.date)}.</li>)}
        <li>{inputs.otherMonthly > 0 ? `${gbp(inputs.otherMonthly)} a month for loans, dividends and drawings.` : "Nothing for loan repayments, dividends or drawings, because none has been entered in settings."}</li>
      </ul></section>
  </>);
}
