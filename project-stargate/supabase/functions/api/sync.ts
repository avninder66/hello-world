import { addDays, addMonths, addMonthsToDate, monthEnd, monthOf, todayInLondon } from "../_shared/dates.ts";
import { demoClients } from "../_shared/demo.ts";
import { audit, saveSnapshot, sql } from "./db.ts";
import type { PnlMonth, Snapshot } from "../_shared/types.ts";
import { Refused, xeroApi } from "./xero.ts";
import { balanceReport, bankTxn, docHistory, openCredit, openInvoice, pnlReport, pnlRequests, vatGroupOf, xeroDateFilter } from "../_shared/xero-map.ts";

// deno-lint-ignore no-explicit-any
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

/** Marks a sync as started, or returns false if one is already running. */
async function claim(id: number) {
  return (await sql`update stargate.clients set sync_started = now(), last_attempt = now() where id = ${id} and (sync_started is null or sync_started < now() - interval '7 minutes') returning id`).length > 0;
}
/** Replaces the client's figures only once a whole sync succeeds, so a failure leaves the last good set in place. */
async function work(id: number, personId: number | null) {
  let error: string | null = null;
  try {
    const [c] = await sql`select name, tenant_id, connection_id from stargate.clients where id = ${id}`;
    if (!c) return;
    if (c.tenant_id) {
      if (!c.connection_id) throw new Error("This client has no Xero connection.");
      await saveSnapshot(id, await fetchSnapshot(c.connection_id, c.tenant_id));
      await audit("Synced from Xero", personId, id);
    } else {
      const d = demoClients(todayInLondon()).find((x) => x.name === c.name);
      if (d) await saveSnapshot(id, d.snapshot);
    }
  } catch (e) {
    error = e instanceof Error ? e.message : "Sync failed";
    console.error("sync failed for client", id, e);
  }
  await sql`update stargate.clients set sync_started = null, sync_error = ${error} where id = ${id}`;
}
/** Starts a sync and returns at once. The platform keeps the worker alive until it ends. */
export async function startSync(id: number, personId: number | null = null) {
  if (!(await claim(id))) return;
  const job = work(id, personId).catch((e) => console.error("sync did not finish", id, e));
  // deno-lint-ignore no-explicit-any
  const rt = (globalThis as any).EdgeRuntime;
  if (rt) rt.waitUntil(job); else await job;
}
