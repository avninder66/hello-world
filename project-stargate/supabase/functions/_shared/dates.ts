/** Plain calendar dates as YYYY-MM-DD strings. UTC arithmetic so daylight saving never shifts a day. */
const DAY = 86400000;
const p = (n: number) => String(n).padStart(2, "0");
export const parse = (d: string) => Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10));
export const iso = (t: number) => new Date(t).toISOString().slice(0, 10);
export const addDays = (d: string, n: number) => iso(parse(d) + Math.round(n) * DAY);
export const daysBetween = (a: string, b: string) => Math.round((parse(b) - parse(a)) / DAY);
export const monthOf = (d: string) => d.slice(0, 7);
export const daysInMonth = (m: string) => new Date(Date.UTC(+m.slice(0, 4), +m.slice(5, 7), 0)).getUTCDate();
export const monthEnd = (m: string) => `${m.slice(0, 7)}-${p(daysInMonth(m))}`;
export function addMonths(m: string, n: number) {
  const t = +m.slice(0, 4) * 12 + (+m.slice(5, 7) - 1) + n;
  return `${Math.floor(t / 12)}-${p((t % 12) + 1)}`;
}
/** Same day n months later, held to the end of shorter months. */
export function addMonthsToDate(d: string, n: number) {
  const m = addMonths(d.slice(0, 7), n);
  return `${m}-${p(Math.min(+d.slice(8, 10), daysInMonth(m)))}`;
}
export const todayInLondon = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/London" }).format(new Date());
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const MONTH = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
export const fmtDate = (d: string) => `${+d.slice(8, 10)} ${MON[+d.slice(5, 7) - 1]} ${d.slice(0, 4)}`;
export const fmtDay = (d: string) => `${+d.slice(8, 10)} ${MON[+d.slice(5, 7) - 1]}`;
export const fmtMonth = (m: string) => `${MONTH[+m.slice(5, 7) - 1]} ${m.slice(0, 4)}`;
export const fmtMonthShort = (m: string) => `${MON[+m.slice(5, 7) - 1]} ${m.slice(2, 4)}`;
