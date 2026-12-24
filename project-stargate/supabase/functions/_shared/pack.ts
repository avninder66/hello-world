import { addMonths, fmtMonth } from "./dates.ts";
import { money, pct } from "./format.ts";
import { ageing } from "./finance/ageing.ts";
import { alerts } from "./finance/alerts.ts";
import { forecastInputs, runForecast } from "./finance/forecast.ts";
import { balanceTotals, byAccount, monthsBetween, totals, yearStart } from "./finance/metrics.ts";
import type { BalanceSheet, ClientSettings, Snapshot } from "./types.ts";

/** Figures are frozen into the pack when it is drafted, so a published pack never changes under the reader. */
export function packData(s: Snapshot, set: ClientSettings, month: string) {
  const prev = addMonths(month, -1), lastYear = addMonths(month, -12), ys = yearStart(s, month);
  const sheet: BalanceSheet = s.monthEndBalanceSheet.date.startsWith(month) ? s.monthEndBalanceSheet : s.balanceSheet;
  const inputs = forecastInputs(s, set), fc = runForecast(inputs);
  const slim = (a: ReturnType<typeof ageing>) => ({ total: a.total, overdue: a.overdue, buckets: a.buckets, top: a.contacts.filter((c) => c.total > 0).slice(0, 6).map((c) => ({ contact: c.contact, total: c.total, overdue: c.overdue })) });
  const one = monthsBetween(s, month, month), before = new Map(byAccount(monthsBetween(s, prev, prev)).map((r) => [r.section + r.account, r.amount])), ytd = new Map(byAccount(monthsBetween(s, ys, month)).map((r) => [r.section + r.account, r.amount]));
  return {
    month, asOf: s.asOf, currency: s.currency, yearStart: ys,
    pnl: { month: totals(one), prev: totals(monthsBetween(s, prev, prev)), lastYear: monthsBetween(s, lastYear, lastYear).length ? totals(monthsBetween(s, lastYear, lastYear)) : null, ytd: totals(monthsBetween(s, ys, month)) },
    accounts: byAccount(one).map((r) => ({ ...r, prev: before.get(r.section + r.account) ?? 0, ytd: ytd.get(r.section + r.account) ?? 0 })),
    trend: monthsBetween(s, addMonths(month, -11), month).map((m) => ({ month: m.month, income: totals([m]).income, netProfit: totals([m]).netProfit })),
    balance: { date: sheet.date, totals: balanceTotals(sheet), rows: sheet.rows },
    receivables: slim(ageing(s.openItems, "AR", s.asOf)), payables: slim(ageing(s.openItems, "AP", s.asOf)),
    forecast: { opening: inputs.openingCash, minCash: inputs.minCash, lowest: fc.lowest, closing: fc.closing, weeks: fc.weeks.map((w) => ({ end: w.end, closing: w.closing })) },
    flags: alerts(s, set).filter((a) => !a.practiceOnly).map((a) => ({ title: a.title, detail: a.detail, action: a.action ?? null })),
  };
}
export type PackData = ReturnType<typeof packData>;
export interface Commentary { headline: string; performance: string; cash: string; actions: string[] }

/** Plain first draft from the figures alone, used when the AI is not connected. */
export function plainCommentary(d: PackData): Commentary {
  const m = (n: number) => money(n, d.currency), p = d.pnl, dir = (a: number, b: number) => (a >= b ? "up" : "down");
  return {
    headline: `${fmtMonth(d.month)} made a net ${p.month.netProfit >= 0 ? "profit" : "loss"} of ${m(Math.abs(p.month.netProfit))} on sales of ${m(p.month.income)}.`,
    performance: `Sales were ${dir(p.month.income, p.prev.income)} from ${m(p.prev.income)} the month before. ${p.month.margin === null ? "" : `Gross margin was ${pct(p.month.margin, 1)}${p.prev.margin === null ? "" : `, against ${pct(p.prev.margin, 1)} the month before`}. `}Overheads were ${m(p.month.overheads)}. For the year to date, net ${p.ytd.netProfit >= 0 ? "profit" : "loss"} is ${m(Math.abs(p.ytd.netProfit))} on sales of ${m(p.ytd.income)}.`,
    cash: `Cash stands at ${m(d.forecast.opening)}. The 13 week forecast is lowest at ${m(d.forecast.lowest.amount)}. Customers owe ${m(d.receivables.total)}, of which ${m(d.receivables.overdue)} is overdue.`,
    actions: d.flags.flatMap((f) => (f.action ? [f.action] : [])).slice(0, 4),
  };
}
