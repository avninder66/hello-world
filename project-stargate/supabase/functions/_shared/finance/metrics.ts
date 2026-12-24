import { addMonths, daysBetween, monthOf } from "../dates.ts";
import { round2, sum } from "../format.ts";
import type { BalanceSheet, PnlMonth, PnlSection, Snapshot } from "../types.ts";

export interface PnlTotals { income: number; costOfSales: number; grossProfit: number; otherIncome: number; overheads: number; netProfit: number; margin: number | null }

export function totals(months: PnlMonth[]): PnlTotals {
  const rows = months.flatMap((m) => m.rows);
  const s = (x: PnlSection) => sum(rows.filter((r) => r.section === x), (r) => r.amount);
  const income = s("income"), costOfSales = s("costOfSales"), otherIncome = s("otherIncome"), overheads = s("overheads");
  const grossProfit = round2(income - costOfSales);
  return { income, costOfSales, grossProfit, otherIncome, overheads, netProfit: round2(grossProfit + otherIncome - overheads), margin: income > 0 ? grossProfit / income : null };
}
export const monthsBetween = (s: Pick<Snapshot, "pnl">, from: string, to: string) => s.pnl.filter((m) => m.month >= from && m.month <= to);
export const lastCompleteMonth = (asOf: string) => addMonths(monthOf(asOf), -1);

/** First month of the financial year containing the given month. */
export function yearStart(s: Pick<Snapshot, "yearEndMonth">, month: string) {
  const start = (s.yearEndMonth % 12) + 1;
  const y = +month.slice(0, 4), m = +month.slice(5, 7);
  return `${m >= start ? y : y - 1}-${String(start).padStart(2, "0")}`;
}
export function byAccount(months: PnlMonth[], section?: PnlSection) {
  const map = new Map<string, { account: string; section: PnlSection; amount: number }>();
  for (const r of months.flatMap((m) => m.rows)) {
    if (section && r.section !== section) continue;
    const k = r.section + r.account;
    const e = map.get(k) ?? { account: r.account, section: r.section, amount: 0 };
    e.amount = round2(e.amount + r.amount);
    map.set(k, e);
  }
  return [...map.values()].filter((e) => Math.abs(e.amount) >= 0.005).sort((a, b) => b.amount - a.amount);
}
export const cashTotal = (s: Pick<Snapshot, "bankAccounts">) => sum(s.bankAccounts, (b) => b.balance);

export function balanceTotals(b: BalanceSheet) {
  const g = (x: string) => sum(b.rows.filter((r) => r.group === x), (r) => r.amount);
  const currentAssets = round2(g("bank") + g("currentAsset"));
  const currentLiabilities = g("currentLiability"), fixedAssets = g("fixedAsset"), longLiabilities = g("longLiability");
  return { cash: g("bank"), currentAssets, fixedAssets, currentLiabilities, longLiabilities, netAssets: round2(currentAssets + fixedAssets - currentLiabilities - longLiabilities), workingCapital: round2(currentAssets - currentLiabilities) };
}

const median = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[Math.floor(s.length / 2)] : 0; };
export { median };

/** Typical days from due date to payment, for one contact (needs 3 paid invoices) or for everyone. */
export function daysLate(s: Snapshot, side: "AR" | "AP") {
  const paid = s.history.filter((h) => h.side === side && h.paidOn);
  const overall = paid.length ? median(paid.map((h) => daysBetween(h.due, h.paidOn!))) : 7;
  const contact = new Map<string, number>();
  for (const [id, g] of Map.groupBy(paid, (h) => h.contactId)) if (g.length >= 3) contact.set(id, median(g.map((h) => daysBetween(h.due, h.paidOn!))));
  return { overall, for: (id: string) => contact.get(id) ?? overall };
}
/** Typical days from invoice date to payment. */
export function paymentDays(s: Snapshot, side: "AR" | "AP") {
  const paid = s.history.filter((h) => h.side === side && h.paidOn);
  return paid.length ? median(paid.map((h) => Math.max(0, daysBetween(h.date, h.paidOn!)))) : 30;
}
