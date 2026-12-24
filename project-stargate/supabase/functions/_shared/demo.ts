import { addDays, addMonths, daysInMonth, monthEnd, monthOf } from "./dates.ts";
import { round2, sum } from "./format.ts";
import { defaultSettings, type BalanceRow, type BankTxn, type ClientSettings, type DocHistory, type OpenItem, type PnlMonth, type PnlSection, type Snapshot, type VatGroup } from "./types.ts";

/** Invented companies with internally consistent books. Every name and figure here is fictional. */
interface Cost { account: string; section: PnlSection; share?: number; fixed?: number; supplier?: string; terms?: number; vat?: boolean; bank?: boolean }
interface Spec {
  name: string; seed: number; revenue: number; growth: number; season: number[]; salesVat: number; vat: VatGroup; yearEndMonth: number;
  customers: { name: string; share: number; terms: number; late: number }[]; cardShare: number; costs: Cost[]; cash: number; loan: number; fixed: number; settings?: Partial<ClientSettings>; quirks: ("duplicate" | "miscoded" | "suspense" | "unallocated" | "disputed" | "control" | "stale")[];
}
const flat = Array(12).fill(1);
const SPECS: Spec[] = [
  {
    name: "Pemberley Access & Signage Ltd", seed: 11, revenue: 148000, growth: 0.008, season: [0.85, 0.92, 1.05, 1.05, 1.08, 1.1, 1.08, 1, 1.05, 1.05, 1, 0.77], salesVat: 0.2, vat: "mar", yearEndMonth: 6, cardShare: 0, cash: 14200, loan: 86000, fixed: 214000,
    customers: [{ name: "Marlowe Civils", share: 0.41, terms: 45, late: 21 }, { name: "Quayside Utilities", share: 0.23, terms: 30, late: 6 }, { name: "Thornbury Borough Works", share: 0.17, terms: 30, late: 3 }, { name: "Hexley Groundworks", share: 0.12, terms: 30, late: 38 }, { name: "Oakmere Events", share: 0.07, terms: 14, late: 12 }],
    costs: [{ account: "Site wages", section: "costOfSales", share: 0.37 }, { account: "Agency labour", section: "costOfSales", share: 0.11, supplier: "Swiftcrew Staffing", terms: 14, vat: true }, { account: "Equipment hire", section: "costOfSales", share: 0.09, supplier: "Brackley Plant Hire", terms: 30, vat: true }, { account: "Fuel", section: "costOfSales", share: 0.055, supplier: "Beacon Fuel Cards", bank: true, vat: true }, { account: "Office salaries", section: "overheads", fixed: 17500 }, { account: "Rent", section: "overheads", fixed: 5200, supplier: "Lowfield Estates", terms: 0, vat: true }, { account: "Vehicle leases", section: "overheads", fixed: 6900, supplier: "Corran Vehicle Leasing", bank: true, vat: true }, { account: "Insurance", section: "overheads", fixed: 2300, supplier: "Fenwick Cover", bank: true }, { account: "Invoice finance charges", section: "overheads", fixed: 2900 }, { account: "Software subscriptions", section: "overheads", fixed: 940, supplier: "Planwell Software", bank: true, vat: true }, { account: "Depreciation", section: "overheads", fixed: 4300 }],
    quirks: ["disputed", "duplicate", "miscoded", "control"],
  },
  {
    name: "Saffron Kettle Catering Ltd", seed: 23, revenue: 71000, growth: 0.002, season: [0.72, 0.8, 0.9, 1, 1.1, 1.18, 1.16, 1.05, 1.02, 0.95, 1.02, 1.32], salesVat: 0.2, vat: "jan", yearEndMonth: 3, cardShare: 0.62, cash: 19800, loan: 32000, fixed: 61000,
    customers: [{ name: "Hollin Hall Weddings", share: 0.5, terms: 14, late: 5 }, { name: "Castleford Conferences", share: 0.32, terms: 30, late: 16 }, { name: "Rowan Primary Trust", share: 0.18, terms: 30, late: 2 }],
    costs: [{ account: "Food and drink", section: "costOfSales", share: 0.29, supplier: "Greenhythe Wholesale", terms: 21 }, { account: "Kitchen wages", section: "costOfSales", share: 0.27 }, { account: "Management salaries", section: "overheads", fixed: 9800 }, { account: "Rent", section: "overheads", fixed: 6100, supplier: "Millgate Property", terms: 0, vat: true }, { account: "Energy", section: "overheads", fixed: 2900, supplier: "Northern Power Supply", bank: true, vat: true }, { account: "Card processing fees", section: "overheads", share: 0.012, supplier: "TapPay", bank: true }, { account: "Repairs", section: "overheads", fixed: 850, supplier: "Calder Kitchen Services", bank: true, vat: true }, { account: "Depreciation", section: "overheads", fixed: 1500 }],
    settings: { minCash: 15000, vatConfirmed: true }, quirks: ["miscoded", "suspense"],
  },
  {
    name: "Tallow & Finch Design Ltd", seed: 37, revenue: 58000, growth: 0.012, season: flat, salesVat: 0.2, vat: "feb", yearEndMonth: 3, cardShare: 0, cash: 91000, loan: 0, fixed: 12500,
    customers: [{ name: "Orrin Health", share: 0.46, terms: 30, late: 4 }, { name: "Vale & Partners", share: 0.24, terms: 30, late: 14 }, { name: "Lumen Bakery Group", share: 0.18, terms: 14, late: 9 }, { name: "Kestrel Outdoor", share: 0.12, terms: 30, late: 45 }],
    costs: [{ account: "Freelance designers", section: "costOfSales", share: 0.2, supplier: "Studio Pool", terms: 14 }, { account: "Salaries", section: "overheads", fixed: 23500 }, { account: "Rent", section: "overheads", fixed: 2600, supplier: "Foundry Studios", terms: 0, vat: true }, { account: "Software subscriptions", section: "overheads", fixed: 1450, supplier: "Pixelbench", bank: true, vat: true }, { account: "Marketing", section: "overheads", fixed: 1100, supplier: "Harbour Media", terms: 30, vat: true }, { account: "Depreciation", section: "overheads", fixed: 380 }],
    settings: { minCash: 40000, vatConfirmed: true, otherMonthlyPayments: 5000 }, quirks: ["unallocated", "stale"],
  },
  {
    name: "Brightwater Dental Studio Ltd", seed: 51, revenue: 83000, growth: 0.004, season: [1.04, 1, 1.03, 0.98, 1, 1, 0.96, 0.85, 1.04, 1.05, 1.05, 0.9], salesVat: 0, vat: "none", yearEndMonth: 9, cardShare: 0.71, cash: 128000, loan: 145000, fixed: 236000,
    customers: [{ name: "Regional Dental Contract", share: 0.82, terms: 14, late: 0 }, { name: "Sovereign Dental Plans", share: 0.18, terms: 30, late: 4 }],
    costs: [{ account: "Associate dentists", section: "costOfSales", share: 0.31, supplier: "Associates", terms: 7 }, { account: "Laboratory fees", section: "costOfSales", share: 0.07, supplier: "Arden Dental Lab", terms: 30 }, { account: "Materials", section: "costOfSales", share: 0.06, supplier: "Clearsmile Supplies", terms: 30, vat: true }, { account: "Staff salaries", section: "overheads", fixed: 18900 }, { account: "Rent", section: "overheads", fixed: 4800, supplier: "Station Road Properties", terms: 0 }, { account: "Equipment servicing", section: "overheads", fixed: 1200, supplier: "Medway Dental Engineers", bank: true, vat: true }, { account: "Depreciation", section: "overheads", fixed: 2700 }],
    settings: { minCash: 50000, vatConfirmed: true, otherMonthlyPayments: 7500 }, quirks: [],
  },
];

function rng(seed: number) { let a = seed; return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

function build(spec: Spec, asOf: string): Snapshot {
  const r = rng(spec.seed), wobble = (x: number) => 1 + (r() - 0.5) * 2 * x;
  const thisMonth = monthOf(asOf), pnl: PnlMonth[] = [], history: DocHistory[] = [], txns: BankTxn[] = [];
  let inv = 2100, id = 0;
  const pay = (due: string, late: number) => { const d = addDays(due, Math.max(-5, late + (r() - 0.5) * 12)); return d < asOf ? d : null; };
  for (let k = -23; k <= 0; k++) {
    const month = addMonths(thisMonth, k), part = k === 0 ? +asOf.slice(8) / daysInMonth(month) : 1;
    const target = spec.revenue * (1 + spec.growth) ** k * spec.season[+month.slice(5, 7) - 1] * wobble(0.05) * part;
    const rows: PnlMonth["rows"] = [];
    let sales = target * spec.cardShare;
    for (const [ci, c] of spec.customers.entries()) for (let n = 0; n < 2; n++) {
      const day = Math.min(8 + n * 13 + ci, daysInMonth(month)), date = `${month}-${String(day).padStart(2, "0")}`;
      if (date > asOf) continue;
      const net = round2((target / part) * (1 - spec.cardShare) * c.share * 0.5 * wobble(0.18));
      sales += net;
      if (k >= -12) { const due = addDays(date, c.terms); history.push({ id: `i${++id}`, side: "AR", contactId: "c" + ci, contact: c.name, reference: "", number: `INV-${++inv}`, date, due, paidOn: pay(due, c.late), net, tax: round2(net * spec.salesVat) }); }
    }
    rows.push({ account: "Sales", section: "income", amount: round2(sales) });
    for (const [si, c] of spec.costs.entries()) {
      const net = round2((c.share ? sales * c.share : c.fixed! * part) * (c.share ? wobble(0.07) : c.supplier ? wobble(0.03) : 1));
      rows.push({ account: c.account, section: c.section, amount: net });
      if (!c.supplier || k < -12) continue;
      const tax = c.vat ? round2(net * 0.2) : 0, date = `${month}-${String(Math.min(4 + si * 2, 28)).padStart(2, "0")}`;
      if (date > asOf) continue;
      if (c.bank) for (const w of [0, 12]) { const d = addDays(date, w); if (k >= -5 && d <= asOf) txns.push({ id: `t${++id}`, date: d, contactId: "s" + si, contact: c.supplier, account: c.account, description: "Card payment", amount: -round2((net + tax) / 2), reconciled: d < addDays(asOf, -6) }); }
      else { const due = addDays(date, c.terms ?? 30); history.push({ id: `b${++id}`, side: "AP", contactId: "s" + si, contact: c.supplier, reference: "", number: `${c.supplier.slice(0, 3).toUpperCase()}${4000 + id}`, date, due, paidOn: pay(due, 9), net, tax }); }
    }
    pnl.push({ month, rows });
  }

  const has = (q: Spec["quirks"][number]) => spec.quirks.includes(q);
  if (has("miscoded")) { const t = [...txns].reverse().find((x) => x.date < addDays(asOf, -9))!; t.account = "Repairs and renewals"; t.amount = round2(t.amount * 3.6); }
  if (has("duplicate")) { const b = [...history].reverse().find((h) => h.side === "AP" && h.date < addDays(asOf, -5))!; history.push({ ...b, id: "dup", number: b.number + "A", date: addDays(b.date, 3) > asOf ? asOf : addDays(b.date, 3), paidOn: null }); }
  if (has("disputed")) history.push({ id: "disp", side: "AP", contactId: "s2", contact: "Brackley Plant Hire", reference: "DISPUTED damage charge", number: "BRA3391", date: addDays(asOf, -96), due: addDays(asOf, -66), paidOn: null, net: 4150, tax: 830 });
  if (has("stale")) history.push({ id: "stale", side: "AR", contactId: "c9", contact: "Whitlock Interiors", reference: "Brand refresh", number: "INV-1874", date: addDays(asOf, -290), due: addDays(asOf, -260), paidOn: null, net: 6800, tax: 1360 });

  const openItems: OpenItem[] = history.filter((h) => !h.paidOn).map((h) => ({ id: h.id, side: h.side, kind: "invoice", number: h.number, reference: h.reference, contactId: h.contactId, contact: h.contact, date: h.date, due: h.due, amount: round2(h.net + h.tax) }));
  if (has("unallocated")) for (const [n, amount] of [[1, 2400], [2, 1180]] as const) openItems.push({ id: "oc" + n, side: "AR", kind: "overpayment", number: "", reference: "Bank receipt", contactId: "c" + n, contact: spec.customers[n].name, date: addDays(asOf, -20 * n), due: addDays(asOf, -20 * n), amount: -amount });

  const sheet = (date: string, cash: number): Snapshot["balanceSheet"] => {
    const ar = sum(openItems.filter((i) => i.side === "AR" && i.date <= date), (i) => i.amount), ap = sum(openItems.filter((i) => i.side === "AP" && i.date <= date), (i) => i.amount);
    const vat = spec.vat === "none" ? 0 : round2(spec.revenue * spec.salesVat * 1.25);
    const rows: BalanceRow[] = [
      { group: "bank", account: "Business current account", amount: round2(cash * 0.78) }, { group: "bank", account: "Tax savings account", amount: round2(cash * 0.22) },
      { group: "currentAsset", account: "Accounts Receivable", amount: round2(ar + (has("control") ? 3260 : 0)) }, { group: "currentAsset", account: "Prepayments", amount: 3400 },
      { group: "fixedAsset", account: "Equipment and vehicles", amount: spec.fixed },
      { group: "currentLiability", account: "Accounts Payable", amount: ap }, { group: "currentLiability", account: "VAT", amount: vat },
      { group: "currentLiability", account: "PAYE and NIC payable", amount: round2(spec.revenue * 0.07) }, { group: "currentLiability", account: "Corporation tax", amount: round2(spec.revenue * 0.21) },
      { group: "longLiability", account: "Bank loan", amount: spec.loan },
    ].filter((x) => x.amount !== 0) as BalanceRow[];
    if (has("suspense")) rows.push({ group: "currentAsset", account: "Suspense", amount: 1275.4 });
    const net = rows.reduce((a, x) => a + (/Liability/.test(x.group) ? -x.amount : x.amount), 0);
    rows.push({ group: "equity", account: "Share capital", amount: 100 }, { group: "equity", account: "Retained earnings", amount: round2(net - 100) });
    return { date, rows };
  };
  return {
    asOf, syncedAt: new Date().toISOString(), currency: "GBP", yearEndMonth: spec.yearEndMonth, yearEndDay: 31, suggestedVat: spec.vat,
    bankAccounts: [{ name: "Business current account", balance: round2(spec.cash * 0.78) }, { name: "Tax savings account", balance: round2(spec.cash * 0.22) }],
    openItems, history, pnl, balanceSheet: sheet(asOf, spec.cash), monthEndBalanceSheet: sheet(monthEnd(addMonths(thisMonth, -1)), round2(spec.cash * 1.08)), bankTxns: txns, warnings: [],
  };
}
export const demoClients = (asOf: string) => SPECS.map((s) => ({ name: s.name, snapshot: build(s, asOf), settings: { ...defaultSettings(s.vat), ...s.settings } }));
