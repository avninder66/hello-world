import assert from "node:assert/strict";
import { test } from "node:test";
import { demoClients } from "../supabase/functions/_shared/demo.ts";
import { ageing, bucketOf, netOfCredits } from "../supabase/functions/_shared/finance/ageing.ts";
import { alerts } from "../supabase/functions/_shared/finance/alerts.ts";
import { ctPaymentDue, lastYearEnd, vatDue, vatPeriodEnds } from "../supabase/functions/_shared/finance/deadlines.ts";
import { BASE, forecastInputs, runForecast, type ForecastInputs } from "../supabase/functions/_shared/finance/forecast.ts";
import { balanceTotals, totals, yearStart } from "../supabase/functions/_shared/finance/metrics.ts";
import { packData, plainCommentary } from "../supabase/functions/_shared/pack.ts";
import type { OpenItem } from "../supabase/functions/_shared/types.ts";

const AS_OF = "2026-12-24";
const item = (o: Partial<OpenItem>): OpenItem => ({ id: "x", side: "AR", kind: "invoice", number: "", reference: "", contactId: "a", contact: "A", date: "2026-11-01", due: "2026-12-01", amount: 100, ...o });
const near = (a: number, b: number, tol = 0.05) => assert.ok(Math.abs(a - b) <= tol, `${a} is not close to ${b}`);

test("ages by whole calendar months, as Xero does", () => {
  for (const [due, b] of [["2026-12-24", 0], ["2027-01-10", 0], ["2026-12-23", 1], ["2026-11-25", 1], ["2026-11-24", 2], ["2026-10-25", 2], ["2026-10-24", 3], ["2026-09-25", 3], ["2026-09-24", 4], ["2026-08-25", 4], ["2026-08-24", 5], ["2020-01-01", 5]] as const) assert.equal(bucketOf(due, AS_OF), b, due);
});
test("unallocated credits lower the balance and clear the oldest invoice first", () => {
  const items = [item({ id: "1", due: "2026-10-01", amount: 100 }), item({ id: "2", due: "2027-01-01", amount: 200 }), item({ id: "3", kind: "overpayment", amount: -150 })];
  const a = ageing(items, "AR", AS_OF);
  assert.equal(a.total, 150); assert.equal(a.unallocated, -150); assert.equal(a.invoices, 2);
  assert.deepEqual(netOfCredits(items, "AR").map((i) => [i.id, i.amount]), [["2", 150]]);
});
test("a credit never crosses to another contact", () => {
  assert.equal(netOfCredits([item({ amount: 100 }), item({ contactId: "b", kind: "creditNote", amount: -500 })], "AR")[0].amount, 100);
});
test("UK tax dates", () => {
  assert.equal(vatDue("2026-12-31"), "2027-02-07"); assert.equal(vatDue("2026-11-30"), "2027-01-07");
  assert.deepEqual(vatPeriodEnds("mar", AS_OF, 3, 3), ["2026-09-30", "2026-12-31", "2027-03-31"]);
  assert.deepEqual(vatPeriodEnds("jan", AS_OF, 3, 3), ["2026-10-31", "2027-01-31"]);
  assert.deepEqual(vatPeriodEnds("none", AS_OF), []);
  assert.equal(ctPaymentDue("2026-03-31"), "2027-01-01"); assert.equal(ctPaymentDue("2026-06-30"), "2027-04-01"); assert.equal(ctPaymentDue("2027-02-28"), "2027-12-01");
  assert.equal(lastYearEnd({ yearEndMonth: 6, yearEndDay: 30 }, AS_OF), "2026-06-30"); assert.equal(lastYearEnd({ yearEndMonth: 12, yearEndDay: 31 }, AS_OF), "2025-12-31");
});

const blank: ForecastInputs = { asOf: AS_OF, currency: "GBP", openingCash: 1000, minCash: 0, receipts: [], payables: [], taxes: [], monthlySales: 0, salesVat: 0, salesDays: 0, salesOnCredit: 1, monthlyPurchases: 0, purchaseVat: 0, purchaseDays: 0, purchasesOnCredit: 1, monthlyPayroll: 0, otherMonthly: 0, financeAdvance: 0, notCounted: { doubtfulDebt: 0, disputedBills: 0 }, basis: "" };
test("forecast puts each item in the right week and rolls forward", () => {
  const f = runForecast({ ...blank, receipts: [{ contactId: "a", contact: "A", date: "2027-01-01", amount: 500, expected: 400 }], payables: [{ contact: "S", date: "2026-12-31", amount: 300 }], taxes: [{ label: "VAT", date: "2027-02-07", amount: 2000 }] });
  assert.equal(f.weeks[0].closing, 700); assert.equal(f.weeks[1].closing, 1100);
  assert.equal(f.firstBelowZero?.index, 7); assert.equal(f.closing, -900);
  f.weeks.slice(1).forEach((w, i) => assert.equal(w.opening, f.weeks[i].closing));
});
test("scenarios: late payers, a lost customer, a one-off and invoice finance", () => {
  const base = { ...blank, receipts: [{ contactId: "a", contact: "A", date: "2026-12-28", amount: 400, expected: 400 }] };
  assert.equal(runForecast(base).weeks[0].closing, 1400);
  assert.equal(runForecast(base, { ...BASE, delayDays: 7 }).weeks[0].closing, 1000);
  assert.equal(runForecast(base, { ...BASE, lostContactId: "a" }).closing, 1000);
  assert.equal(runForecast(base, { ...BASE, oneOff: -250, oneOffWeek: 3 }).weeks[2].closing, 1150);
  assert.equal(runForecast({ ...base, financeAdvance: 0.8 }).closing, 1080);
});
test("a steady business collects a full quarter of sales when paid on the day", () => {
  near(runForecast({ ...blank, monthlySales: 3650, salesVat: 0.2 }).closing, 1000 + ((3650 * 12) / 365) * 1.2 * 91, 0.1);
});

test("demo books balance and hang together", () => {
  for (const c of demoClients(AS_OF)) {
    const s = c.snapshot, b = balanceTotals(s.balanceSheet), eq = s.balanceSheet.rows.filter((r) => r.group === "equity").reduce((a, r) => a + r.amount, 0);
    near(b.netAssets, eq); near(b.cash, s.bankAccounts.reduce((a, x) => a + x.balance, 0));
    const t = totals(s.pnl); near(t.netProfit, t.income - t.costOfSales + t.otherIncome - t.overheads);
    assert.equal(s.pnl.length, 24);
    assert.ok(forecastInputs(s, c.settings).monthlySales > 10000);
    assert.match(plainCommentary(packData(s, c.settings, "2026-11")).headline, /November 2026/);
  }
});
test("each planted bookkeeping problem is found, and hidden from clients", () => {
  const [a, b, c, d] = demoClients(AS_OF).map((x) => alerts(x.snapshot, x.settings));
  const keys = (x: typeof a) => x.map((y) => y.key);
  for (const k of ["finance", "duplicate", "ap-disputed", "control-receivable", "miscoded"]) assert.ok(keys(a).includes(k), k);
  for (const k of ["suspense", "miscoded"]) assert.ok(keys(b).includes(k), k);
  for (const k of ["ar-unallocated", "ar-old"]) assert.ok(keys(c).includes(k), k);
  for (const k of ["suspense", "miscoded", "duplicate", "finance", "control-receivable"]) assert.ok(!keys(d).includes(k), k);
  for (const x of [...a, ...b, ...c, ...d]) if (x.area === "Bookkeeping") assert.ok(x.practiceOnly, x.key);
});
test("financial year start", () => {
  const s = demoClients(AS_OF)[0].snapshot;
  assert.equal(yearStart(s, "2026-11"), "2026-07"); assert.equal(yearStart(s, "2026-06"), "2025-07");
});
test("works on any day of the year", () => {
  for (let m = 1; m <= 12; m++) for (const d of ["01", "28"]) for (const c of demoClients(`2027-${String(m).padStart(2, "0")}-${d}`)) { alerts(c.snapshot, c.settings); assert.ok(Number.isFinite(runForecast(forecastInputs(c.snapshot, c.settings)).closing)); }
});
