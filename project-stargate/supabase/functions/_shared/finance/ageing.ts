import { addMonthsToDate } from "../dates.ts";
import { round2, sum } from "../format.ts";
import type { OpenItem, Side } from "../types.ts";

export const BUCKETS = ["Not due", "Under 1 month", "1 month", "2 months", "3 months", "Older"] as const;

/** Xero's convention: count whole calendar months since the due date. Due today is not overdue. */
export function bucketOf(due: string, asOf: string): number {
  if (due >= asOf) return 0;
  for (let m = 1; m <= 4; m++) if (addMonthsToDate(due, m) > asOf) return m;
  return 5;
}

export interface ContactAgeing { contactId: string; contact: string; total: number; overdue: number; buckets: number[]; invoices: number; unallocated: number; oldestDue: string | null }
export interface Ageing { side: Side; total: number; invoices: number; unallocated: number; overdue: number; buckets: number[]; contacts: ContactAgeing[] }

export function ageing(items: OpenItem[], side: Side, asOf: string): Ageing {
  const mine = items.filter((i) => i.side === side);
  const by = new Map<string, ContactAgeing>();
  const buckets = [0, 0, 0, 0, 0, 0];
  for (const i of mine) {
    const c = by.get(i.contactId) ?? { contactId: i.contactId, contact: i.contact, total: 0, overdue: 0, buckets: [0, 0, 0, 0, 0, 0], invoices: 0, unallocated: 0, oldestDue: null };
    const b = bucketOf(i.due, asOf);
    c.buckets[b] = round2(c.buckets[b] + i.amount);
    buckets[b] = round2(buckets[b] + i.amount);
    c.total = round2(c.total + i.amount);
    if (b > 0) c.overdue = round2(c.overdue + i.amount);
    if (i.kind === "invoice") {
      c.invoices++;
      if (!c.oldestDue || i.due < c.oldestDue) c.oldestDue = i.due;
    } else c.unallocated = round2(c.unallocated + i.amount);
    by.set(i.contactId, c);
  }
  const contacts = [...by.values()].sort((a, b) => b.total - a.total);
  return {
    side, buckets, contacts,
    total: sum(contacts, (c) => c.total),
    invoices: contacts.reduce((a, c) => a + c.invoices, 0),
    unallocated: sum(contacts, (c) => c.unallocated),
    overdue: sum(contacts, (c) => c.overdue),
  };
}

/** Uses each contact's credits against their oldest invoices, leaving what is really still to pay. */
export function netOfCredits(items: OpenItem[], side: Side): OpenItem[] {
  const out: OpenItem[] = [];
  const groups = Map.groupBy(items.filter((i) => i.side === side), (i) => i.contactId);
  for (const g of groups.values()) {
    let credit = -g.filter((i) => i.amount < 0).reduce((a, i) => a + i.amount, 0);
    for (const i of g.filter((x) => x.amount > 0).sort((a, b) => a.due.localeCompare(b.due))) {
      const used = Math.min(credit, i.amount);
      credit = round2(credit - used);
      const left = round2(i.amount - used);
      if (left > 0.005) out.push({ ...i, amount: left });
    }
  }
  return out;
}
