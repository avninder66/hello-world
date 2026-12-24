import { saveSettings } from "@/app/actions";
import { Form, Submit } from "@/components/forms";
import { requireClient } from "@/lib/auth";
import { BUCKETS } from "@/lib/finance/ageing";
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { client: c } = await requireClient((await params).id, true), s = c.settings;
  return <Form className="settings" action={saveSettings.bind(null, c.id)}>
    <fieldset><legend>Cash</legend>
      <label>Minimum comfortable cash<input name="minCash" inputMode="decimal" defaultValue={s.minCash} /><small>You are alerted when the forecast drops below this.</small></label>
      <label>Loans, dividends and drawings each month<input name="otherMonthlyPayments" inputMode="decimal" defaultValue={s.otherMonthlyPayments} /><small>These never reach profit and loss, so the forecast needs them from you.</small></label>
      <label>Invoice finance advance, %<input name="financeAdvancePct" inputMode="decimal" defaultValue={s.financeAdvancePct} /><small>Share of each sales invoice the lender pays up front. Leave at 0 if there is no facility.</small></label></fieldset>
    <fieldset><legend>VAT</legend>
      <label>VAT periods end<select name="vatGroup" defaultValue={s.vatGroup}><option value="mar">March, June, September, December</option><option value="jan">January, April, July, October</option><option value="feb">February, May, August, November</option><option value="monthly">Every month</option><option value="none">Not VAT registered</option></select></label>
      <label className="check"><input type="checkbox" name="vatConfirmed" defaultChecked={s.vatConfirmed} />I have checked this against HMRC</label></fieldset>
    <fieldset><legend>How much overdue money to expect, %</legend><div className="six">{BUCKETS.map((b, i) => <label key={b}>{b}<input name={`c${i}`} inputMode="decimal" defaultValue={s.collection[i]} /></label>)}</div><small>By months past the due date. The rest is left out of the forecast.</small></fieldset>
    <Submit busy="Saving…">Save settings</Submit></Form>;
}
