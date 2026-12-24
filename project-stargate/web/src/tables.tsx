import { BUCKETS, type Ageing } from "@shared/finance/ageing.ts";
import { money, pct } from "@shared/format.ts";
import type { PnlTotals } from "@shared/finance/metrics.ts";

export function AgeingTable({ a, currency, who, limit = 8 }: { a: Ageing; currency: string; who: string; limit?: number }) {
  const m = (n: number) => (Math.abs(n) < 0.5 ? "–" : money(n, currency)), rest = a.contacts.slice(limit);
  if (!a.contacts.length) return <p>Nothing outstanding.</p>;
  return <div className="scroll"><table><thead><tr><th>{who}</th>{BUCKETS.map((b) => <th key={b} className="n">{b}</th>)}<th className="n">Total</th></tr></thead><tbody>
    {a.contacts.slice(0, limit).map((c) => <tr key={c.contactId}><td>{c.contact}</td>{c.buckets.map((b, i) => <td key={i} className="n">{m(b)}</td>)}<td className="n">{m(c.total)}</td></tr>)}
    {rest.length > 0 && <tr><td>{rest.length} others</td>{BUCKETS.map((_, i) => <td key={i} className="n">{m(rest.reduce((t, c) => t + c.buckets[i], 0))}</td>)}<td className="n">{m(rest.reduce((t, c) => t + c.total, 0))}</td></tr>}
    <tr className="total"><th>Total</th>{a.buckets.map((b, i) => <td key={i} className="n">{m(b)}</td>)}<td className="n">{m(a.total)}</td></tr></tbody></table></div>;
}
export function PnlSummary({ cols, currency }: { cols: { label: string; t: PnlTotals }[]; currency: string }) {
  const rows: [string, (t: PnlTotals) => string, boolean?][] = [["Sales", (t) => money(t.income, currency)], ["Direct costs", (t) => money(-t.costOfSales, currency)], ["Gross profit", (t) => money(t.grossProfit, currency), true], ["Gross margin", (t) => (t.margin === null ? "–" : pct(t.margin, 1))], ["Overheads", (t) => money(-t.overheads, currency)], ["Net profit", (t) => money(t.netProfit, currency), true]];
  if (cols.some((c) => c.t.otherIncome)) rows.splice(4, 0, ["Other income", (t) => money(t.otherIncome, currency)]);
  return <div className="scroll"><table><thead><tr><th></th>{cols.map((c) => <th key={c.label} className="n">{c.label}</th>)}</tr></thead><tbody>{rows.map(([l, f, strong]) => <tr key={l} className={strong ? "total" : ""}><td>{l}</td>{cols.map((c) => <td key={c.label} className="n">{f(c.t)}</td>)}</tr>)}</tbody></table></div>;
}
