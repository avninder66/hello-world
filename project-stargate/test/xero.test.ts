import assert from "node:assert/strict";
import { test } from "node:test";
import { balanceReport, docHistory, headerDate, openCredit, openInvoice, pnlReport, pnlRequests, vatGroupOf, xdate } from "../supabase/functions/_shared/xero-map.ts";

const acc = (name: string, ...v: string[]) => ({ RowType: "Row", Cells: [{ Value: name, Attributes: [{ Id: "account", Value: "id-" + name }] }, ...v.map((Value) => ({ Value }))] });
const total = (name: string, ...v: string[]) => ({ RowType: "SummaryRow", Cells: [name, ...v].map((Value) => ({ Value })) });

test("dates in both of Xero's formats", () => {
  assert.equal(xdate("/Date(1518685950940+0000)/"), "2018-02-15"); assert.equal(xdate(null, "2026-11-30T00:00:00"), "2026-11-30");
  assert.equal(headerDate("31 Dec 26"), "2026-12-31"); assert.equal(headerDate("30 Nov 2026"), "2026-11-30"); assert.equal(headerDate("Total"), null);
});
test("profit and loss: totals ignored, bad columns flagged, unknown sections reported", () => {
  const warnings: string[] = [];
  const r = pnlReport({ Reports: [{ Rows: [
    { RowType: "Header", Cells: ["", "31 Dec 26", "30 Nov 26", "30 Oct 26"].map((Value) => ({ Value })) },
    { RowType: "Section", Title: "Turnover", Rows: [acc("Sales", "1000.00", "900.00", "800.00"), total("Total Turnover", "1000.00", "900.00", "800.00")] },
    { RowType: "Section", Title: "Cost of Sales", Rows: [acc("Materials", "400.00", "300.00", "")] },
    { RowType: "Section", Title: "", Rows: [{ RowType: "Row", Cells: [{ Value: "Gross Profit" }, { Value: "600.00" }, { Value: "600.00" }, { Value: "800.00" }] }] },
    { RowType: "Section", Title: "Administrative Costs", Rows: [acc("Rent", "100.00", "100.00", "100.00")] },
    { RowType: "Section", Title: "Mystery", Rows: [acc("Odd", "5.00", "", "")] },
  ] }] }, warnings);
  assert.deepEqual(r.months.map((m) => m.month), ["2026-12", "2026-11"]); assert.deepEqual(r.odd, ["2026-10"]);
  assert.deepEqual(r.months[0].rows.map((x) => [x.section, x.amount]), [["income", 1000], ["costOfSales", 400], ["overheads", 100]]);
  assert.equal(warnings.length, 1);
});
test("balance sheet: an overdrawn bank counts as negative cash", () => {
  const r = balanceReport({ Reports: [{ Rows: [
    { RowType: "Section", Title: "Assets", Rows: [] }, { RowType: "Section", Title: "Fixed Assets", Rows: [acc("Vans", "9000")] }, { RowType: "Section", Title: "Bank", Rows: [acc("Current", "500"), total("Total Bank", "500")] },
    { RowType: "Section", Title: "Current Assets", Rows: [acc("Accounts Receivable", "700")] }, { RowType: "Section", Title: "Current Liabilities", Rows: [acc("Card", "200"), acc("VAT", "300")] },
    { RowType: "Section", Title: "Non-current Liabilities", Rows: [acc("Loan", "4000")] }, { RowType: "Section", Title: "Equity", Rows: [acc("Retained", "5700")] },
  ] }] }, "2026-12-24", new Set(["id-Current", "id-Card"]));
  assert.deepEqual(r.banks, [{ name: "Current", balance: 500 }, { name: "Card", balance: -200 }]);
  assert.deepEqual(r.sheet.rows.map((x) => x.group), ["fixedAsset", "bank", "currentAsset", "currentLiability", "currentLiability", "longLiability", "equity"]);
});
test("documents convert currency and keep credits negative", () => {
  const inv = { InvoiceID: "1", Type: "ACCREC", Status: "PAID", DateString: "2026-11-01T00:00:00", DueDateString: "2026-12-01T00:00:00", FullyPaidOnDate: "/Date(1796083200000+0000)/", AmountDue: 125, SubTotal: 100, TotalTax: 25, CurrencyRate: 1.25, Contact: { ContactID: "c", Name: "C" } };
  assert.equal(openInvoice(inv).amount, 100); assert.equal(docHistory(inv).tax, 20); assert.equal(docHistory(inv).paidOn, "2026-12-01");
  const o = openCredit({ OverpaymentID: "2", Type: "RECEIVE-OVERPAYMENT", DateString: "2026-11-01T00:00:00", RemainingCredit: 40 }, "overpayment");
  assert.equal(o.side, "AR"); assert.equal(o.amount, -40); assert.equal(openCredit({ CreditNoteID: "3", Type: "ACCPAYCREDIT", RemainingCredit: 1 }, "creditNote").side, "AP");
});
test("multi-month requests always end in a 31 day month", () => {
  assert.deepEqual(pnlRequests("2026-12-24"), { anchors: ["2026-10", "2025-10"], singles: ["2026-12", "2026-11"] });
  assert.deepEqual(pnlRequests("2027-01-05"), { anchors: ["2026-12", "2025-12"], singles: ["2027-01"] });
});
test("VAT group from Xero settings", () => { assert.equal(vatGroupOf("QUARTERLY2", true), "feb"); assert.equal(vatGroupOf("QUARTERLY1", false), "none"); });
