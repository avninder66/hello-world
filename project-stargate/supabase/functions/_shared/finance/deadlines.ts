import { addDays, addMonths, addMonthsToDate, daysInMonth, monthEnd, monthOf } from "../dates.ts";
import type { Snapshot, VatGroup } from "../types.ts";

export interface Deadline { date: string; label: string; detail: string; kind: "vat" | "ct" | "filing"; periodEnd: string }

/** VAT period ends either side of a date, oldest first. */
export function vatPeriodEnds(group: VatGroup, asOf: string, back = 4, ahead = 6): string[] {
  if (group === "none") return [];
  const offset = { mar: 0, jan: 1, feb: 2, monthly: 0 }[group];
  const out: string[] = [];
  for (let i = -back; i <= ahead; i++) {
    const m = addMonths(monthOf(asOf), i);
    if (group === "monthly" || +m.slice(5, 7) % 3 === offset) out.push(monthEnd(m));
  }
  return out;
}
/** Return and payment are due one calendar month and seven days after the period ends. */
export const vatDue = (periodEnd: string) => `${addMonths(monthOf(periodEnd), 2)}-07`;

export function lastYearEnd(s: Pick<Snapshot, "yearEndMonth" | "yearEndDay">, asOf: string, yearsBack = 0) {
  const mk = (y: number) => {
    const m = `${y}-${String(s.yearEndMonth).padStart(2, "0")}`;
    return `${m}-${String(Math.min(s.yearEndDay, daysInMonth(m))).padStart(2, "0")}`;
  };
  const y = +asOf.slice(0, 4);
  return mk((mk(y) < asOf ? y : y - 1) - yearsBack);
}
/** Nine months after the year end, matching month ends (28 Feb gives 30 Nov). */
const monthsAfterYearEnd = (ye: string, n: number) => ye === monthEnd(ye) ? monthEnd(addMonths(monthOf(ye), n)) : addMonthsToDate(ye, n);
export const ctPaymentDue = (ye: string) => addDays(monthsAfterYearEnd(ye, 9), 1);

/** UK private company deadlines in the window. Assumes a normal 12 month period and no extensions. */
export function deadlines(s: Snapshot, vat: VatGroup, days = 120): Deadline[] {
  const end = addDays(s.asOf, days);
  const out: Deadline[] = vatPeriodEnds(vat, s.asOf).map((p) => ({ date: vatDue(p), label: "VAT return and payment", detail: "", kind: "vat", periodEnd: p }));
  for (const back of [0, 1]) {
    const ye = lastYearEnd(s, s.asOf, back);
    out.push({ date: monthsAfterYearEnd(ye, 9), label: "Accounts due at Companies House", detail: "", kind: "filing", periodEnd: ye });
    out.push({ date: ctPaymentDue(ye), label: "Corporation tax payment", detail: "", kind: "ct", periodEnd: ye });
    out.push({ date: monthsAfterYearEnd(ye, 12), label: "Company tax return", detail: "", kind: "filing", periodEnd: ye });
  }
  return out.filter((d) => d.date >= s.asOf && d.date <= end).sort((a, b) => a.date.localeCompare(b.date));
}
