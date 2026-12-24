/** Everything the app knows about one client, taken from Xero in a single sync. Amounts are in base currency. */
export type Side = "AR" | "AP";
export type PnlSection = "income" | "costOfSales" | "otherIncome" | "overheads";

export interface OpenItem {
  id: string;
  side: Side;
  kind: "invoice" | "creditNote" | "overpayment" | "prepayment";
  number: string;
  reference: string;
  contactId: string;
  contact: string;
  date: string;
  due: string;
  /** Always positive for invoices, negative for credits. */
  amount: number;
}
/** An invoice or bill raised in the last 12 months, paid or not. Drives payment habits and VAT rates. */
export interface DocHistory {
  id: string; side: Side; contactId: string; contact: string; reference: string; number: string;
  date: string; due: string; paidOn: string | null; net: number; tax: number;
}
export interface PnlRow { account: string; section: PnlSection; amount: number }
export interface PnlMonth { month: string; rows: PnlRow[] }
export interface BalanceRow { group: "bank" | "currentAsset" | "fixedAsset" | "currentLiability" | "longLiability" | "equity"; account: string; amount: number }
export interface BalanceSheet { date: string; rows: BalanceRow[] }
export interface BankTxn {
  id: string; date: string; contactId: string; contact: string; account: string; description: string;
  /** Positive is money in. Net of VAT when it has several lines. */
  amount: number; reconciled: boolean;
}
export type VatGroup = "mar" | "jan" | "feb" | "monthly" | "none";
export interface Snapshot {
  asOf: string;
  syncedAt: string;
  currency: string;
  yearEndMonth: number;
  yearEndDay: number;
  /** What Xero's settings suggest. Staff confirm it on the settings page. */
  suggestedVat: VatGroup;
  bankAccounts: { name: string; balance: number }[];
  openItems: OpenItem[];
  history: DocHistory[];
  pnl: PnlMonth[];
  balanceSheet: BalanceSheet;
  monthEndBalanceSheet: BalanceSheet;
  bankTxns: BankTxn[];
  warnings: string[];
}
export interface ClientSettings {
  minCash: number;
  vatGroup: VatGroup;
  vatConfirmed: boolean;
  /** Share of each sales invoice a lender advances up front, 0 to 100. */
  financeAdvancePct: number;
  /** Loan repayments, dividends and drawings that never reach the profit and loss account. */
  otherMonthlyPayments: number;
  /** Expected collection % by age: not due, <1, 1, 2, 3 months, older. */
  collection: [number, number, number, number, number, number];
}
export const defaultSettings = (vatGroup: VatGroup = "mar"): ClientSettings => ({
  minCash: 10000, vatGroup, vatConfirmed: false, financeAdvancePct: 0, otherMonthlyPayments: 0,
  collection: [98, 95, 85, 70, 50, 0],
});
