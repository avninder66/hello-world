import { addDays, addMonths, daysBetween, fmtDate, fmtMonth, monthOf } from "../dates.ts";
import { money, pct, plural, sum } from "../format.ts";
import type { ClientSettings, Snapshot } from "../types.ts";
import { ageing } from "./ageing.ts";
import { deadlines } from "./deadlines.ts";
import { DISPUTED, forecastInputs, runForecast } from "./forecast.ts";
import { byAccount, cashTotal, lastCompleteMonth, median, monthsBetween, totals } from "./metrics.ts";

export interface Alert {
  key: string; severity: "act" | "watch"; area: "Cash" | "Customers" | "Suppliers" | "Tax" | "Bookkeeping" | "Performance";
  title: string; detail: string; items: string[];
  /** Bookkeeping checks are for the practice only; clients never see them. */
  practiceOnly: boolean;
  /** What the business owner should do about it, for the board pack. */
  action?: string;
}

export function alerts(s: Snapshot, set: ClientSettings): Alert[] {
  const out: Alert[] = [];
  const gbp = (n: number) => money(n, s.currency);
  const add = (a: Omit<Alert, "items" | "practiceOnly"> & Partial<Alert>) => out.push({ items: [], practiceOnly: false, ...a });

  const inputs = forecastInputs(s, set), fc = runForecast(inputs);
  if (cashTotal(s) < 0) add({ key: "cash-negative", severity: "act", area: "Cash", title: "Bank is overdrawn", detail: `Bank balances total ${gbp(cashTotal(s))}.` });
  if (fc.firstBelowZero) add({ key: "cash-zero", action: `Agree how to cover the forecast cash gap of ${gbp(Math.abs(fc.lowest.amount))} before the week ending ${fmtDate(fc.firstBelowZero.end)}.`, severity: "act", area: "Cash", title: `Cash forecast to run out in the week ending ${fmtDate(fc.firstBelowZero.end)}`, detail: `The lowest point in the next 13 weeks is ${gbp(fc.lowest.amount)}, in the week ending ${fmtDate(fc.lowest.date)}.` });
  else if (fc.firstBelowMin) add({ key: "cash-min", action: `Hold back non-essential spending until cash is safely above ${gbp(set.minCash)}.`, severity: "watch", area: "Cash", title: `Cash forecast to drop below ${gbp(set.minCash)}`, detail: `It reaches ${gbp(fc.lowest.amount)} in the week ending ${fmtDate(fc.lowest.date)}.` });

  const ar = ageing(s.openItems, "AR", s.asOf), ap = ageing(s.openItems, "AP", s.asOf);
  const name = (c: { contact: string; overdue: number }) => `${c.contact}: ${gbp(c.overdue)}`;
  const late = ar.contacts.filter((c) => c.overdue > 0).sort((a, b) => b.overdue - a.overdue);
  if (ar.total > 0 && ar.overdue / ar.total > 0.25) add({ key: "ar-overdue", action: `Chase overdue invoices, starting with ${late.slice(0, 2).map((c) => `${c.contact} (${gbp(c.overdue)})`).join(" and ")}.`, severity: ar.overdue / ar.total > 0.5 ? "act" : "watch", area: "Customers", title: `${gbp(ar.overdue)} is overdue from customers`, detail: `That is ${pct(ar.overdue / ar.total)} of everything owed. Largest first:`, items: late.slice(0, 5).map(name) });
  const top = ar.contacts[0];
  if (top && ar.contacts.length > 2 && top.total / ar.total > 0.3) add({ key: "ar-concentration", severity: "watch", area: "Customers", title: `${top.contact} owes ${pct(top.total / ar.total)} of the total`, detail: `${gbp(top.total)} across ${plural(top.invoices, "invoice")}. A late payment here would hit cash hard.` });
  const old = s.openItems.filter((i) => i.side === "AR" && i.kind === "invoice" && i.due < addMonths(s.asOf.slice(0, 7), -4) + s.asOf.slice(7));
  if (sum(old, (i) => i.amount) > Math.max(500, ar.total * 0.05)) add({ key: "ar-old", severity: "watch", area: "Customers", practiceOnly: true, title: `${gbp(sum(old, (i) => i.amount))} of invoices are over 4 months late`, detail: `${plural(old.length, "invoice")}. Consider a bad debt provision, and VAT bad debt relief where the invoice is more than 6 months past due.` });
  if (ar.unallocated < -100) add({ key: "ar-unallocated", severity: "watch", area: "Bookkeeping", practiceOnly: true, title: `${gbp(-ar.unallocated)} of customer receipts and credits are unallocated`, detail: "Match them to invoices so the overdue list is right and customers are not chased for money they have paid.", items: ar.contacts.filter((c) => c.unallocated < 0).sort((a, b) => a.unallocated - b.unallocated).slice(0, 5).map((c) => `${c.contact}: ${gbp(-c.unallocated)}`) });

  const control = (re: RegExp, group: string) => { const r = s.balanceSheet.rows.filter((x) => x.group === group && re.test(x.account)); return r.length ? sum(r, (x) => x.amount) : null; };
  for (const [side, bal, listed] of [["receivable", control(/^(accounts receivable|trade debtors|debtors( control account)?)$/i, "currentAsset"), ar.total], ["payable", control(/^(accounts payable|trade creditors|creditors( control account)?)$/i, "currentLiability"), ap.total]] as const)
    if (bal !== null && Math.abs(bal - listed) > 1) add({ key: `control-${side}`, severity: "watch", area: "Bookkeeping", practiceOnly: true, title: `Accounts ${side} does not agree to the invoice list`, detail: `The balance sheet shows ${gbp(bal)} but open items add up to ${gbp(listed)}, a difference of ${gbp(Math.abs(bal - listed))}.` });

  if (ap.overdue > 0 && ap.overdue / ap.total > 0.4) add({ key: "ap-overdue", action: `Agree payment dates with suppliers for the ${gbp(ap.overdue)} that is overdue.`, severity: "watch", area: "Suppliers", title: `${gbp(ap.overdue)} is overdue to suppliers`, detail: "Largest first:", items: ap.contacts.filter((c) => c.overdue > 0).sort((a, b) => b.overdue - a.overdue).slice(0, 5).map(name) });
  const disputed = s.openItems.filter((i) => i.side === "AP" && i.amount > 0 && DISPUTED.test(i.reference + " " + i.number));
  if (disputed.length) add({ key: "ap-disputed", action: `Settle the ${gbp(sum(disputed, (i) => i.amount))} of disputed bills.`, severity: "watch", area: "Suppliers", title: `${plural(disputed.length, "disputed bill")} worth ${gbp(sum(disputed, (i) => i.amount))}`, detail: "Left out of the cash forecast until settled.", items: disputed.slice(0, 5).map((i) => `${i.contact}, ${i.reference || i.number}: ${gbp(i.amount)}`) });

  for (const d of deadlines(s, set.vatGroup, 45)) {
    const days = daysBetween(s.asOf, d.date), tax = inputs.taxes.find((t) => t.date === d.date && (d.kind === "vat" ? t.label === "VAT" : d.kind === "ct" && t.label === "Corporation tax"));
    const unsure = d.kind === "vat" && !set.vatConfirmed ? " The VAT quarter has not been confirmed in settings." : "";
    add({ action: d.kind === "filing" ? undefined : `Set aside ${tax ? gbp(tax.amount) : "money"} for the ${d.kind === "vat" ? "VAT" : "corporation tax"} payment due ${fmtDate(d.date)}.`, key: `due-${d.kind}-${d.label}-${d.date}`, severity: days <= 14 ? "act" : "watch", area: "Tax", title: `${d.label} due ${fmtDate(d.date)}`, detail: `For the period ending ${fmtDate(d.periodEnd)}.${tax ? ` Estimated at ${gbp(tax.amount)}.` : ""} Ignore if already filed or paid.${unsure}` });
  }

  const last = lastCompleteMonth(s.asOf);
  const now = totals(monthsBetween(s, last, last)), before = totals(monthsBetween(s, addMonths(last, -3), addMonths(last, -1)));
  if (now.margin !== null && before.margin !== null && before.margin - now.margin > 0.05) add({ key: `margin-${last}`, severity: "watch", area: "Performance", title: `Gross margin fell to ${pct(now.margin)} in ${fmtMonth(last)}`, detail: `It averaged ${pct(before.margin)} over the three months before.` });
  const prior = new Map(byAccount(monthsBetween(s, addMonths(last, -3), addMonths(last, -1)), "overheads").map((r) => [r.account, r.amount / 3]));
  const jumps = byAccount(monthsBetween(s, last, last), "overheads").filter((r) => r.amount - (prior.get(r.account) ?? 0) > Math.max(500, now.overheads * 0.04) && r.amount > (prior.get(r.account) ?? 0) * 1.5);
  if (jumps.length) add({ key: `jump-${last}`, severity: "watch", area: "Performance", title: `${plural(jumps.length, "overhead")} jumped in ${fmtMonth(last)}`, detail: "Compared with the average of the three months before.", items: jumps.map((r) => `${r.account}: ${gbp(r.amount)}, usually ${gbp(prior.get(r.account) ?? 0)}`) });

  const suspense = s.balanceSheet.rows.concat().filter((r) => /suspense|misposting/i.test(r.account) && Math.abs(r.amount) > 1);
  const suspensePnl = byAccount(s.pnl.filter((m) => m.month >= addMonths(last, -11))).filter((r) => /suspense|misposting/i.test(r.account));
  const sus = [...suspense, ...suspensePnl];
  if (sus.length) add({ key: "suspense", severity: "watch", area: "Bookkeeping", practiceOnly: true, title: "Suspense account needs clearing", detail: "Recode these balances.", items: sus.map((r) => `${r.account}: ${gbp(r.amount)}`) });

  const financed = byAccount(s.pnl.slice(-6)).find((r) => /invoice (finance|discount)|factoring/i.test(r.account));
  if (financed && !set.financeAdvancePct) add({ key: "finance", severity: "act", area: "Cash", practiceOnly: true, title: "Invoice finance charges found, but no advance rate is set", detail: "The forecast is treating customer receipts as free cash. Enter the lender's advance rate in settings." });

  // Usual coding per contact, from at least four transactions with 75% in one account.
  const odd: string[] = [], big: string[] = [];
  for (const g of Map.groupBy(s.bankTxns, (t) => t.contactId).values()) {
    if (g.length < 4 || !g[0].contactId) continue;
    const counts = [...Map.groupBy(g, (t) => t.account)].map(([a, x]) => [a, x.length] as const).sort((a, b) => b[1] - a[1]);
    const recent = g.filter((t) => t.date >= addDays(s.asOf, -90));
    if (counts[0][1] / g.length >= 0.75) for (const t of recent) if (t.account !== counts[0][0]) odd.push(`${fmtDate(t.date)}, ${t.contact}, ${gbp(Math.abs(t.amount))}: coded to ${t.account}, usually ${counts[0][0]}`);
    const mid = median(g.map((t) => Math.abs(t.amount)));
    for (const t of recent) if (Math.abs(t.amount) > mid * 3 && Math.abs(t.amount) - mid > 250) big.push(`${fmtDate(t.date)}, ${t.contact}: ${gbp(Math.abs(t.amount))}, usually about ${gbp(mid)}`);
  }
  if (odd.length) add({ key: "miscoded", severity: "watch", area: "Bookkeeping", practiceOnly: true, title: `${plural(odd.length, "transaction")} may be miscoded`, detail: "Coded differently from how this contact is normally treated.", items: odd.slice(0, 8) });
  if (big.length) add({ key: "unusual", severity: "watch", area: "Bookkeeping", practiceOnly: true, title: `${plural(big.length, "payment")} much larger than usual`, detail: "More than three times the usual amount for the contact.", items: big.slice(0, 8) });

  const dup: string[] = [];
  const cutoff = addDays(s.asOf, -120);
  const bills = s.history.filter((h) => h.side === "AP" && h.date >= cutoff && h.net > 0);
  for (const g of Map.groupBy(bills, (h) => `${h.contactId}|${(h.net + h.tax).toFixed(2)}`).values()) {
    g.sort((a, b) => a.date.localeCompare(b.date));
    for (let i = 1; i < g.length; i++) if (daysBetween(g[i - 1].date, g[i].date) <= 7) dup.push(`${g[i].contact}, ${gbp(g[i].net + g[i].tax)}: ${g[i - 1].number || "no number"} on ${fmtDate(g[i - 1].date)} and ${g[i].number || "no number"} on ${fmtDate(g[i].date)}`);
  }
  if (dup.length) add({ key: "duplicate", severity: "act", area: "Bookkeeping", practiceOnly: true, title: `${plural(dup.length, "possible duplicate bill")}`, detail: "Same supplier and amount within a week.", items: dup.slice(0, 8) });

  return out.sort((a, b) => (a.severity === b.severity ? 0 : a.severity === "act" ? -1 : 1));
}
