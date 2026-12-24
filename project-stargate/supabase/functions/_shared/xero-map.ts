import { addMonths, monthEnd, monthOf } from "./dates.ts";
import { round2 } from "./format.ts";
import type { BalanceRow, BalanceSheet, BankTxn, DocHistory, OpenItem, PnlMonth, PnlSection, VatGroup } from "./types.ts";

/** Pure translations from Xero's JSON to ours, kept apart from the network code so they can be tested. */
type J = Record<string, any>;
export function xdate(v: unknown, str?: string): string {
  if (str) return str.slice(0, 10);
  const m = /\/Date\((-?\d+)/.exec(String(v ?? ""));
  return m ? new Date(+m[1]).toISOString().slice(0, 10) : String(v ?? "").slice(0, 10);
}
const base = (n: number, x: J) => round2(n / (x.CurrencyRate || 1));

export const openInvoice = (x: J): OpenItem => {
  const date = xdate(x.Date, x.DateString);
  return { id: x.InvoiceID, side: x.Type === "ACCREC" ? "AR" : "AP", kind: "invoice", number: x.InvoiceNumber ?? "", reference: x.Reference ?? "", contactId: x.Contact?.ContactID ?? "", contact: x.Contact?.Name ?? "Unknown", date, due: x.DueDate || x.DueDateString ? xdate(x.DueDate, x.DueDateString) : date, amount: base(x.AmountDue, x) };
};
export const openCredit = (x: J, kind: "creditNote" | "overpayment" | "prepayment"): OpenItem => {
  const date = xdate(x.Date, x.DateString);
  return { id: x.CreditNoteID ?? x.OverpaymentID ?? x.PrepaymentID, side: /^(ACCREC|RECEIVE)/.test(x.Type) ? "AR" : "AP", kind, number: x.CreditNoteNumber ?? "", reference: x.Reference ?? "", contactId: x.Contact?.ContactID ?? "", contact: x.Contact?.Name ?? "Unknown", date, due: date, amount: -base(x.RemainingCredit, x) };
};
export const docHistory = (x: J): DocHistory => {
  const o = openInvoice(x);
  return { id: o.id, side: o.side, contactId: o.contactId, contact: o.contact, number: o.number, reference: o.reference, date: o.date, due: o.due, paidOn: x.Status === "PAID" && x.FullyPaidOnDate ? xdate(x.FullyPaidOnDate) : null, net: base(x.SubTotal, x), tax: base(x.TotalTax, x) };
};
export function bankTxn(x: J, accounts: Map<string, string>): BankTxn {
  const lines: J[] = x.LineItems ?? [], main = [...lines].sort((a, b) => Math.abs(b.LineAmount) - Math.abs(a.LineAmount))[0];
  return { id: x.BankTransactionID, date: xdate(x.Date, x.DateString), contactId: x.Contact?.ContactID ?? "", contact: x.Contact?.Name ?? "", account: accounts.get(main?.AccountCode) ?? main?.AccountCode ?? "Uncoded", description: (main?.Description ?? x.Reference ?? "").slice(0, 120), amount: base(x.Total, x) * (/^SPEND/.test(x.Type) ? -1 : 1), reconciled: !!x.IsReconciled };
}

const num = (v: unknown) => Number(v || 0) || 0;
const MON = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
/** "30 Nov 26" or "30 Nov 2026" */
export function headerDate(h: string): string | null {
  const m = /(\d{1,2})\s+([A-Za-z]{3})[a-z]*\s+(\d{2,4})\s*$/.exec(h);
  const i = m ? MON.indexOf(m[2].toLowerCase()) : -1;
  return m && i >= 0 ? `${m[3].length === 2 ? "20" + m[3] : m[3]}-${String(i + 1).padStart(2, "0")}-${m[1].padStart(2, "0")}` : null;
}
function section(title: string): PnlSection | null {
  if (/cost of sales|direct costs|cost of goods/i.test(title)) return "costOfSales";
  if (/other income/i.test(title)) return "otherIncome";
  if (/income|revenue|turnover|sales/i.test(title)) return "income";
  if (/expense|overhead|administrative|operating|depreciation|tax/i.test(title)) return "overheads";
  return null;
}
/** One month per column. Columns whose heading is not a month end are returned in `odd` so the caller can fetch them singly. */
export function pnlReport(report: J, warnings: string[] = []): { months: PnlMonth[]; odd: string[] } {
  const rows: J[] = report.Reports[0].Rows, heads: string[] = rows.find((r) => r.RowType === "Header")!.Cells.slice(1).map((c: J) => c.Value);
  const months = heads.map((h) => ({ date: headerDate(h), rows: [] as PnlMonth["rows"] }));
  for (const sec of rows.filter((r) => r.RowType === "Section")) for (const row of (sec.Rows ?? []) as J[]) {
    if (row.RowType !== "Row" || !row.Cells?.[0]?.Attributes?.length) continue; // totals such as Gross Profit carry no account
    const s = section(sec.Title ?? "");
    if (!s) { const w = `Profit and loss section "${sec.Title}" was not recognised and is left out.`; if (!warnings.includes(w)) warnings.push(w); continue; }
    months.forEach((m, i) => { const amount = num(row.Cells[i + 1]?.Value); if (amount) m.rows.push({ account: row.Cells[0].Value, section: s, amount }); });
  }
  const good = months.filter((m) => m.date);
  return { months: good.filter((m) => m.date === monthEnd(m.date!)).map((m) => ({ month: monthOf(m.date!), rows: m.rows })), odd: good.filter((m) => m.date !== monthEnd(m.date!)).map((m) => monthOf(m.date!)) };
}
export function balanceReport(report: J, date: string, bankIds: Set<string>): { sheet: BalanceSheet; banks: { name: string; balance: number }[] } {
  const rows: BalanceRow[] = [], banks: { name: string; balance: number }[] = [];
  for (const sec of (report.Reports[0].Rows as J[]).filter((r) => r.RowType === "Section" && r.Rows?.length)) {
    const t: string = sec.Title ?? "";
    const group: BalanceRow["group"] = /^bank|cash/i.test(t) ? "bank" : /current liab|creditors.*within/i.test(t) && !/non-?current/i.test(t) ? "currentLiability" : /liabilit|creditors/i.test(t) ? "longLiability" : /equity|capital|reserves/i.test(t) ? "equity" : /fixed|non-?current|tangible/i.test(t) ? "fixedAsset" : "currentAsset";
    for (const row of sec.Rows as J[]) {
      if (row.RowType !== "Row") continue;
      const account = row.Cells[0].Value, amount = num(row.Cells[1]?.Value), id = row.Cells[0].Attributes?.find((a: J) => a.Id === "account")?.Value;
      if (/^(net assets|total )/i.test(account)) continue;
      rows.push({ group, account, amount });
      // An overdrawn account is listed under liabilities, so its sign flips.
      if (id && bankIds.has(id)) banks.push({ name: account, balance: /iability/i.test(group) ? -amount : amount });
      else if (group === "bank") banks.push({ name: account, balance: amount });
    }
  }
  return { sheet: { date, rows: rows.filter((r) => r.amount) }, banks };
}
export const vatGroupOf = (p: string | undefined, registered: boolean): VatGroup => !registered ? "none" : p === "QUARTERLY1" ? "jan" : p === "QUARTERLY2" ? "feb" : p && /^(MONTHLY|1MONTHLY|ONEMONTHS)$/.test(p) ? "monthly" : "mar";

/** Xero reuses the final day of the last column for earlier ones, so a multi-month request must end in a 31 day month. */
export function pnlRequests(asOf: string): { anchors: string[]; singles: string[] } {
  let a = addMonths(monthOf(asOf), -1);
  const singles = [monthOf(asOf)];
  while (!monthEnd(a).endsWith("31")) { singles.push(a); a = addMonths(a, -1); }
  return { anchors: [a, addMonths(a, -12)], singles };
}
export const xeroDateFilter = (field: string, d: string) => `${field}>=DateTime(${+d.slice(0, 4)},${+d.slice(5, 7)},${+d.slice(8, 10)})`;
