import { addDays, daysBetween, monthEnd, monthOf, addMonths } from "../dates.ts";
import { round2, sum } from "../format.ts";
import type { ClientSettings, Snapshot } from "../types.ts";
import { bucketOf, netOfCredits } from "./ageing.ts";
import { ctPaymentDue, lastYearEnd, vatDue, vatPeriodEnds } from "./deadlines.ts";
import { byAccount, cashTotal, daysLate, lastCompleteMonth, monthsBetween, paymentDays, totals } from "./metrics.ts";

export const WEEKS = 13;
const PAYROLL = /salar|wage|payroll|employer|remuneration|pension|\bn\.?i\.?c?\b/i;
const NON_CASH = /depreciat|amorti[sz]|bad debt|unreali[sz]ed|revaluation|corporation tax/i;
export const DISPUTED = /disput|query|on hold/i;

/** Compact, serialisable facts. The browser re-runs the forecast from these as the sliders move. */
export interface ForecastInputs {
  asOf: string; currency: string; openingCash: number; minCash: number;
  receipts: { contactId: string; contact: string; date: string; amount: number; expected: number }[];
  payables: { contact: string; date: string; amount: number }[];
  taxes: { label: string; date: string; amount: number }[];
  monthlySales: number; salesVat: number; salesDays: number; salesOnCredit: number;
  monthlyPurchases: number; purchaseVat: number; purchaseDays: number; purchasesOnCredit: number;
  monthlyPayroll: number; otherMonthly: number; financeAdvance: number;
  notCounted: { doubtfulDebt: number; disputedBills: number };
  basis: string;
}
export interface Scenario { salesPct: number; delayDays: number; costPct: number; lostContactId: string | null; oneOff: number; oneOffWeek: number }
export const BASE: Scenario = { salesPct: 0, delayDays: 0, costPct: 0, lostContactId: null, oneOff: 0, oneOffWeek: 4 };
export interface Week { index: number; start: string; end: string; opening: number; existingInvoices: number; newSales: number; bills: number; newCosts: number; payroll: number; tax: number; other: number; closing: number }
export interface Forecast { weeks: Week[]; lowest: { week: number; date: string; amount: number }; firstBelowZero: Week | null; firstBelowMin: Week | null; closing: number }

const vatRate = (s: Snapshot, side: "AR" | "AP") => {
  const h = s.history.filter((x) => x.side === side && x.net > 0);
  const net = h.reduce((a, x) => a + x.net, 0);
  return net > 0 ? Math.min(0.2, Math.max(0, h.reduce((a, x) => a + x.tax, 0) / net)) : 0;
};

export function forecastInputs(s: Snapshot, set: ClientSettings): ForecastInputs {
  const last = lastCompleteMonth(s.asOf), first = addMonths(last, -2);
  const recent = monthsBetween(s, first, last);
  const n = Math.max(1, recent.length);
  const t = totals(recent);
  const costs = [...byAccount(recent, "costOfSales"), ...byAccount(recent, "overheads")].filter((r) => !NON_CASH.test(r.account));
  const payroll = sum(costs.filter((r) => PAYROLL.test(r.account)), (r) => r.amount) / n;
  const purchases = Math.max(0, sum(costs.filter((r) => !PAYROLL.test(r.account)), (r) => r.amount) / n);
  const sales = Math.max(0, t.income / n);
  const share = (side: "AR" | "AP", monthly: number) => {
    const net = s.history.filter((h) => h.side === side && monthOf(h.date) >= first && monthOf(h.date) <= last).reduce((a, h) => a + h.net, 0);
    return monthly > 0 ? Math.min(1, Math.max(0, net / n / monthly)) : 1;
  };
  const registered = set.vatGroup !== "none";
  const salesVat = registered ? vatRate(s, "AR") : 0;
  const purchaseVat = registered ? vatRate(s, "AP") : vatRate(s, "AP");
  const late = daysLate(s, "AR"), lateAp = daysLate(s, "AP");

  let doubtful = 0;
  const receipts = netOfCredits(s.openItems, "AR").map((i) => {
    const expected = round2((i.amount * set.collection[bucketOf(i.due, s.asOf)]) / 100);
    doubtful += i.amount - expected;
    const usual = addDays(i.due, late.for(i.contactId));
    // Already past their usual habit: assume two weeks of chasing.
    const date = usual > s.asOf ? usual : addDays(s.asOf, 14);
    return { contactId: i.contactId, contact: i.contact, date, amount: i.amount, expected };
  }).filter((r) => r.expected > 0);

  const bills = netOfCredits(s.openItems, "AP");
  const disputed = bills.filter((i) => DISPUTED.test(i.reference + " " + i.number));
  const payables = bills.filter((i) => !disputed.includes(i)).map((i) => {
    const usual = addDays(i.due, Math.max(0, lateAp.for(i.contactId)));
    return { contact: i.contact, amount: i.amount, date: usual > s.asOf ? usual : addDays(s.asOf, 14) };
  });

  // Tax: use the liability in the books, topped up or trimmed to the period being paid.
  const taxes: ForecastInputs["taxes"] = [];
  const horizon = addDays(s.asOf, WEEKS * 7);
  const liability = (re: RegExp) => sum(s.balanceSheet.rows.filter((r) => r.group === "currentLiability" && re.test(r.account)), (r) => r.amount);
  if (registered) {
    const vatNow = liability(/\bvat\b/i);
    const perMonth = sales * salesVat - purchases * purchaseVat;
    const periodMonths = set.vatGroup === "monthly" ? 1 : 3;
    let firstDone = false;
    for (const pe of vatPeriodEnds(set.vatGroup, s.asOf)) {
      const due = vatDue(pe);
      if (due <= s.asOf || due > horizon) continue;
      const gap = daysBetween(s.asOf, pe) / 30.4;
      const amount = firstDone ? perMonth * periodMonths : vatNow + perMonth * gap;
      firstDone = true;
      if (amount > 0) taxes.push({ label: "VAT", date: due, amount: round2(amount) });
    }
  }
  const ct = liability(/corporation tax/i);
  for (const back of [0, 1]) {
    const due = ctPaymentDue(lastYearEnd(s, s.asOf, back));
    if (ct > 0 && due > s.asOf && due <= horizon) { taxes.push({ label: "Corporation tax", date: due, amount: ct }); break; }
  }

  return {
    asOf: s.asOf, currency: s.currency, openingCash: cashTotal(s), minCash: set.minCash, receipts, payables, taxes,
    monthlySales: round2(sales), salesVat, salesDays: paymentDays(s, "AR"), salesOnCredit: share("AR", sales),
    monthlyPurchases: round2(purchases), purchaseVat, purchaseDays: paymentDays(s, "AP"), purchasesOnCredit: share("AP", purchases),
    monthlyPayroll: round2(payroll), otherMonthly: set.otherMonthlyPayments, financeAdvance: set.financeAdvancePct / 100,
    notCounted: { doubtfulDebt: round2(doubtful), disputedBills: sum(disputed, (i) => i.amount) },
    basis: `${first} to ${last}`,
  };
}

export function runForecast(f: ForecastInputs, sc: Scenario = BASE): Forecast {
  const days = WEEKS * 7;
  type Line = "existingInvoices" | "newSales" | "bills" | "newCosts" | "payroll" | "tax" | "other";
  const flows = Array.from({ length: WEEKS }, () => ({ existingInvoices: 0, newSales: 0, bills: 0, newCosts: 0, payroll: 0, tax: 0, other: 0 }));
  const add = (day: number, line: Line, amount: number) => { if (day >= 1 && day <= days) flows[Math.floor((day - 1) / 7)][line] += amount; };
  const dayOf = (d: string) => Math.max(1, daysBetween(f.asOf, d));
  const keep = 1 - f.financeAdvance;

  for (const r of f.receipts) if (r.contactId !== sc.lostContactId) add(dayOf(r.date) + sc.delayDays, "existingInvoices", r.expected * keep);
  for (const b of f.payables) add(dayOf(b.date), "bills", -b.amount);
  for (const t of f.taxes) add(dayOf(t.date), "tax", -t.amount);

  const sale = ((f.monthlySales * 12) / 365) * (1 + f.salesVat) * (1 + sc.salesPct / 100);
  const cost = ((f.monthlyPurchases * 12) / 365) * (1 + f.purchaseVat) * (1 + sc.costPct / 100);
  for (let d = 1; d <= days; d++) {
    add(d, "newSales", sale * (1 - f.salesOnCredit));
    add(d, "newSales", sale * f.salesOnCredit * f.financeAdvance);
    add(d + f.salesDays + sc.delayDays, "newSales", sale * f.salesOnCredit * keep);
    add(d, "newCosts", -cost * (1 - f.purchasesOnCredit));
    add(d + f.purchaseDays, "newCosts", -cost * f.purchasesOnCredit);
  }
  for (let m = monthOf(f.asOf), i = 0; i < 5; i++, m = addMonths(m, 1)) {
    const d = daysBetween(f.asOf, monthEnd(m));
    if (d < 1) continue;
    add(d, "payroll", -f.monthlyPayroll * (1 + sc.costPct / 100));
    add(d, "other", -f.otherMonthly);
  }
  if (sc.oneOff) add((sc.oneOffWeek - 1) * 7 + 1, "other", sc.oneOff);

  let bal = f.openingCash;
  const weeks: Week[] = flows.map((x, i) => {
    const opening = round2(bal);
    bal += Object.values(x).reduce((a, b) => a + b, 0);
    const r = Object.fromEntries(Object.entries(x).map(([k, v]) => [k, round2(v)])) as typeof x;
    return { index: i + 1, start: addDays(f.asOf, i * 7 + 1), end: addDays(f.asOf, i * 7 + 7), opening, ...r, closing: round2(bal) };
  });
  const low = weeks.reduce((a, w) => (w.closing < a.closing ? w : a));
  return {
    weeks, lowest: { week: low.index, date: low.end, amount: low.closing }, closing: weeks[WEEKS - 1].closing,
    firstBelowZero: weeks.find((w) => w.closing < 0) ?? null, firstBelowMin: weeks.find((w) => w.closing < f.minCash) ?? null,
  };
}
