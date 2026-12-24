import "server-only";
import { addDays, addMonths, addMonthsToDate, monthEnd, monthOf, todayInLondon } from "../dates";
import { all, audit, one, run, saveSnapshot, type ClientRow } from "../db";
import type { PnlMonth, Snapshot } from "../types";
import { Refused, xeroApi } from "./client";
import { balanceReport, bankTxn, docHistory, openCredit, openInvoice, pnlReport, pnlRequests, vatGroupOf, xeroDateFilter } from "./map";

type J = Record<string, any>;
async function fetchSnapshot(connectionId: number, tenantId: string): Promise<Snapshot> {
  const { get, pages } = xeroApi(connectionId, tenantId), asOf = todayInLondon(), warnings: string[] = [];
  const org = (await get<J>("Organisation")).Organisations[0];
  const accounts: J[] = (await get<J>("Accounts")).Accounts;
  const names = new Map<string, string>(accounts.filter((a) => a.Code).map((a) => [a.Code, a.Name]));
  const bankIds = new Set<string>(accounts.filter((a) => a.Type === "BANK").map((a) => a.AccountID));

  const open = await pages<J>("Invoices", "Invoices", { Statuses: "AUTHORISED", order: "Date ASC" });
  const year = await pages<J>("Invoices", "Invoices", { Statuses: "AUTHORISED,PAID", where: xeroDateFilter("Date", addMonthsToDate(asOf, -12)), order: "Date ASC" });
  const live = (x: J) => x.Status === "AUTHORISED" && x.RemainingCredit > 0;
  const where = 'Status=="AUTHORISED"';
  const optional = (p: string) => pages<J>(p, p, { where }).catch((e) => {
    if (!(e instanceof Refused)) throw e;
    warnings.push(`Xero did not allow access to ${p.toLowerCase()}, so customer and supplier balances may be overstated.`);
    return [] as J[];
  });
  const credits = await pages<J>("CreditNotes", "CreditNotes", { where }), over = await optional("Overpayments"), pre = await optional("Prepayments");
  const bank = await pages<J>("BankTransactions", "BankTransactions", { where: `${where} AND ${xeroDateFilter("Date", addMonthsToDate(asOf, -6))}`, order: "Date ASC" });

  const pnl = new Map<string, PnlMonth>();
  const { anchors, singles } = pnlRequests(asOf);
  const load = async (from: string, to: string, extra: Record<string, string> = {}) => {
    const r = pnlReport(await get<J>("Reports/ProfitAndLoss", { fromDate: from, toDate: to, ...extra }), warnings);
    return r;
  };
  for (const a of anchors) {
    const r = await load(`${a}-01`, monthEnd(a), { periods: "11", timeframe: "MONTH" });
    r.months.forEach((m) => pnl.set(m.month, m));
    singles.push(...r.odd);
  }
  for (const m of new Set(singles)) {
    const end = m === monthOf(asOf) ? asOf : monthEnd(m);
    const rep = await get<J>("Reports/ProfitAndLoss", { fromDate: `${m}-01`, toDate: end });
    // A single period needs no heading check: we know which month we asked for.
    const head = rep.Reports[0].Rows.find((r: J) => r.RowType === "Header");
    head.Cells = [head.Cells[0], { Value: monthLabel(m) }];
    pnlReport(rep, warnings).months.forEach((x) => pnl.set(m, { ...x, month: m }));
  }

  const lastEnd = monthEnd(addMonths(monthOf(asOf), -1));
  const now = balanceReport(await get<J>("Reports/BalanceSheet", { date: asOf }), asOf, bankIds);
  const then = balanceReport(await get<J>("Reports/BalanceSheet", { date: lastEnd }), lastEnd, bankIds);
  if (!now.banks.length) warnings.push("No bank accounts were found on the balance sheet, so cash shows as nil.");
  if (open.some((x) => x.CurrencyCode && x.CurrencyCode !== org.BaseCurrency)) warnings.push("Foreign currency invoices are converted at the rate on each invoice, not today's rate.");

  return {
    asOf, syncedAt: new Date().toISOString(), currency: org.BaseCurrency, yearEndMonth: org.FinancialYearEndMonth ?? 3, yearEndDay: org.FinancialYearEndDay ?? 31,
    suggestedVat: vatGroupOf(org.SalesTaxPeriod, !!org.TaxNumber), bankAccounts: now.banks,
    openItems: [...open.filter((x) => x.AmountDue > 0).map(openInvoice), ...credits.filter(live).map((x) => openCredit(x, "creditNote")), ...over.filter(live).map((x) => openCredit(x, "overpayment")), ...pre.filter(live).map((x) => openCredit(x, "prepayment"))],
    history: year.map(docHistory), pnl: [...pnl.values()].sort((a, b) => a.month.localeCompare(b.month)), balanceSheet: now.sheet, monthEndBalanceSheet: then.sheet,
    bankTxns: bank.map((x) => bankTxn(x, names)).filter((t) => t.date >= addDays(asOf, -184)), warnings,
  };
}
const monthLabel = (m: string) => { const e = monthEnd(m); return `${+e.slice(8)} ${["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][+m.slice(5, 7) - 1]} ${m.slice(0, 4)}`; };

const running = new Map<number, Promise<void>>();
/** Replaces the client's figures only once a whole sync succeeds, so a failure leaves the last good set in place. */
export function syncClient(id: number, userId: number | null = null): Promise<void> {
  const busy = running.get(id);
  if (busy) return busy;
  const job = (async () => {
    const c = one<ClientRow>("SELECT * FROM clients WHERE id = ?", id);
    if (!c?.tenant_id || !c.connection_id) return;
    try {
      saveSnapshot(id, await fetchSnapshot(c.connection_id, c.tenant_id));
      run("UPDATE clients SET sync_error = NULL WHERE id = ?", id);
      audit("Synced from Xero", userId, id);
    } catch (e) {
      run("UPDATE clients SET sync_error = ? WHERE id = ?", e instanceof Error ? e.message : "Sync failed", id);
      console.error("sync failed for client", id, e);
    }
  })().finally(() => running.delete(id));
  running.set(id, job);
  return job;
}
export async function syncAll() { for (const c of all<{ id: number }>("SELECT id FROM clients WHERE tenant_id IS NOT NULL")) await syncClient(c.id); }
